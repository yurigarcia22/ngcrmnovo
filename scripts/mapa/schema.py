"""Contrato dos dados do Mapa de Oportunidades.

O mesmo schema serve pra validar o JSON antes de gerar o PDF e pra pedir a
pesquisa ao Claude Code (--json-schema). Campo sem dado verificado vai como
null (ou lista vazia): o PDF omite ou mostra "indisponivel", nunca inventa.
"""
import json

TEXTO_CURTO = {"type": "string", "maxLength": 95}
URL = {"type": ["string", "null"], "maxLength": 400}
INT_OU_NULL = {"type": ["integer", "null"], "minimum": 0}

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["prospect", "ano", "diagnostico", "mercado", "reputacao", "posicionamento",
                 "concorrentes", "direcao_sugerida", "segmentos", "fonte_segmentos",
                 "empresas_recentes", "fonte_empresas_recentes", "honorario_mensal",
                 "carteira_atual", "lacunas"],
    "properties": {
        "prospect": {
            "type": "object",
            "additionalProperties": False,
            "required": ["empresa", "empresa_curta", "logradouro", "bairro", "cidade", "uf", "cep",
                         "site", "decisor", "maps_url"],
            "properties": {
                "empresa": {"type": "string", "minLength": 2, "maxLength": 60,
                            "description": "Nome do escritorio como aparece no PDF (curto e real, sem slogan)."},
                "empresa_curta": {"type": "string", "minLength": 2, "maxLength": 22,
                                  "description": "Nome bem curto pra tabela de concorrentes, ex.: VEC."},
                "logradouro": {"type": ["string", "null"], "maxLength": 70},
                "bairro": {"type": ["string", "null"], "maxLength": 40},
                "cidade": {"type": "string", "minLength": 2, "maxLength": 40},
                "uf": {"type": "string", "pattern": "^[A-Z]{2}$"},
                "cep": {"type": ["string", "null"], "pattern": "^\\d{5}-\\d{3}$"},
                "site": URL,
                "decisor": {"type": ["string", "null"], "maxLength": 40},
                "maps_url": URL,
            },
        },
        "ano": {"type": "integer", "minimum": 2026, "maximum": 2035},
        "diagnostico": {
            "type": "object",
            "additionalProperties": False,
            "required": ["presenca_digital", "concorrencia", "potenciais_clientes", "expansao"],
            "properties": {k: TEXTO_CURTO for k in ("presenca_digital", "concorrencia", "potenciais_clientes", "expansao")},
        },
        "mercado": {
            "type": "object",
            "additionalProperties": False,
            "required": ["estabelecimentos_ativos", "fora_mei", "data_base", "fonte", "bairros"],
            "properties": {
                "estabelecimentos_ativos": INT_OU_NULL,
                "fora_mei": INT_OU_NULL,
                "data_base": {"type": ["string", "null"], "pattern": "^\\d{4}-\\d{2}$"},
                "fonte": URL,
                "bairros": {"type": "array", "maxItems": 4, "items": {
                    "type": "object", "additionalProperties": False, "required": ["nome", "total"],
                    "properties": {"nome": {"type": "string", "maxLength": 32}, "total": {"type": "integer", "minimum": 0}}}},
            },
        },
        "reputacao": {
            "type": "object",
            "additionalProperties": False,
            "required": ["nota", "avaliacoes", "data_consulta", "fonte"],
            "properties": {
                "nota": {"type": ["number", "null"], "minimum": 1, "maximum": 5},
                "avaliacoes": INT_OU_NULL,
                "data_consulta": {"type": ["string", "null"], "pattern": "^\\d{4}-\\d{2}-\\d{2}$"},
                "fonte": URL,
            },
        },
        "posicionamento": {"type": ["string", "null"], "maxLength": 40,
                           "description": "Como o proprio escritorio se apresenta, em poucas palavras."},
        "concorrentes": {"type": "array", "maxItems": 3, "items": {
            "type": "object", "additionalProperties": False,
            "required": ["nome", "nome_curto", "nota", "avaliacoes", "posicionamento", "fonte"],
            "properties": {
                "nome": {"type": "string", "maxLength": 60},
                "nome_curto": {"type": "string", "maxLength": 22},
                "nota": {"type": ["number", "null"], "minimum": 1, "maximum": 5},
                "avaliacoes": INT_OU_NULL,
                "posicionamento": {"type": "string", "maxLength": 40},
                "fonte": URL,
            }}},
        "direcao_sugerida": {"type": ["string", "null"], "maxLength": 150},
        "segmentos": {"type": "array", "maxItems": 3, "items": {
            "type": "object", "additionalProperties": False, "required": ["nome", "total", "necessidade"],
            "properties": {
                "nome": {"type": "string", "maxLength": 30},
                "total": INT_OU_NULL,
                "necessidade": {"type": "string", "maxLength": 80},
            }}},
        "fonte_segmentos": URL,
        "empresas_recentes": {"type": "array", "maxItems": 4, "items": {
            "type": "object", "additionalProperties": False, "required": ["nome", "data", "porte"],
            "properties": {
                "nome": {"type": "string", "maxLength": 48},
                "data": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"},
                "porte": {"type": ["string", "null"], "maxLength": 12},
            }}},
        "fonte_empresas_recentes": URL,
        "honorario_mensal": {"type": "number", "minimum": 100, "maximum": 100000},
        "carteira_atual": {"type": ["string", "null"], "maxLength": 130},
        "lacunas": {"type": "array", "maxItems": 12, "items": {"type": "string", "maxLength": 160},
                    "description": "O que nao deu pra verificar. Vai pra revisao, nao pro PDF."},
        # V2 (30/11/2026): opcional aqui pra nao quebrar JSON antigo (ex.: VEC); obrigatorio na pesquisa.
        "evidencias": {"type": "array", "maxItems": 40, "items": {
            "type": "object", "additionalProperties": False,
            "required": ["campo", "url", "trecho", "data_consulta"],
            "properties": {
                "campo": {"type": "string", "maxLength": 60},
                "url": {"type": "string", "maxLength": 400},
                "trecho": {"type": "string", "maxLength": 220},
                "data_consulta": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"},
            }}},
    },
}

# A pesquisa precisa devolver as evidencias (o PDF nao usa esse campo).
SCHEMA_PESQUISA = json.loads(json.dumps(SCHEMA))
SCHEMA_PESQUISA["required"] = SCHEMA["required"] + ["evidencias"]

# Campos que o revisor de copy pode mudar; o resto e travado pelo codigo.
CAMPOS_TEXTO = ("diagnostico", "posicionamento", "direcao_sugerida", "carteira_atual")

_CRITERIOS = {
    "confiabilidade_factual": 25, "personalizacao_estrategica": 20, "qualidade_evidencias": 15,
    "relevancia_comercial": 15, "qualidade_copy": 10, "consistencia_estrategica": 10, "compatibilidade_tecnica": 5,
}
CRITERIOS = _CRITERIOS

SCHEMA_AUDITORIA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["status", "pontuacao_total", "pontuacao", "falhas_criticas", "sugestoes",
                 "teste_troca_de_nome", "precisa_nova_pesquisa"],
    "properties": {
        "status": {"type": "string", "enum": ["aprovado", "aprovado_com_sugestoes", "requer_revisao", "reprovado"]},
        "pontuacao_total": {"type": "integer", "minimum": 0, "maximum": 100},
        "pontuacao": {"type": "object", "additionalProperties": False, "required": list(_CRITERIOS),
                      "properties": {k: {"type": "integer", "minimum": 0, "maximum": v} for k, v in _CRITERIOS.items()}},
        "falhas_criticas": {"type": "array", "maxItems": 10, "items": {"type": "string", "maxLength": 300}},
        "sugestoes": {"type": "array", "maxItems": 12, "items": {
            "type": "object", "additionalProperties": False, "required": ["campo", "tipo", "problema", "sugestao"],
            "properties": {
                "campo": {"type": "string", "maxLength": 60},
                "tipo": {"type": "string", "enum": ["copy", "personalizacao", "evidencia", "fato"]},
                "problema": {"type": "string", "maxLength": 300},
                "sugestao": {"type": "string", "maxLength": 300},
            }}},
        "teste_troca_de_nome": {"type": "string", "maxLength": 400},
        "precisa_nova_pesquisa": {"type": "boolean"},
    },
}
