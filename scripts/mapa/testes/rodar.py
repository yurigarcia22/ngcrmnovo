"""Testes offline do Mapa (sem internet, sem Claude): py -I testes/rodar.py

Cobre a validacao deterministica, as contas da simulacao, a classificacao do NG Quality
Score, a trava do revisor de copy e o PDF com a VEC historica e com um prospect ficticio
(claramente marcado como TESTE) cheio de campos faltando.
"""
import copy
import json
import sys
from datetime import date
from pathlib import Path

AQUI = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AQUI))
import auditoria  # noqa: E402
import render  # noqa: E402
import validacao  # noqa: E402

SAIDA = Path(r"E:\Projetos\Grupo NG\MAPAS\teste")
HOJE = date(2026, 11, 30)
falhas, total = [], 0


def caso(nome, cond, detalhe=""):
    global total
    total += 1
    if not cond:
        falhas.append(f"{nome} {detalhe}")
    print(("ok   " if cond else "FALHOU ") + nome)


VEC = json.loads((AQUI / "exemplos" / "vec_historico.json").read_text(encoding="utf-8"))
CTX_VEC = {"lead": {"cidade": "Taubaté", "uf": "SP", "site": "https://veccontabil.com.br",
                    "reputacao": {"nota": 4.9, "avaliacoes": 96}}, "candidatos": []}

# Prospect ficticio de TESTE (dados inventados de proposito, nunca vao pra cliente)
FICT = {
    "prospect": {"empresa": "TESTE Contabilidade Fictícia", "empresa_curta": "TESTE", "logradouro": "Rua de Teste, 1",
                 "bairro": "Centro", "cidade": "Contagem", "uf": "MG", "cep": "32000-000",
                 "site": "https://teste.example.com", "decisor": "Fulana", "maps_url": None},
    "ano": 2027,
    "diagnostico": {"presenca_digital": "Site de teste.", "concorrencia": "Diferencial de teste.",
                    "potenciais_clientes": "Segmentos de teste a validar.", "expansao": "Expansão de teste."},
    "mercado": {"estabelecimentos_ativos": 1000, "fora_mei": 400, "data_base": "2026-10",
                "fonte": "https://www.contatocerto.com.br/empresas-em-contagem-mg",
                "bairros": [{"nome": "Centro", "total": 200}]},
    "reputacao": {"nota": 4.5, "avaliacoes": 10, "data_consulta": "2026-11-24", "fonte": None},
    "posicionamento": "Teste consultivo",
    "concorrentes": [{"nome": "Concorrente Teste Um", "nome_curto": "Conc Um", "nota": 4.0, "avaliacoes": 5,
                      "posicionamento": "Teste", "fonte": "https://um.example.com"}],
    "direcao_sugerida": "testar uma direção de exemplo.",
    "segmentos": [{"nome": "Segmento Teste", "total": 50, "necessidade": "Necessidade de teste."}],
    "fonte_segmentos": "https://www.contatocerto.com.br/empresas-em-contagem-mg",
    "empresas_recentes": [{"nome": "Empresa Teste Recente", "data": "2026-11-20", "porte": "ME"}],
    "fonte_empresas_recentes": "https://leadia.reveno.com.br/empresas/abertas/mg/contagem",
    "honorario_mensal": 1000, "carteira_atual": "Carteira de teste.", "lacunas": [],
    "evidencias": [{"campo": c, "url": "https://www.contatocerto.com.br/empresas-em-contagem-mg", "trecho": "teste",
                    "data_consulta": "2026-11-30"}
                   for c in ("mercado.estabelecimentos_ativos", "segmentos[0].total", "empresas_recentes[0]",
                             "concorrentes[0].posicionamento", "prospect.logradouro")],
}
CTX_FICT = {"lead": {"cidade": "Contagem", "uf": "MG", "site": "https://teste.example.com",
                     "reputacao": {"nota": 4.5, "avaliacoes": 10}},
            "candidatos": [{"nome": "Concorrente Teste Um", "nota": "4.2", "avaliacoes": 7, "site": None}]}


def val(d, ctx=CTX_FICT, **kw):
    return validacao.validar(d, ctx, hoje=HOJE, **kw)


def mut(f):
    d = copy.deepcopy(FICT)
    f(d)
    return d


print("== validação")
_, r = val(VEC, CTX_VEC, exigir_evidencias=False)
caso("VEC histórica passa sem falha crítica", not r["criticos"], r["criticos"])
d, r = val(FICT)
caso("fictício base: sem falha crítica", not r["criticos"], r["criticos"])
caso("fictício base: nota do concorrente volta pra do CRM", d["concorrentes"][0]["nota"] == 4.2 and d["concorrentes"][0]["avaliacoes"] == 7)

d, r = val(mut(lambda d: d.update(direcao_sugerida="Explorar — a reputação local.")))
caso("travessão e maiúscula corrigidos", d["direcao_sugerida"] == "explorar, a reputação local." and len(r["corrigidos"]) >= 2, d["direcao_sugerida"])
_, r = val(mut(lambda d: d.update(direcao_sugerida="seguir o modelo da Dulce Moraes na cidade.")))
caso("vazamento da VEC (Dulce Moraes) é crítico", any("outro prospect" in c for c in r["criticos"]), r["criticos"])
_, r = val(FICT, outros_prospects=[{"empresa": "Contabilidade Fictícia", "cidade": "Uberaba"}])
caso("vazamento de outro Mapa (outra cidade) é crítico", any("outro prospect" in c for c in r["criticos"]), r["criticos"])
_, r = val(mut(lambda d: d["mercado"].update(fora_mei=5000)))
caso("fora do MEI maior que o total é crítico", any("fora do MEI" in c for c in r["criticos"]))
_, r = val(mut(lambda d: d["mercado"].update(fonte=None)))
caso("número de mercado sem fonte é crítico", any("sem fonte" in c for c in r["criticos"]))
_, r = val(mut(lambda d: d["empresas_recentes"][0].update(data="2026-12-25")))
caso("empresa recente com data no futuro é crítico", any("futuro" in c for c in r["criticos"]))
_, r = val(mut(lambda d: d["prospect"].update(cidade="Betim")))
caso("cidade diferente do lead é crítico", any("cidade/UF" in c for c in r["criticos"]))
_, r = val(mut(lambda d: d.update(posicionamento="x" * 50)))
caso("texto acima do limite reprova no schema", any(c.startswith("schema:") for c in r["criticos"]))
_, r = val(mut(lambda d: d["concorrentes"][0].update(fonte="site-sem-protocolo")))
caso("URL inválida é crítico", any("URL inválida" in c for c in r["criticos"]))
_, r = val(mut(lambda d: d.update(evidencias=[])))
caso("falta de evidência vira aviso", any("sem evidência" in a for a in r["avisos"]))
_, r = val(FICT, urls_abertas=["https://www.contatocerto.com.br/x"])
caso("fonte não aberta vira aviso", any("não foi aberto" in a for a in r["avisos"]))

print("== NG Quality Score e revisor")
caso("95 sem falha = aprovado", auditoria.classificar(95, []) == "aprovado")
caso("85 sem falha = aprovado com sugestões", auditoria.classificar(85, []) == "aprovado_com_sugestoes")
caso("95 com falha crítica não aprova", auditoria.classificar(95, ["x"]) == "requer_revisao")
caso("50 = reprovado", auditoria.classificar(50, []) == "reprovado")
rev = copy.deepcopy(FICT)
rev["direcao_sugerida"] = "texto novo da direção."
rev["mercado"]["estabelecimentos_ativos"] = 999999
rev["concorrentes"][0]["nota"] = 1.0
rev["segmentos"][0]["necessidade"] = "Necessidade reescrita."
novo, mudou = auditoria._travar(FICT, rev)
caso("revisor: texto muda, número e nota ficam travados",
     novo["direcao_sugerida"] == "texto novo da direção." and novo["mercado"]["estabelecimentos_ativos"] == 1000
     and novo["concorrentes"][0]["nota"] == 4.0 and novo["segmentos"][0]["necessidade"] == "Necessidade reescrita.", mudou)

print("== comandos do bot")
import mapa  # noqa: E402
for nome in ("cmd_buscar", "cmd_gerar", "cmd_refazer", "cmd_anexar", "executar_gerar"):
    caso(f"mapa.{nome} existe", callable(getattr(mapa, nome, None)))
import fila  # noqa: E402
caso("fila.processar existe", callable(getattr(fila, "processar", None)))

print("== contas")
s = render.simulacao(1000)
caso("simulação 3/5/10 com R$ 1.000", [(x["mes"], x["ano"]) for x in s] == [(3000, 36000), (5000, 60000), (10000, 120000)])
caso("R$ 4,5 mil", render.reais_curto(4500) == "R$ 4,5 mil")
caso("R$ 1,2 mi", render.reais_curto(1_200_000) == "R$ 1,2 mi")
caso("R$ 2.500", render.reais(2500) == "R$ 2.500")

print("== PDF")
rel = render.gerar(VEC, SAIDA / "teste_VEC.pdf")
caso("VEC: 8 páginas, sem estouro, WhatsApp ok", rel["ok"], rel)
vazio = copy.deepcopy(FICT)
vazio["prospect"].update(empresa="TESTE Escritório de Contabilidade com Nome Bem Comprido Ltda"[:60],
                         logradouro=None, bairro=None, cep=None, site=None, decisor=None)
vazio["mercado"] = {"estabelecimentos_ativos": None, "fora_mei": None, "data_base": None, "fonte": None, "bairros": []}
vazio["reputacao"] = {"nota": None, "avaliacoes": None, "data_consulta": None, "fonte": None}
vazio.update(concorrentes=[], empresas_recentes=[], direcao_sugerida=None, posicionamento=None, honorario_mensal=2500,
             segmentos=[{"nome": "Segmento Teste", "total": None, "necessidade": "Necessidade de teste."}])
rel = render.gerar(vazio, SAIDA / "teste_campos_faltando.pdf", previa=True)
caso("fictício com campos faltando e nome longo: PDF ok", rel["ok"], rel)

print(f"\n{total - len(falhas)}/{total} ok")
if falhas:
    print("FALHAS:\n- " + "\n- ".join(falhas))
    sys.exit(1)
