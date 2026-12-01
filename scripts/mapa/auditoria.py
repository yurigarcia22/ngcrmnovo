"""Agente 2 (auditor, NG Quality Score) e revisor de copy do Mapa.

auditar(): outro Claude, independente do pesquisador, da nota de 0 a 100 nos 7 criterios.
  So pode abrir ate 3 fontes (WebFetch) pra conferir. O status final e calculado aqui,
  pela soma dos criterios e pelas falhas criticas (dele + da validacao automatica).
revisar(): reescreve so os textos de copy seguindo as sugestoes do auditor, sem pesquisa
  nova e sem ferramenta nenhuma. O codigo trava todo o resto do JSON.
"""
import copy
import json
import os
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
from claude_cli import rodar  # noqa: E402
from schema import CRITERIOS, SCHEMA_AUDITORIA, SCHEMA_PESQUISA  # noqa: E402

MODELO = os.environ.get("MAPA_MODELO_AUDITOR", os.environ.get("MAPA_MODELO", "sonnet"))
LIMITES = {"aprovado": 90, "aprovado_com_sugestoes": 80, "requer_revisao": 60}


def classificar(total: int, criticos: list) -> str:
    if total >= 90:
        status = "aprovado"
    elif total >= 80:
        status = "aprovado_com_sugestoes"
    elif total >= 60:
        status = "requer_revisao"
    else:
        status = "reprovado"
    if criticos and status in ("aprovado", "aprovado_com_sugestoes"):
        status = "requer_revisao"  # falha critica impede aprovacao, qualquer que seja a nota
    return status


def auditar(dados: dict, contexto: dict, validacao: dict, meta_pesquisa: dict, log=print, ao_evento=None) -> dict:
    entrada = "\n\n".join([
        "DADOS ORIGINAIS DO LEAD (CRM):\n" + json.dumps(contexto["lead"], ensure_ascii=False, indent=1),
        "CANDIDATOS DO CRM (nota e avaliações do Google Maps):\n" + json.dumps(contexto["candidatos"], ensure_ascii=False),
        "JSON DO PESQUISADOR:\n" + json.dumps({k: v for k, v in dados.items() if k != "evidencias"}, ensure_ascii=False, indent=1),
        "EVIDÊNCIAS REGISTRADAS PELO PESQUISADOR:\n" + json.dumps(dados.get("evidencias", []), ensure_ascii=False, indent=1),
        "FONTES CONSULTADAS (registro automático das ferramentas):\n" + json.dumps(
            {"buscas": meta_pesquisa.get("consultas", []), "paginas_abertas": meta_pesquisa.get("urls_abertas", [])},
            ensure_ascii=False, indent=1),
        "VALIDAÇÃO AUTOMÁTICA (feita por código):\n" + json.dumps(validacao, ensure_ascii=False, indent=1),
        "SCHEMA ESPERADO:\n" + json.dumps(SCHEMA_PESQUISA, ensure_ascii=False),
        "Audite e devolva o JSON da auditoria.",
    ])
    log("auditando (NG Quality Score)...")
    aud, meta = rodar((AQUI / "prompts" / "auditor.md").read_text(encoding="utf-8"), entrada, SCHEMA_AUDITORIA,
                      ferramentas="WebFetch", modelo=MODELO, etapa="analise", tempo_max=1200,
                      ao_evento=ao_evento)
    # a nota final e a soma dos criterios (nao confia na conta nem no status do modelo)
    pont = {k: max(0, min(int(aud["pontuacao"].get(k, 0)), teto)) for k, teto in CRITERIOS.items()}
    aud["pontuacao"] = pont
    aud["pontuacao_total"] = sum(pont.values())
    criticos = list(aud["falhas_criticas"]) + list(validacao.get("criticos", []))
    aud["status_modelo"] = aud["status"]
    aud["status"] = classificar(aud["pontuacao_total"], criticos)
    aud["bloqueado"] = bool(criticos)
    meta["agente"] = "auditor"
    log(f"auditoria: {aud['pontuacao_total']}/100, {aud['status']}"
        + (f", {len(criticos)} falha(s) crítica(s)" if criticos else "") + f" ({meta['segundos']} s)")
    return {"auditoria": aud, "meta": meta}


def precisa_revisao(aud: dict) -> bool:
    """Revisao direcionada so quando o problema e de texto e nada esta bloqueado."""
    if aud["bloqueado"] or aud["pontuacao_total"] >= 90:
        return False
    return any(s["tipo"] in ("copy", "personalizacao") for s in aud["sugestoes"])


def _travar(original: dict, revisado: dict) -> tuple:
    """Copia do revisado so os campos de texto liberados; o resto fica como estava."""
    novo = copy.deepcopy(original)
    mudou = []
    try:
        for k in ("presenca_digital", "concorrencia", "potenciais_clientes", "expansao"):
            if revisado["diagnostico"][k] != original["diagnostico"][k]:
                novo["diagnostico"][k] = revisado["diagnostico"][k]
                mudou.append(f"diagnostico.{k}")
        for k in ("posicionamento", "direcao_sugerida", "carteira_atual"):
            if revisado.get(k) != original.get(k):
                novo[k] = revisado.get(k)
                mudou.append(k)
        for lista, campo in (("concorrentes", "posicionamento"), ("segmentos", "necessidade")):
            if len(revisado.get(lista, [])) == len(original[lista]):
                for i, item in enumerate(revisado[lista]):
                    if item.get(campo) != original[lista][i][campo]:
                        novo[lista][i][campo] = item.get(campo)
                        mudou.append(f"{lista}[{i}].{campo}")
    except (KeyError, TypeError):
        pass
    return novo, mudou


def revisar(dados: dict, contexto: dict, aud: dict, log=print) -> dict:
    sugestoes = [s for s in aud["sugestoes"] if s["tipo"] in ("copy", "personalizacao")]
    entrada = "\n\n".join([
        "DADOS DO LEAD (CRM):\n" + json.dumps(contexto["lead"], ensure_ascii=False, indent=1),
        "JSON DO ESTUDO:\n" + json.dumps(dados, ensure_ascii=False, indent=1),
        "SUGESTÕES DO AUDITOR:\n" + json.dumps(sugestoes, ensure_ascii=False, indent=1),
        "TESTE DA TROCA DE NOME (auditor):\n" + aud.get("teste_troca_de_nome", ""),
        "Revise os textos e devolva o JSON completo.",
    ])
    log(f"revisando a copy ({len(sugestoes)} sugestões)...")
    revisado, meta = rodar((AQUI / "prompts" / "revisor.md").read_text(encoding="utf-8"), entrada, SCHEMA_PESQUISA,
                           ferramentas="", modelo=MODELO, etapa="analise", tempo_max=900)
    novo, mudou = _travar(dados, revisado)
    meta["agente"] = "revisor"
    meta["campos_mudados"] = mudou
    log(f"revisão pronta: {len(mudou)} campo(s) reescrito(s) ({meta['segundos']} s)")
    return {"dados": novo, "meta": meta}
