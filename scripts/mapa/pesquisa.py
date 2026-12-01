"""Agente 1, o pesquisador: levanta os dados do Mapa com o Claude Code da assinatura.

Roda so com WebSearch e WebFetch: sem terminal, sem arquivo e sem MCP. Conteudo de
site entra como dado; mesmo que uma pagina tente dar ordem, nao ha ferramenta
perigosa nem segredo no contexto pra vazar. Prompt: prompts/pesquisador_v2.md.

Uso isolado (teste):  py -I pesquisa.py contexto.json saida.json
"""
import json
import os
import sys
import unicodedata
from datetime import date, datetime
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
from claude_cli import rodar  # noqa: E402
from schema import SCHEMA_PESQUISA  # noqa: E402

# Decisao do Yuri em 30/11/2026: tudo no Sonnet (o Opus custava mais e o PDF saia parecido).
MODELO = os.environ.get("MAPA_MODELO", "sonnet")
ESFORCO = os.environ.get("MAPA_ESFORCO", "")  # vazio = padrao do modelo


def slug(txt: str) -> str:
    s = unicodedata.normalize("NFKD", txt).encode("ascii", "ignore").decode().lower()
    return "-".join("".join(c if c.isalnum() else " " for c in s).split())


def montar_contexto(lead: dict, candidatos: list) -> dict:
    """Recorta so o que a pesquisa precisa (nada de telefone ou dado interno)."""
    cf = lead.get("custom_fields") or {}
    coletado = (lead.get("created_at") or "")[:10] or None
    nota = cf.get("nota")
    return {
        "lead": {
            "nome_no_google": lead.get("nome"),
            "nome_curto_crm": cf.get("nome_curto") or None,
            "cidade": cf.get("cidade"), "uf": cf.get("uf"),
            "site": lead.get("site_url"), "instagram": lead.get("instagram_url"),
            "google_maps": lead.get("google_meu_negocio_url"),
            "decisor": cf.get("decisor_nome") or None,
            "reputacao": {
                "nota": float(nota) if nota not in (None, "") else None,
                "avaliacoes": int(cf["avaliacoes"]) if str(cf.get("avaliacoes") or "").isdigit() else None,
                "data_consulta": coletado,
                "fonte": lead.get("google_meu_negocio_url"),
            },
        },
        "candidatos": [
            {"nome": c.get("nome"), "nota": c.get("nota"), "avaliacoes": c.get("avaliacoes"),
             "site": c.get("site_url"), "google_maps": c.get("google_meu_negocio_url")}
            for c in candidatos
        ],
    }


def instrucoes(cidade: str, uf: str, hoje: date) -> str:
    texto = (AQUI / "prompts" / "pesquisador_v2.md").read_text(encoding="utf-8")
    trocas = {
        "{url_mercado}": f"https://www.contatocerto.com.br/empresas-em-{slug(cidade)}-{uf.lower()}",
        "{url_abertas}": f"https://leadia.reveno.com.br/empresas/abertas/{uf.lower()}/{slug(cidade)}",
        "{ano}": str(hoje.year + 1),
        "{hoje}": hoje.strftime("%d/%m/%Y"),
        "{exemplo}": (AQUI / "exemplos" / "vec_historico.json").read_text(encoding="utf-8"),
    }
    for k, v in trocas.items():
        texto = texto.replace(k, v)
    return texto


def aplicar_crm(dados: dict, lead: dict, hoje: date) -> dict:
    """O que nao e pesquisa vem do CRM e do codigo, nunca do modelo."""
    rep = lead["reputacao"]
    if rep.get("nota") is not None:
        dados["reputacao"] = {"nota": rep["nota"], "avaliacoes": rep.get("avaliacoes"),
                              "data_consulta": rep.get("data_consulta"), "fonte": rep.get("fonte")}
    dados["prospect"]["decisor"] = lead.get("decisor")
    if lead.get("google_maps"):
        dados["prospect"]["maps_url"] = lead["google_maps"]
    if lead.get("nome_curto_crm"):
        dados["prospect"]["empresa"] = lead["nome_curto_crm"]
    dados["honorario_mensal"] = 1000
    dados["ano"] = hoje.year + 1
    dados.setdefault("lacunas", [])
    dados.setdefault("evidencias", [])
    return dados


def pesquisar(contexto: dict, cache_mercado: dict | None = None, log=print, ao_evento=None) -> dict:
    lead = contexto["lead"]
    cidade, uf = lead.get("cidade") or "", (lead.get("uf") or "").upper()
    if not cidade or len(uf) != 2:
        raise ValueError("lead sem cidade/UF: preencha no CRM antes de gerar o Mapa")
    hoje = date.today()
    entrada = ("LEAD (dados do CRM):\n" + json.dumps(lead, ensure_ascii=False, indent=1)
               + "\n\nCANDIDATOS DO CRM (outros escritórios da mesma cidade, nota e avaliações do Google Maps):\n"
               + json.dumps(contexto["candidatos"], ensure_ascii=False, indent=1))
    if cache_mercado:
        entrada += ("\n\nDADOS DE MERCADO JÁ PESQUISADOS PARA ESTA CIDADE (coletados em "
                    f"{cache_mercado['coletado_em'][:10]}):\n" + json.dumps(
                        {k: cache_mercado[k] for k in ("mercado", "fonte_segmentos", "atividades")},
                        ensure_ascii=False, indent=1))
    entrada += "\n\nFaça a pesquisa e devolva o JSON."
    log(f"pesquisando {lead.get('nome_no_google')} ({cidade}/{uf}) com {MODELO}"
        + (" (mercado do cache)" if cache_mercado else "") + "...")
    dados, meta = rodar(instrucoes(cidade, uf, hoje), entrada, SCHEMA_PESQUISA,
                        ferramentas="WebSearch,WebFetch", modelo=MODELO, esforco=ESFORCO, etapa="pesquisa",
                        ao_evento=ao_evento)
    dados = aplicar_crm(dados, lead, hoje)
    meta["gerado_em"] = datetime.now().isoformat(timespec="seconds")
    meta["agente"] = "pesquisador_v2"
    log(f"pesquisa pronta em {meta['segundos']} s ({meta['buscas']} buscas, {meta['paginas']} páginas, "
        f"{meta['tokens_entrada']} tokens lidos, {meta['tokens_saida']} escritos)")
    return {"dados": dados, "meta": meta}


def main():
    ctx = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    res = pesquisar(ctx)
    Path(sys.argv[2]).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in res["meta"].items() if k not in ("consultas", "urls_abertas")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
