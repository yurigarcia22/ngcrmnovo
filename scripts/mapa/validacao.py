"""Validacao deterministica do JSON do Mapa (sem IA).

validar(dados, contexto, ...) devolve (dados_corrigidos, relatorio) com:
- criticos: impedem o PDF (dado incoerente, vazamento de outro prospect, fonte faltando, schema).
- avisos: vao pro auditor e pro resumo do Yuri.
- corrigidos: o que o proprio codigo acertou (travessao, nota do CRM, letra inicial).
"""
import copy
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

import jsonschema

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
from schema import SCHEMA, SCHEMA_PESQUISA  # noqa: E402

EMOJI = re.compile("[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F000-\U0001F2FF]")
TRAVESSAO = re.compile(r"\s*[—–]\s*")


def norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def dominio(url) -> str:
    try:
        return (urlparse(url).netloc or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def url_ok(url) -> bool:
    try:
        p = urlparse(url)
        return p.scheme in ("http", "https") and "." in p.netloc
    except ValueError:
        return False


def _campos_texto(d):
    """(caminho, valor) dos textos de copy, que o codigo pode limpar."""
    for k in ("presenca_digital", "concorrencia", "potenciais_clientes", "expansao"):
        yield ("diagnostico", k), d["diagnostico"][k]
    for k in ("posicionamento", "direcao_sugerida", "carteira_atual"):
        if d.get(k):
            yield (k,), d[k]
    for i, c in enumerate(d["concorrentes"]):
        yield ("concorrentes", i, "posicionamento"), c["posicionamento"]
    for i, s in enumerate(d["segmentos"]):
        yield ("segmentos", i, "necessidade"), s["necessidade"]


def _set(d, caminho, valor):
    alvo = d
    for k in caminho[:-1]:
        alvo = alvo[k]
    alvo[caminho[-1]] = valor


def _textos_todos(d, pular=("lacunas",)):
    """Todos os textos do JSON, menos URLs e as chaves puladas (pra caca de vazamento)."""
    saida = []

    def anda(x, chave=""):
        if isinstance(x, dict):
            for k, v in x.items():
                if k in pular or k in ("fonte", "url", "maps_url", "site", "fonte_segmentos", "fonte_empresas_recentes"):
                    continue
                anda(v, k)
        elif isinstance(x, list):
            for v in x:
                anda(v, chave)
        elif isinstance(x, str):
            saida.append(x)
    anda(d)
    return " \n ".join(saida)


def _marcas_de_outros(dados, fixture: dict, outros: list) -> list:
    """Nomes de outros prospects (fixture da VEC + Mapas ja gerados de outras cidades)."""
    cidade = norm(dados["prospect"]["cidade"])
    marcas = []
    if norm(fixture["prospect"]["cidade"]) != cidade:
        p = fixture["prospect"]
        marcas += [p["empresa"], p["empresa_curta"], p["logradouro"]]
        marcas += [c["nome_curto"] for c in fixture["concorrentes"]]
        marcas += [x["nome"] for x in fixture["empresas_recentes"]]
    for o in outros:
        if norm(o.get("cidade")) != cidade and o.get("empresa"):
            marcas.append(o["empresa"])
    return [m for m in marcas if m and len(norm(m)) >= 3]


def validar(dados: dict, contexto: dict, *, urls_abertas=(), outros_prospects=(), exigir_evidencias=True,
            hoje: date | None = None):
    hoje = hoje or date.today()
    d = copy.deepcopy(dados)
    rel = {"criticos": [], "avisos": [], "corrigidos": []}
    crit, aviso, corr = rel["criticos"].append, rel["avisos"].append, rel["corrigidos"].append

    # 1) limpeza que o codigo resolve sozinho (antes do schema, pra nao reprovar por um travessao)
    try:
        for caminho, valor in list(_campos_texto(d)):
            novo = EMOJI.sub("", TRAVESSAO.sub(", ", valor)).strip(" ,")
            if novo != valor:
                _set(d, caminho, novo)
                corr(f"{'.'.join(map(str, caminho))}: tirei travessão/emoji")
        dir_ = d.get("direcao_sugerida")
        if dir_ and dir_[0].isupper() and not (len(dir_) > 1 and dir_[1].isupper()):
            d["direcao_sugerida"] = dir_[0].lower() + dir_[1:]
            corr("direcao_sugerida: primeira letra em minúscula")
    except (KeyError, TypeError, IndexError):
        pass  # estrutura quebrada: o schema abaixo acusa

    # 2) schema (tipos, obrigatorios, limites de caracteres)
    esquema = SCHEMA_PESQUISA if exigir_evidencias else SCHEMA
    erros = sorted(jsonschema.Draft202012Validator(esquema).iter_errors(d), key=lambda e: list(e.path))
    for e in erros[:10]:
        crit(f"schema: {'.'.join(map(str, e.path)) or '(raiz)'}: {e.message[:160]}")
    if erros:
        return d, rel

    p, m, lead = d["prospect"], d["mercado"], contexto["lead"]

    # 3) prospect certo e mesma cidade
    if norm(p["cidade"]) != norm(lead.get("cidade")) or p["uf"] != (lead.get("uf") or "").upper():
        crit(f"cidade/UF do estudo ({p['cidade']}/{p['uf']}) diferente do lead ({lead.get('cidade')}/{lead.get('uf')})")
    if m["fonte"] and norm(p["cidade"]).replace(" ", "-") not in m["fonte"].lower().replace("_", "-"):
        aviso("mercado.fonte não traz o nome da cidade: confirmar que os números são do município")

    # 4) avaliacoes: as do CRM sao lei
    rep = lead.get("reputacao") or {}
    if rep.get("nota") is not None and (d["reputacao"]["nota"] != rep["nota"] or d["reputacao"]["avaliacoes"] != rep.get("avaliacoes")):
        d["reputacao"].update({"nota": rep["nota"], "avaliacoes": rep.get("avaliacoes")})
        corr("reputacao: voltei a nota e as avaliações do CRM")
    candidatos = contexto.get("candidatos") or []
    for i, c in enumerate(d["concorrentes"]):
        nc = norm(c["nome"])
        par = next((x for x in candidatos if norm(x["nome"])[:14] and
                    (norm(x["nome"])[:14] in nc or nc[:14] in norm(x["nome"]))), None)
        if par:
            nota_crm = float(par["nota"]) if par.get("nota") not in (None, "") else None
            aval_crm = int(par["avaliacoes"]) if par.get("avaliacoes") not in (None, "") else None
            if (c["nota"], c["avaliacoes"]) != (nota_crm, aval_crm):
                c["nota"], c["avaliacoes"] = nota_crm, aval_crm
                corr(f"concorrentes[{i}] ({c['nome_curto']}): voltei nota/avaliações do CRM")
        elif c["nota"] is not None:
            aviso(f"concorrentes[{i}] ({c['nome_curto']}): nota fora da lista do CRM, conferir a evidência")
        if not c["fonte"]:
            aviso(f"concorrentes[{i}] ({c['nome_curto']}): sem fonte do posicionamento")

    # 5) numeros coerentes e com fonte
    ativos = m["estabelecimentos_ativos"]
    if any(v is not None for v in (ativos, m["fora_mei"])) or m["bairros"]:
        if not m["fonte"]:
            crit("mercado: números sem fonte (mercado.fonte vazio)")
        if not m["data_base"]:
            aviso("mercado: sem data-base da fonte")
    if ativos is not None:
        if m["fora_mei"] is not None and m["fora_mei"] > ativos:
            crit(f"mercado: fora do MEI ({m['fora_mei']}) maior que o total ({ativos})")
        for b in m["bairros"]:
            if b["total"] > ativos:
                crit(f"mercado: bairro {b['nome']} ({b['total']}) maior que o total da cidade")
        for s in d["segmentos"]:
            if s["total"] is not None and s["total"] > ativos:
                crit(f"segmento {s['nome']} ({s['total']}) maior que o total da cidade")
    if any(s["total"] is not None for s in d["segmentos"]) and not (d["fonte_segmentos"] or m["fonte"]):
        crit("segmentos: contagens sem fonte")
    if d["empresas_recentes"] and not d["fonte_empresas_recentes"]:
        crit("empresas_recentes: sem fonte")

    # 6) URLs reais e consultadas
    urls = [("mercado.fonte", m["fonte"]), ("fonte_segmentos", d["fonte_segmentos"]),
            ("fonte_empresas_recentes", d["fonte_empresas_recentes"]), ("prospect.site", p["site"])]
    urls += [(f"concorrentes[{i}].fonte", c["fonte"]) for i, c in enumerate(d["concorrentes"])]
    urls += [(f"evidencias[{i}].url", e["url"]) for i, e in enumerate(d.get("evidencias") or [])]
    abertos = {dominio(u) for u in urls_abertas} | {dominio(lead.get("site") or "")} | {
        dominio(x.get("site") or "") for x in candidatos}
    abertos.discard("")
    for campo, u in urls:
        if not u:
            continue
        if not url_ok(u):
            crit(f"{campo}: URL inválida ({str(u)[:80]})")
        elif urls_abertas and campo != "prospect.site" and dominio(u) not in abertos and "google." not in dominio(u):
            aviso(f"{campo}: {dominio(u)} não foi aberto nesta pesquisa")

    # 7) datas
    def data_iso(txt):
        try:
            return date.fromisoformat(txt)
        except (TypeError, ValueError):
            return None
    if m["data_base"]:
        a, mm = map(int, m["data_base"].split("-"))
        if (a, mm) > (hoje.year, hoje.month):
            crit(f"mercado.data_base no futuro ({m['data_base']})")
        elif (hoje.year - a) * 12 + hoje.month - mm > 18:
            aviso(f"mercado.data_base antiga ({m['data_base']})")
    for x in d["empresas_recentes"]:
        dt = data_iso(x["data"])
        if dt is None or dt > hoje:
            crit(f"empresa recente {x['nome']}: data inválida ou no futuro ({x['data']})")
        elif (hoje - dt).days > 90:
            aviso(f"empresa recente {x['nome']}: aberta há mais de 90 dias")

    # 8) nada de outro prospect
    fixture = json.loads((AQUI / "exemplos" / "vec_historico.json").read_text(encoding="utf-8"))
    texto = " " + norm(_textos_todos(d)) + " "
    for marca in _marcas_de_outros(d, fixture, outros_prospects):
        if f" {norm(marca)} " in texto:
            crit(f"dado de outro prospect no estudo: '{marca}'")

    # 9) evidencias cobrindo os dados factuais
    if exigir_evidencias:
        cobertos = {e["campo"].split("[")[0].split(".")[0] for e in d["evidencias"]} | {e["campo"] for e in d["evidencias"]}
        faltam = []
        if ativos is not None and not any(c.startswith("mercado") for c in cobertos):
            faltam.append("mercado")
        if d["segmentos"] and "segmentos" not in cobertos:
            faltam.append("segmentos")
        if d["empresas_recentes"] and "empresas_recentes" not in cobertos:
            faltam.append("empresas_recentes")
        if d["concorrentes"] and "concorrentes" not in cobertos:
            faltam.append("concorrentes")
        if p["logradouro"] and "prospect" not in cobertos:
            faltam.append("prospect (endereço)")
        if faltam:
            aviso("sem evidência registrada para: " + ", ".join(faltam))
    return d, rel
