"""Mapa de Oportunidades (NG Intelligence V2): do lead do Cold Call ao PDF anexado, pela assinatura do Claude.

Comandos (o bot "mapa" do Hermes chama estes):
    py -I mapa.py buscar "KRV"                     lista os leads que batem com o texto
    py -I mapa.py gerar "KRV" [--enviar]           pesquisa + validacao + auditoria (+ revisao) + PDF
    py -I mapa.py refazer "KRV" [--enviar] [--forcar] [--sem-auditoria]
                                                   valida, audita e gera o PDF de novo a partir do dados.json salvo
    py -I mapa.py anexar "KRV" [--forcar]          guarda o ultimo PDF aprovado no lead do CRM

Etapas do gerar:
  1. Agente 1 (pesquisador V2): claude -p so com WebSearch/WebFetch, prompts/pesquisador_v2.md.
  2. Validacao deterministica (validacao.py): schema, limites, datas, notas do CRM, vazamento, fontes.
  3. Agente 2 (auditor, NG Quality Score): prompts/auditor.md, ate 3 fontes conferidas.
  4. Revisao direcionada de copy (prompts/revisor.md): desligada (MAPA_MAX_REVISOES=0); liga com a variavel.
  5. Falha critica bloqueia o PDF. Sem falha critica, gera o PDF e manda pro Yuri revisar.
Cada execucao fica em _execucoes.jsonl (tempo, tokens, buscas, auditoria, erro por etapa).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import traceback
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import auditoria  # noqa: E402
import crm  # noqa: E402
import pesquisa  # noqa: E402
import render  # noqa: E402
import validacao  # noqa: E402
from claude_cli import ErroEtapa  # noqa: E402

SAIDA = Path(os.environ.get("MAPA_SAIDA", r"E:\Projetos\Grupo NG\MAPAS"))
INDICE = SAIDA / "_indice.json"
EXECUCOES = SAIDA / "_execucoes.jsonl"
CACHE = SAIDA / "_cache_mercado"
CACHE_DIAS = int(os.environ.get("MAPA_CACHE_DIAS", "30"))
# Revisao automatica desligada em 30/11/2026: subia a nota so 1 ponto e custava quase metade do Mapa.
MAX_REVISOES = int(os.environ.get("MAPA_MAX_REVISOES", "0"))
HERMES = Path(os.environ.get("HERMES_EXE", Path.home() / "AppData/Local/hermes/bin/hermes.exe"))
PERFIL = os.environ.get("MAPA_PERFIL", "mapa")
DESTINO = os.environ.get("MAPA_DESTINO", "telegram:1016304725")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
APROVADOS = ("aprovado", "aprovado_com_sugestoes")
NOMES_CRITERIOS = {"confiabilidade_factual": "Confiabilidade", "personalizacao_estrategica": "Personalização",
                   "qualidade_evidencias": "Evidências", "relevancia_comercial": "Relevância",
                   "qualidade_copy": "Copy", "consistencia_estrategica": "Consistência",
                   "compatibilidade_tecnica": "Técnica"}


def slug(txt: str) -> str:
    s = unicodedata.normalize("NFKD", txt).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:40] or "lead"


def log(msg: str):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def ler_json(arq: Path, padrao):
    try:
        return json.loads(arq.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return padrao


def gravar_json(arq: Path, obj):
    arq.parent.mkdir(parents=True, exist_ok=True)
    arq.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def outros_prospects(lead_id: str) -> list:
    """Empresa e cidade dos outros Mapas, pra validacao cacar vazamento entre prospects."""
    saida = []
    for lid, reg in ler_json(INDICE, {}).items():
        if lid == lead_id:
            continue
        cidade = reg.get("cidade") or ler_json(Path(reg.get("pasta", "")) / "dados.json", {}).get("prospect", {}).get("cidade")
        saida.append({"empresa": reg.get("empresa"), "cidade": cidade})
    return saida


# ------------------------------------------------------------------ cache de mercado
def _arq_cache(cidade, uf) -> Path:
    return CACHE / f"{uf.lower()}_{slug(cidade).lower()}.json"


def ler_cache(cidade, uf):
    c = ler_json(_arq_cache(cidade, uf), None)
    if not c:
        return None
    if datetime.now() - datetime.fromisoformat(c["coletado_em"]) > timedelta(days=CACHE_DIAS):
        return None
    return c


def gravar_cache(d: dict, anterior):
    m = d["mercado"]
    if not m.get("fonte") or m.get("estabelecimentos_ativos") is None:
        return
    p = d["prospect"]
    mesma_base = anterior and anterior["mercado"].get("data_base") == m.get("data_base")
    atividades = {a["nome"]: a for a in (anterior or {}).get("atividades", [])} if mesma_base else {}
    for s in d["segmentos"]:
        if s["total"] is not None:
            atividades[s["nome"]] = {"nome": s["nome"], "total": s["total"]}
    gravar_json(_arq_cache(p["cidade"], p["uf"]), {
        "cidade": p["cidade"], "uf": p["uf"], "mercado": m,
        "fonte_segmentos": d.get("fonte_segmentos") or m["fonte"],
        "atividades": list(atividades.values()),
        "coletado_em": anterior["coletado_em"] if mesma_base else datetime.now().isoformat(timespec="seconds"),
    })


def usar_cache(d: dict, cache, rel: dict):
    """Mesma fonte e mesma data-base: os numeros do mercado ficam iguais aos do cache."""
    if cache and d["mercado"].get("data_base") == cache["mercado"].get("data_base") \
            and validacao.dominio(d["mercado"].get("fonte")) == validacao.dominio(cache["mercado"].get("fonte")):
        if d["mercado"] != cache["mercado"]:
            d["mercado"] = cache["mercado"]
            rel["corrigidos"].append("mercado: mantive os números do cache (mesma fonte e data-base)")


# ------------------------------------------------------------------ telegram
def hermes_send(texto: str):
    r = subprocess.run([str(HERMES), "-p", PERFIL, "send", "--to", DESTINO, "--quiet", texto],
                       capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    if r.returncode != 0:
        raise RuntimeError(f"hermes send falhou: {(r.stderr or r.stdout).strip()[-400:]}")


def enviar_pdf(pdf: Path, legenda: str):
    """PDF direto pela API do Telegram com o token do perfil. O `hermes send MEDIA:` desiste
    antes do upload de ~2 MB acabar, acusa erro e o arquivo chega repetido."""
    import urllib.request
    import uuid
    env = HERMES.parent.parent / "profiles" / PERFIL / ".env"
    token = next((l.split("=", 1)[1].strip() for l in env.read_text(encoding="utf-8").splitlines()
                  if l.startswith("TELEGRAM_BOT_TOKEN=")), "")
    if not token:
        raise RuntimeError(f"sem TELEGRAM_BOT_TOKEN em {env}")
    chat = DESTINO.split(":", 1)[1]
    b = uuid.uuid4().hex
    partes = [f'--{b}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n{chat}\r\n'.encode(),
              f'--{b}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n{legenda[:1000]}\r\n'.encode(),
              f'--{b}\r\nContent-Disposition: form-data; name="document"; filename="{pdf.name}"\r\n'
              f'Content-Type: application/pdf\r\n\r\n'.encode(), pdf.read_bytes(), f"\r\n--{b}--\r\n".encode()]
    req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendDocument", data=b"".join(partes),
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}"})
    with urllib.request.urlopen(req, timeout=300) as r:
        if not json.loads(r.read()).get("ok"):
            raise RuntimeError("Telegram recusou o PDF")


def _linha_score(aud) -> str:
    if not aud:
        return "Sem auditoria."
    st = aud["status"].replace("_", " ")
    crit = " · ".join(f"{NOMES_CRITERIOS[k]} {v}/{auditoria.CRITERIOS[k]}" for k, v in aud["pontuacao"].items())
    return f"NG Quality Score: {aud['pontuacao_total']}/100, {st}\n{crit}"


def mensagem(dados, ex, aud, val, pdf_ok: bool) -> str:
    p = dados["prospect"]
    etapas = {e["agente"]: e for e in ex["etapas"]}
    pq = etapas.get("pesquisador_v2")
    if pdf_ok:
        linhas = [f"📄 Mapa da {p['empresa']} ({p['cidade']}/{p['uf']})", _linha_score(aud)]
    else:
        linhas = [f"⛔ Mapa da {p['empresa']} NÃO foi gerado: falha crítica.", _linha_score(aud)]
        falhas = (aud or {}).get("falhas_criticas", []) + val.get("criticos", [])
        linhas += ["", "Falhas críticas:"] + [f"• {f}" for f in falhas[:6]]
    tempo = f"{round(ex['totais']['segundos'] / 60, 1)} min no total"
    if pq:
        tempo += f"; pesquisa com {pq['buscas']} buscas e {pq['paginas']} páginas"
    if ex["revisoes"]:
        tempo += f"; {ex['revisoes']} revisão(ões) de texto"
    linhas.append(tempo + ".")
    linhas.append(f"Concorrentes: {', '.join(c['nome_curto'] for c in dados['concorrentes']) or 'nenhum'}.")
    linhas.append(f"Segmentos: {', '.join(s['nome'] for s in dados['segmentos']) or 'nenhum'}.")
    sug = [s for s in (aud or {}).get("sugestoes", []) if pdf_ok]
    if sug:
        linhas += ["", "Sugestões do auditor:"] + [f"• {s['campo']}: {s['sugestao']}" for s in sug[:3]]
    lac = dados.get("lacunas") or []
    if lac:
        linhas += ["", "O que não deu pra confirmar:"] + [f"• {x}" for x in lac[:5]]
        if len(lac) > 5:
            linhas.append(f"• e mais {len(lac) - 5} (no dados.json)")
    if pdf_ok:
        linhas.append('\nConfira o PDF. Pra pôr no lead, responda "anexar". Pra corrigir, me diga o quê.')
    else:
        linhas.append("\nMe diga a correção (eu ajusto e refaço) ou peça uma nova pesquisa.")
    texto = "\n".join(linhas)
    return texto[:3900]


# ------------------------------------------------------------------ registro de execucao
def nova_execucao(cmd: str, lead_id: str) -> dict:
    return {"id": datetime.now().strftime("%Y%m%d-%H%M%S"), "comando": cmd, "lead_id": lead_id,
            "inicio": datetime.now().isoformat(timespec="seconds"), "etapas": [], "revisoes": 0,
            "validacao": None, "auditoria": None, "render": None, "resultado": None, "erro": None}


def registrar(ex: dict, meta: dict):
    ex["etapas"].append({k: meta.get(k) for k in ("agente", "segundos", "tokens_entrada", "tokens_saida",
                                                   "custo_lista_usd", "turnos", "buscas", "paginas")})


def fechar_execucao(ex: dict):
    ex["fim"] = datetime.now().isoformat(timespec="seconds")
    et = ex["etapas"]
    ex["totais"] = {
        "segundos": round((datetime.fromisoformat(ex["fim"]) - datetime.fromisoformat(ex["inicio"])).total_seconds()),
        "tokens_entrada": sum(e.get("tokens_entrada") or 0 for e in et),
        "tokens_saida": sum(e.get("tokens_saida") or 0 for e in et),
        "custo_lista_usd": round(sum(e.get("custo_lista_usd") or 0 for e in et), 4),
        "buscas": sum(e.get("buscas") or 0 for e in et),
        "paginas": sum(e.get("paginas") or 0 for e in et),
    }
    SAIDA.mkdir(parents=True, exist_ok=True)
    with EXECUCOES.open("a", encoding="utf-8") as f:
        f.write(json.dumps(ex, ensure_ascii=False) + "\n")


# ------------------------------------------------------------------ nucleo
def resolver(alvo: str) -> dict:
    """Id ou pedaco do nome -> um lead. Varios: lista e para (o bot pergunta qual)."""
    if UUID.match(alvo.strip()):
        return {"id": alvo.strip()}
    achados = crm.buscar(alvo)
    if not achados:
        raise SystemExit(json.dumps({"erro": f"nenhum lead do Cold Call com '{alvo}' no nome"}, ensure_ascii=False))
    if len(achados) > 1:
        nomes = {re.sub(r"\W+", "", a["nome"].lower())[:25] for a in achados}
        if len(nomes) == 1:  # o mesmo escritorio duplicado: fica o que tem decisor ou conversa mais recente
            achados.sort(key=lambda a: (bool(a["decisor"]), a["ultima_interacao"] or ""), reverse=True)
            return achados[0]
        raise SystemExit(json.dumps({"erro": "mais de um lead bate; diga qual", "opcoes": achados}, ensure_ascii=False))
    return achados[0]


def _sem_progresso(pct, etapa):
    pass


def validar_auditar(dados, contexto, ex, meta_pesquisa, lead_id, *, com_auditoria=True, revisar=True,
                    exigir_evidencias=True, cache=None, prog=_sem_progresso):
    """Validacao + auditoria + ate MAX_REVISOES revisoes de texto. Devolve (dados, val, aud, auditorias)."""
    urls = meta_pesquisa.get("urls_abertas", []) if meta_pesquisa else []
    outros = outros_prospects(lead_id)
    prog(56, "Validando os dados")
    dados, val = validacao.validar(dados, contexto, urls_abertas=urls, outros_prospects=outros,
                                   exigir_evidencias=exigir_evidencias)
    usar_cache(dados, cache, val)
    auditorias = []
    aud = None

    def auditar(base, teto):
        n = {"fontes": 0}

        def ev(nome, alvo):
            n["fontes"] += 1  # nunca passa do teto da etapa (a barra nao pode marcar o PDF antes da hora)
            prog(min(teto, base + 4 * n["fontes"]), f"Auditoria conferindo fontes ({n['fontes']})")
        prog(base, "Auditoria (NG Quality Score)")
        r = auditoria.auditar(dados, contexto, val, meta_pesquisa or {}, log=log, ao_evento=ev)
        registrar(ex, r["meta"])
        auditorias.append(r["auditoria"])
        return r["auditoria"]

    if com_auditoria and not any(c.startswith("schema:") for c in val["criticos"]):
        aud = auditar(60, 76)
        while revisar and auditoria.precisa_revisao(aud) and ex["revisoes"] < MAX_REVISOES:
            prog(78, f"Revisando o texto (rodada {ex['revisoes'] + 1}), nota {aud['pontuacao_total']}/100")
            rv = auditoria.revisar(dados, contexto, aud, log=log)
            registrar(ex, rv["meta"])
            ex["revisoes"] += 1
            if not rv["meta"]["campos_mudados"]:
                break
            antes = aud["pontuacao_total"]
            dados, val = validacao.validar(rv["dados"], contexto, urls_abertas=urls, outros_prospects=outros,
                                           exigir_evidencias=exigir_evidencias)
            aud = auditar(82, 88)
            # Medido na KRV (30/11): 2 revisoes, 8 min, nota de 81 para 82. Se nao subiu 3 pontos, para.
            if aud["pontuacao_total"] - antes < 3:
                log(f"revisão subiu só {aud['pontuacao_total'] - antes} ponto(s): parando aqui")
                break
    return dados, val, aud, auditorias


def concluir(lead_id, pasta, dados, val, aud, auditorias, ex, *, enviar=False, forcar=False, subir_crm=False,
             prog=_sem_progresso) -> dict:
    """Grava os arquivos, gera o PDF se nada estiver bloqueado (ou se o Yuri forcou) e,
    no pedido feito pelo CRM (subir_crm), sobe o PDF pro Storage e, se aprovado, poe no lead."""
    gravar_json(pasta / "dados.json", dados)
    gravar_json(pasta / "validacao.json", val)
    if auditorias:
        gravar_json(pasta / "auditoria.json", auditorias)
    bloqueado = bool(val["criticos"]) or bool(aud and aud["bloqueado"])
    ex["validacao"] = {k: len(v) for k, v in val.items()}
    if aud:
        ex["auditoria"] = {k: aud[k] for k in ("pontuacao_total", "status", "pontuacao", "falhas_criticas")}
    p = dados["prospect"]
    ind = ler_json(INDICE, {})
    reg = {"empresa": p["empresa"], "cidade": p["cidade"], "uf": p["uf"], "pasta": str(pasta),
           "gerado_em": datetime.now().isoformat(timespec="seconds"),
           "status": aud["status"] if aud else "sem_auditoria", "pontuacao": aud["pontuacao_total"] if aud else None,
           "bloqueado": bloqueado, "forcado": bool(forcar and bloqueado), "pdf": None, "ok": False, "anexado_em": None}
    pdf_ok, mapa_crm = False, None
    if bloqueado and not forcar:
        ex["resultado"] = "bloqueado"
        ex["erro"] = {"tipo": "analise", "msg": "; ".join(((aud or {}).get("falhas_criticas") or []) + val["criticos"])[:600]}
        log("falha crítica: PDF não gerado")
    else:
        pdf = pasta / f"NG_Mapa_de_Oportunidades_{slug(p['empresa_curta'])}.pdf"
        prog(90, "Montando o PDF")
        log("gerando o PDF...")
        try:
            rel = render.gerar(dados, pdf, previa=True)
        except Exception as e:  # noqa: BLE001
            raise ErroEtapa("renderizacao", f"{type(e).__name__}: {e}") from None
        pdf.with_suffix(".html").unlink(missing_ok=True)
        ex["render"] = {"ok": rel["ok"], "estouros": rel["estouros"], "mb": rel["mb"]}
        if not rel["ok"]:
            raise ErroEtapa("renderizacao", "conferência do PDF falhou: " + "; ".join(rel["estouros"] + rel["placeholders"])[:400])
        reg.update({"pdf": str(pdf), "ok": True})
        ex["resultado"] = "pdf"
        pdf_ok = True
        if subir_crm:
            aprovado = reg["status"] in APROVADOS or reg["forcado"]
            prog(96, "Guardando o PDF no lead" if aprovado else "Guardando o PDF pra sua revisão")
            res = crm.anexar(lead_id, pdf, resumo=f"Mapa de Oportunidades gerado em {reg['gerado_em'][:10]}",
                             definir_no_lead=aprovado)
            mapa_crm = res["mapa"]
            if aprovado:
                reg["anexado_em"] = datetime.now().isoformat(timespec="seconds")
    ind[lead_id] = reg
    gravar_json(INDICE, ind)
    fechar_execucao(ex)
    if enviar:
        hermes_send(mensagem(dados, ex, aud, val, pdf_ok))
        if pdf_ok:
            enviar_pdf(Path(reg["pdf"]), f"Mapa da {p['empresa']} para revisar")
            log("PDF enviado no Telegram pra revisão")
    pq = next((e for e in ex["etapas"] if e["agente"] == "pesquisador_v2"), {})
    return {"lead_id": lead_id, "pdf": reg["pdf"], "status": reg["status"], "pontuacao": reg["pontuacao"],
            "bloqueado": bloqueado, "forcado": reg["forcado"],
            "criticos": val["criticos"] + ((aud or {}).get("falhas_criticas") or []),
            "avisos": val["avisos"], "lacunas": dados.get("lacunas", []), "pasta": str(pasta),
            # resumo pra pagina do CRM
            "empresa": p["empresa"], "cidade": p["cidade"], "uf": p["uf"],
            "criterios": (aud or {}).get("pontuacao"), "sugestoes": (aud or {}).get("sugestoes", [])[:6],
            "teste_troca_de_nome": (aud or {}).get("teste_troca_de_nome"),
            "concorrentes": [c["nome_curto"] for c in dados["concorrentes"]],
            "segmentos": [s["nome"] for s in dados["segmentos"]],
            "mapa_crm": mapa_crm, "no_lead": bool(mapa_crm and reg["anexado_em"]),
            "revisoes": ex["revisoes"], "totais": ex.get("totais"),
            "buscas": pq.get("buscas"), "paginas": pq.get("paginas")}


def _falhou(ex: dict, e: Exception, enviar: bool):
    tipo = getattr(e, "tipo", None) or "pesquisa"
    ex["resultado"] = "erro"
    ex["erro"] = {"tipo": tipo, "msg": str(e)[:600]}
    fechar_execucao(ex)
    nomes = {"pesquisa": "na pesquisa", "analise": "na análise/auditoria", "renderizacao": "na montagem do PDF"}
    if enviar:
        try:
            hermes_send(f"⚠️ O Mapa travou {nomes.get(tipo, '')}: {str(e)[:300]}")
        except Exception:  # noqa: BLE001
            pass
    return {"erro": str(e)[:600], "tipo": tipo}


def executar_gerar(lead_id: str, *, enviar=False, subir_crm=False, prog=_sem_progresso) -> dict:
    """Pesquisa -> validacao -> auditoria (-> revisao) -> PDF. Usado pelo bot e pela fila do CRM."""
    ex = nova_execucao("gerar", lead_id)
    try:
        prog(3, "Lendo o lead no CRM")
        ctx_crm = crm.contexto(lead_id)
        l = ctx_crm["lead"]
        log(f"lead: {l['nome']}")
        contexto = pesquisa.montar_contexto(l, ctx_crm["candidatos"])
        cl = contexto["lead"]
        cache = ler_cache(cl.get("cidade") or "", cl.get("uf") or "") if cl.get("cidade") and cl.get("uf") else None
        n = {"b": 0, "p": 0}

        def ev(nome, alvo):
            n["b" if nome == "WebSearch" else "p"] += 1
            ultimo = validacao.dominio(alvo) if nome == "WebFetch" else "busca"
            prog(min(54, 8 + 3 * (n["b"] + n["p"])),
                 f"Pesquisando: {n['b']} buscas e {n['p']} páginas (última: {ultimo})")
        prog(8, "Pesquisando o escritório e o mercado" + (" (mercado do cache)" if cache else ""))
        try:
            res = pesquisa.pesquisar(contexto, cache_mercado=cache, log=log, ao_evento=ev)
        except ValueError as e:
            raise ErroEtapa("pesquisa", str(e)) from None
        dados, meta = res["dados"], res["meta"]
        registrar(ex, meta)
        ex["empresa"] = dados["prospect"]["empresa"]
        pasta = SAIDA / f"{slug(dados['prospect']['empresa'])}_{l['id'][:8]}" / datetime.now().strftime("%Y-%m-%d_%H%M")
        pasta.mkdir(parents=True, exist_ok=True)
        gravar_json(pasta / "pesquisa_original.json", dados)
        gravar_json(pasta / "pesquisa_meta.json", meta)
        gravar_json(pasta / "contexto.json", contexto)
        dados, val, aud, auditorias = validar_auditar(dados, contexto, ex, meta, l["id"], cache=cache, prog=prog)
        if not val["criticos"]:
            gravar_cache(dados, cache)
        return concluir(l["id"], pasta, dados, val, aud, auditorias, ex, enviar=enviar, subir_crm=subir_crm, prog=prog)
    except (ErroEtapa, RuntimeError, OSError) as e:
        return _falhou(ex, e, enviar)


def cmd_buscar(a):
    print(json.dumps(crm.buscar(a.alvo), ensure_ascii=False, indent=1))


def cmd_gerar(a):
    lead = resolver(a.alvo)
    out = executar_gerar(lead["id"], enviar=a.enviar)
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if "erro" in out:
        sys.exit(1)


def cmd_refazer(a):
    lead = resolver(a.alvo)
    reg = ler_json(INDICE, {}).get(lead["id"])
    if not reg:
        raise SystemExit(json.dumps({"erro": "esse lead ainda não tem Mapa gerado; use gerar"}, ensure_ascii=False))
    ex = nova_execucao("refazer", lead["id"])
    try:
        pasta = Path(reg["pasta"])
        dados = json.loads((pasta / "dados.json").read_text(encoding="utf-8"))
        contexto = ler_json(pasta / "contexto.json", None)
        if contexto is None:  # Mapa antigo, de antes da V2: busca o contexto de novo no CRM
            c = crm.contexto(lead["id"])
            contexto = pesquisa.montar_contexto(c["lead"], c["candidatos"])
        meta = ler_json(pasta / "pesquisa_meta.json", {})
        ex["empresa"] = dados["prospect"]["empresa"]
        dados, val, aud, auditorias = validar_auditar(
            dados, contexto, ex, meta, lead["id"], com_auditoria=not a.sem_auditoria, revisar=False,
            exigir_evidencias="evidencias" in dados)
        out = concluir(lead["id"], pasta, dados, val, aud, auditorias, ex, enviar=a.enviar, forcar=a.forcar)
    except (ErroEtapa, RuntimeError, OSError) as e:
        out = _falhou(ex, e, a.enviar)
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if "erro" in out:
        sys.exit(1)


def cmd_anexar(a):
    lead = resolver(a.alvo)
    ind = ler_json(INDICE, {})
    reg = ind.get(lead["id"])
    if not reg or not reg.get("pdf") or not Path(reg["pdf"]).exists():
        raise SystemExit(json.dumps({"erro": "não achei o PDF desse lead; gere de novo"}, ensure_ascii=False))
    liberado = reg.get("ok") and (reg.get("status") in APROVADOS or reg.get("forcado")
                                  or (reg.get("status") is None and not reg.get("bloqueado")))
    if not liberado and not a.forcar:
        raise SystemExit(json.dumps({"erro": f"o Mapa está '{reg.get('status')}' ({reg.get('pontuacao')}/100); "
                                             "corrija e refaça, ou anexe com --forcar se o Yuri mandar"}, ensure_ascii=False))
    res = crm.anexar(lead["id"], Path(reg["pdf"]), resumo=f"Mapa de Oportunidades gerado em {reg['gerado_em'][:10]}")
    reg["anexado_em"] = datetime.now().isoformat(timespec="seconds")
    gravar_json(INDICE, ind)
    print(json.dumps({"ok": True, "empresa": reg["empresa"], "arquivo": res["mapa"]["arquivo"]}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for nome, fn in (("buscar", cmd_buscar), ("gerar", cmd_gerar), ("refazer", cmd_refazer), ("anexar", cmd_anexar)):
        s = sub.add_parser(nome)
        s.add_argument("alvo")
        if nome in ("gerar", "refazer"):
            s.add_argument("--enviar", action="store_true", help="manda o resumo e o PDF no Telegram")
        if nome in ("refazer", "anexar"):
            s.add_argument("--forcar", action="store_true", help="so quando o Yuri mandar explicitamente")
        if nome == "refazer":
            s.add_argument("--sem-auditoria", action="store_true", help="pula o auditor (so validacao e PDF)")
        s.set_defaults(fn=fn)
    a = ap.parse_args()
    try:
        a.fn(a)
    except SystemExit:
        raise
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
