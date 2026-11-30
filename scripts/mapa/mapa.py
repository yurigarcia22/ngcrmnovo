"""Mapa de Oportunidades: do lead do Cold Call ao PDF anexado, pela assinatura do Claude.

Comandos (o bot "mapa" do Hermes chama estes):
    py -I mapa.py buscar "KRV"              lista os leads que batem com o texto
    py -I mapa.py gerar "KRV" [--enviar]    pesquisa + PDF; --enviar manda o PDF no Telegram pra revisao
    py -I mapa.py refazer "KRV" [--enviar]  gera o PDF de novo a partir do dados.json salvo (depois de corrigir)
    py -I mapa.py anexar "KRV"              guarda o ultimo PDF no lead do CRM (vai anexo no "Mandar e-mail")

"KRV" pode ser o id do lead ou um pedaco do nome; se bater mais de um, o comando lista e para.
Nada e anexado sem o Yuri revisar: gerar so manda pra ele; anexar e outro passo.
Arquivos em E:\\Projetos\\Grupo NG\\MAPAS (nada no disco C:).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import unicodedata
from datetime import datetime
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import crm  # noqa: E402
import pesquisa  # noqa: E402
import render  # noqa: E402

SAIDA = Path(os.environ.get("MAPA_SAIDA", r"E:\Projetos\Grupo NG\MAPAS"))
INDICE = SAIDA / "_indice.json"
HERMES = Path(os.environ.get("HERMES_EXE", Path.home() / "AppData/Local/hermes/bin/hermes.exe"))
PERFIL = os.environ.get("MAPA_PERFIL", "mapa")
DESTINO = os.environ.get("MAPA_DESTINO", "telegram:1016304725")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def slug(txt: str) -> str:
    s = unicodedata.normalize("NFKD", txt).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:40] or "lead"


def log(msg: str):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def ler_indice() -> dict:
    try:
        return json.loads(INDICE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def gravar_indice(ind: dict):
    SAIDA.mkdir(parents=True, exist_ok=True)
    INDICE.write_text(json.dumps(ind, ensure_ascii=False, indent=1), encoding="utf-8")


def resolver(alvo: str) -> dict:
    """Id ou pedaco do nome -> um lead. Varios: lista e para (o bot pergunta qual)."""
    if UUID.match(alvo.strip()):
        return {"id": alvo.strip()}
    achados = crm.buscar(alvo)
    if not achados:
        raise SystemExit(json.dumps({"erro": f"nenhum lead do Cold Call com '{alvo}' no nome"}, ensure_ascii=False))
    if len(achados) > 1:
        # o mesmo escritorio duplicado: fica o que tem decisor ou conversa mais recente
        nomes = {re.sub(r"\W+", "", a["nome"].lower())[:25] for a in achados}
        if len(nomes) == 1:
            achados.sort(key=lambda a: (bool(a["decisor"]), a["ultima_interacao"] or ""), reverse=True)
            return achados[0]
        raise SystemExit(json.dumps({"erro": "mais de um lead bate; diga qual", "opcoes": achados}, ensure_ascii=False))
    return achados[0]


def hermes_send(texto: str):
    r = subprocess.run([str(HERMES), "-p", PERFIL, "send", "--to", DESTINO, "--quiet", texto],
                       capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    if r.returncode != 0:
        raise RuntimeError(f"hermes send falhou: {(r.stderr or r.stdout).strip()[-400:]}")


def enviar_pdf(pdf: Path, legenda: str):
    """Manda o PDF direto pela API do Telegram, com o token do perfil do bot.
    O `hermes send MEDIA:` desiste antes do upload de ~2 MB acabar, acusa erro e o
    arquivo chega mesmo assim (e repetido em cada nova tentativa)."""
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


def mensagem_revisao(dados: dict, meta: dict, rel: dict) -> str:
    p = dados["prospect"]
    linhas = [f"📄 Mapa da {p['empresa']} ({p['cidade']}/{p['uf']})"]
    if meta:
        linhas.append(f"Pesquisa: {round(meta['segundos'] / 60, 1)} min pela assinatura ({meta['modelo']}).")
    concorr = ", ".join(c["nome_curto"] for c in dados["concorrentes"]) or "nenhum"
    linhas.append(f"Concorrentes: {concorr}.")
    linhas.append(f"Segmentos: {', '.join(s['nome'] for s in dados['segmentos']) or 'nenhum'}.")
    if not rel["ok"]:
        linhas.append("⚠️ Conferência do PDF achou problema: " + "; ".join(rel["estouros"] + rel["placeholders"])[:300])
    lac = dados.get("lacunas") or []
    if lac:
        linhas.append("\nO que não deu pra confirmar:")
        linhas += [f"• {x}" for x in lac[:6]]
        if len(lac) > 6:
            linhas.append(f"• e mais {len(lac) - 6} (no dados.json)")
    linhas.append('\nConfira o PDF. Pra pôr no lead, responda "anexar". Pra corrigir, me diga o quê.')
    return "\n".join(linhas)


def renderizar(lead_id: str, pasta: Path, dados: dict, meta: dict, enviar: bool) -> dict:
    p = dados["prospect"]
    pdf = pasta / f"NG_Mapa_de_Oportunidades_{slug(p['empresa_curta'])}.pdf"
    log("gerando o PDF...")
    rel = render.gerar(dados, pdf, previa=True)
    pdf.with_suffix(".html").unlink(missing_ok=True)
    ind = ler_indice()
    ind[lead_id] = {"empresa": p["empresa"], "pasta": str(pasta), "pdf": str(pdf),
                    "gerado_em": datetime.now().isoformat(timespec="seconds"), "ok": rel["ok"],
                    "anexado_em": None}
    gravar_indice(ind)
    if enviar:
        hermes_send(mensagem_revisao(dados, meta, rel))
        enviar_pdf(pdf, f"Mapa da {p['empresa']} para revisar")
        log("PDF enviado no Telegram pra revisão")
    return {"lead_id": lead_id, "pdf": str(pdf), "ok": rel["ok"], "estouros": rel["estouros"],
            "lacunas": dados.get("lacunas", [])}


def cmd_buscar(a):
    print(json.dumps(crm.buscar(a.alvo), ensure_ascii=False, indent=1))


def cmd_gerar(a):
    lead = resolver(a.alvo)
    ctx_crm = crm.contexto(lead["id"])
    l = ctx_crm["lead"]
    log(f"lead: {l['nome']}")
    contexto = pesquisa.montar_contexto(l, ctx_crm["candidatos"])
    res = pesquisa.pesquisar(contexto, log=log)
    dados, meta = res["dados"], res["meta"]
    pasta = SAIDA / f"{slug(dados['prospect']['empresa'])}_{l['id'][:8]}" / datetime.now().strftime("%Y-%m-%d_%H%M")
    pasta.mkdir(parents=True, exist_ok=True)
    (pasta / "dados.json").write_text(json.dumps(dados, ensure_ascii=False, indent=1), encoding="utf-8")
    (pasta / "pesquisa_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(renderizar(l["id"], pasta, dados, meta, a.enviar), ensure_ascii=False, indent=1))


def cmd_refazer(a):
    lead = resolver(a.alvo)
    reg = ler_indice().get(lead["id"])
    if not reg:
        raise SystemExit(json.dumps({"erro": "esse lead ainda não tem Mapa gerado; use gerar"}, ensure_ascii=False))
    pasta = Path(reg["pasta"])
    dados = json.loads((pasta / "dados.json").read_text(encoding="utf-8"))
    print(json.dumps(renderizar(lead["id"], pasta, dados, {}, a.enviar), ensure_ascii=False, indent=1))


def cmd_anexar(a):
    lead = resolver(a.alvo)
    ind = ler_indice()
    reg = ind.get(lead["id"])
    if not reg or not Path(reg["pdf"]).exists():
        raise SystemExit(json.dumps({"erro": "não achei o PDF desse lead; gere de novo"}, ensure_ascii=False))
    if not reg.get("ok"):
        raise SystemExit(json.dumps({"erro": "a conferência do PDF achou problema; refaça antes de anexar"}, ensure_ascii=False))
    res = crm.anexar(lead["id"], Path(reg["pdf"]), resumo=f"Mapa de Oportunidades gerado em {reg['gerado_em'][:10]}")
    reg["anexado_em"] = datetime.now().isoformat(timespec="seconds")
    gravar_indice(ind)
    print(json.dumps({"ok": True, "empresa": reg["empresa"], "arquivo": res["mapa"]["arquivo"]}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for nome, fn in (("buscar", cmd_buscar), ("gerar", cmd_gerar), ("refazer", cmd_refazer), ("anexar", cmd_anexar)):
        s = sub.add_parser(nome)
        s.add_argument("alvo")
        if nome in ("gerar", "refazer"):
            s.add_argument("--enviar", action="store_true", help="manda o PDF no Telegram pra revisao")
        s.set_defaults(fn=fn)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
