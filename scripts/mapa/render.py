"""Gera o PDF do Mapa de Oportunidades a partir do JSON do estudo.

Uso:
    py -I render.py dados.json saida.pdf [--previa]

Paginas 1, 3, 4, 5 e 6 saem de HTML/CSS com texto real (Chromium/Playwright).
Paginas 2, 7 e 8 vem sem mudanca de assets/paginas_fixas.pdf (copia do modelo
padrao, sem dado de cliente; o link do WhatsApp da pagina 8 e preservado).
Contas (simulacao de receita) sao feitas aqui, nunca pelo modelo de linguagem.
"""
import argparse
import html
import json
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

import jsonschema
import pymupdf
from playwright.sync_api import sync_playwright

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))  # com py -I a pasta do script nao entra no path sozinha
from schema import SCHEMA  # noqa: E402
ASSETS = AQUI / "assets"
FONTES = ASSETS / "fontes"
MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
QUANTIDADES = (3, 5, 10)


# ---------------------------------------------------------------- formatos
def e(txt) -> str:
    return html.escape(str(txt), quote=True)


def inteiro(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def nota(n: float) -> str:
    return f"{n:.1f}".replace(".", ",")


def reais_curto(v: float) -> str:
    """3000 -> R$ 3 mil; 4500 -> R$ 4,5 mil; 1200000 -> R$ 1,2 mi."""
    if v >= 1_000_000:
        n, suf = v / 1_000_000, "mi"
    elif v >= 1000:
        n, suf = v / 1000, "mil"
    else:
        return f"R$ {inteiro(round(v))}"
    txt = f"{n:.1f}".rstrip("0").rstrip(".").replace(".", ",")
    return f"R$ {txt} {suf}"


def reais(v: float) -> str:
    return "R$ " + inteiro(round(v)) if float(v).is_integer() else "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def data_br(iso: str) -> str:
    a, m, d = iso.split("-")
    return f"{d}/{m}/{a}"


def mes_ano(iso: str) -> str:
    a, m = iso.split("-")[:2]
    return f"{MESES[int(m) - 1]}/{a}"


def dominio(url: str) -> str:
    host = urlparse(url if "://" in url else "https://" + url).netloc or url
    return host.removeprefix("www.")


def link(texto: str, url) -> str:
    return f'<a href="{e(url)}">{e(texto)}</a>' if url else e(texto)


# ---------------------------------------------------------------- contas
def simulacao(honorario: float):
    return [{"contratos": q, "mes": q * honorario, "ano": q * honorario * 12} for q in QUANTIDADES]


# ---------------------------------------------------------------- paginas
def marca(cls: str) -> str:
    """Logo NG + 'grupo' + GRUPO NG BRASIL. Tamanho todo em em: muda so o font-size."""
    return (f'<div class="marca {cls}"><img class="m-ng" src="{(ASSETS / "logo_ng.png").as_uri()}" alt="">'
            f'<img class="m-grupo" src="{(ASSETS / "logo_grupo.png").as_uri()}" alt="grupo">'
            f'<span class="m-barra"></span><span class="m-nome">GRUPO NG BRASIL</span></div>')


def cabecalho(secao: str) -> str:
    return marca("m-pagina") + f'<div class="secao">{e(secao)}</div>'


def rodape(nota_txt: str, fontes: list) -> str:
    links = "".join(f"<span>{link(rot, url)}</span>" for rot, url in fontes if url)
    return f'<div class="rodape"><div class="nota">{e(nota_txt)}</div><div class="fontes">{links}</div></div>'


def pagina_capa(d) -> str:
    p = d["prospect"]
    return f"""
<section class="pg capa">
  <img class="foto" src="{(ASSETS / 'foto_capa.jpg').as_uri()}" alt="">
  <div class="foto-fade"></div>
  {marca("m-capa")}
  <h1>Mapa de<br>Oportunidades<br>Comerciais {d['ano']}</h1>
  <div class="traco" style="left:60px;top:438px"></div>
  <p class="sub">Estudo estratégico para escritórios contábeis</p>
  <div class="pilula fit-linha">Preparado para: <b>{e(p['empresa'])}</b></div>
</section>"""


def pagina_diagnostico(d) -> str:
    p, m, r, dg = d["prospect"], d["mercado"], d["reputacao"], d["diagnostico"]
    linhas = [("Empresa", e(p["empresa"]))]
    if p["logradouro"]:
        linhas.append(("Endereço", link(p["logradouro"], p["maps_url"])))
    cidade = f"{p['cidade']}/{p['uf']}"
    if p["bairro"]:
        cidade = f"{p['bairro']}, {cidade}"
    if p["cep"]:
        cidade += f" · CEP {p['cep']}"
    linhas.append(("Cidade/UF", e(cidade)))
    if p["site"]:
        linhas.append(("Site", link(dominio(p["site"]), p["site"])))
    if p["decisor"]:
        linhas.append(("Responsável", e(p["decisor"])))
    info = "".join(f'<div class="linha"><div class="rotulo">{e(k)}</div><div class="valor fit-linha">{v}</div></div>'
                   for k, v in linhas)

    achados = [("Presença digital", dg["presenca_digital"]), ("Concorrência local", dg["concorrencia"]),
               ("Potenciais clientes", dg["potenciais_clientes"]), ("Potencial de expansão", dg["expansao"])]
    cards = "".join(f'<div class="achado"><h3>{e(t)}</h3><p class="fit">{e(x)}</p></div>' for t, x in achados)

    def metrica(rotulo, valor):
        v = f'<div class="num">{valor}</div>' if valor else '<div class="num nd">Indisponível</div>'
        return f'<div class="metrica"><div class="rot">{e(rotulo)}</div>{v}</div>'

    rep = None
    if r["nota"] is not None and r["avaliacoes"] is not None:
        rep = f"{nota(r['nota'])} / 5 · {inteiro(r['avaliacoes'])} avaliações"
    elif r["nota"] is not None:
        rep = f"{nota(r['nota'])} / 5"
    faixa = (metrica("Estabelecimentos ativos", inteiro(m["estabelecimentos_ativos"]) if m["estabelecimentos_ativos"] is not None else None)
             + metrica("Estabelecimentos fora do MEI", inteiro(m["fora_mei"]) if m["fora_mei"] is not None else None)
             + metrica("Reputação pública", e(rep) if rep else None))

    origem = []
    if m["data_base"]:
        origem.append(f"base cadastral ({mes_ano(m['data_base'])})")
    if r["data_consulta"] and r["nota"] is not None:
        origem.append(f"perfil no Google Maps ({data_br(r['data_consulta'])})")
    nota_rodape = ("Dados públicos: " + " e ".join(origem) + ".") if origem else ""

    return f"""
<section class="pg diag">
  {marca("m-diag")}
  <div class="secao-esq">02&nbsp;&nbsp;|&nbsp;&nbsp;DIAGNÓSTICO PERSONALIZADO</div>
  <h1 class="titulo-diag fit-bloco">O que analisamos para a<br>{e(p['empresa'])}</h1>
  <div class="traco" style="left:52px;top:260px"></div>
  <div class="info">{info}</div>
  <div class="achados">{cards}</div>
  <div class="faixa">{faixa}</div>
  <div class="nota-diag">{e(nota_rodape)}</div>
</section>"""


def pagina_mercado(d) -> str:
    p, m, r = d["prospect"], d["mercado"], d["reputacao"]
    total = inteiro(m["estabelecimentos_ativos"]) if m["estabelecimentos_ativos"] is not None else "Indisponível"
    bairros = ""
    if m["bairros"]:
        rows = "".join(f'<div class="b"><span>{e(b["nome"])}</span><b>{inteiro(b["total"])}</b></div>' for b in m["bairros"])
        bairros = f'<h4>Concentração por bairro</h4><div class="bairros">{rows}</div>'

    def nota_txt(n, a):
        if n is None:
            return "Não verificada"
        return f"{nota(n)} / {inteiro(a)}" if a is not None else nota(n)

    linhas = [f'<div class="lin eu"><b class="fit-linha">{e(p["empresa_curta"])}</b><span>{nota_txt(r["nota"], r["avaliacoes"])}</span>'
              f'<small>{e(d["posicionamento"] or "")}</small></div>']
    for c in d["concorrentes"]:
        linhas.append(f'<div class="lin"><b class="fit-linha">{e(c["nome_curto"])}</b><span>{nota_txt(c["nota"], c["avaliacoes"])}</span>'
                      f'<small>{e(c["posicionamento"])}</small></div>')
    direcao = f'<p class="direcao fit">Direção sugerida: {e(d["direcao_sugerida"])}</p>' if d["direcao_sugerida"] else ""
    fontes = [("Base CNPJ", m["fonte"]), ("Google Maps", r["fonte"])] + [(c["nome_curto"], c["fonte"]) for c in d["concorrentes"]]
    return f"""
<section class="pg">
  {cabecalho('03  |  MERCADO E CONCORRÊNCIA')}
  <h1 class="titulo">Existe mercado para crescer.</h1>
  <div class="traco" style="left:53px;top:180px"></div>
  <p class="subtitulo">A estratégia começa pelos segmentos e regiões mais aderentes à capacidade do escritório.</p>
  <div class="mercado">
    <h4 class="fit-linha">Mercado local · {e(p['cidade'])}/{e(p['uf'])}</h4>
    <div class="grande">{total}</div>
    <div class="cinza">estabelecimentos ativos</div>
    {bairros}
  </div>
  <div class="concorrencia">
    <h2>Inteligência competitiva</h2>
    <div class="cab"><span>Escritório</span><span>Nota / avaliações</span><span>Posicionamento público</span></div>
    {''.join(linhas)}
    {direcao}
  </div>
  {rodape('Universo cadastral não equivale a demanda comprovada.', fontes)}
</section>"""


def pagina_aquisicao(d) -> str:
    segs = "".join(
        f'<div class="seg">{f"<div class=grande2>{inteiro(s["total"])}</div>" if s["total"] is not None else ""}'
        f'<h3>{e(s["nome"])}</h3><p class="fit">{e(s["necessidade"])}</p></div>' for s in d["segmentos"])
    radar = ""
    if d["empresas_recentes"]:
        itens = "".join(
            f'<div class="emp"><b class="fit-linha">{e(x["nome"])}</b><small>{data_br(x["data"])}{(" · " + e(x["porte"])) if x["porte"] else ""}</small></div>'
            for x in d["empresas_recentes"])
        radar = f"""<h2 class="radar">Radar de empresas recém-abertas</h2>
  <p class="radar-sub">Amostra cadastral para investigação comercial, não contatos interessados.</p>
  <div class="empresas">{itens}</div>"""
    n = len(d["segmentos"])
    sub = {3: "Três segmentos", 2: "Dois segmentos", 1: "Um segmento"}.get(n, "Segmentos")
    fontes = [("Base CNPJ", d["fonte_segmentos"] or d["mercado"]["fonte"]), ("Empresas abertas", d["fonte_empresas_recentes"])]
    return f"""
<section class="pg">
  {cabecalho('04  |  AQUISIÇÃO DE CLIENTES')}
  <h1 class="titulo">Onde buscar novos contratos?</h1>
  <div class="traco" style="left:53px;top:180px"></div>
  <p class="subtitulo">{sub} para testar primeiro, com base no mercado local e na aderência dos serviços.</p>
  <div class="segs">{segs}</div>
  {radar}
  {rodape('Validar CNAE, porte, necessidade e situação cadastral.', fontes)}
</section>"""


def pagina_receita(d) -> str:
    h = d["honorario_mensal"]
    cards = ""
    for i, s in enumerate(simulacao(h)):
        cls = "cen destaque" if i == 1 else "cen"
        cards += (f'<div class="{cls}"><div class="rot">{s["contratos"]} NOVOS CONTRATOS</div>'
                  f'<div class="mes">{reais_curto(s["mes"])}</div><div class="leg">receita adicional / mês</div>'
                  f'<div class="ano">{reais_curto(s["ano"])} / ano</div></div>')
    carteira = d["carteira_atual"] or "Avaliar serviços complementares já prestados pelo escritório, conforme as necessidades e o perfil de seus clientes."
    return f"""
<section class="pg">
  {cabecalho('05  |  POTENCIAL DE RECEITA')}
  <h1 class="titulo">O valor de conquistar bons contratos.</h1>
  <div class="traco" style="left:53px;top:180px"></div>
  <p class="subtitulo">Simulação de receita recorrente com honorário hipotético de {reais(h)} mensais por empresa.</p>
  <div class="cens">{cards}</div>
  <div class="carteira"><h3>Além de novos contratos: expansão da carteira atual</h3><p class="fit">{e(carteira)}</p></div>
  {rodape('Cenários ilustrativos: receita bruta anualizada, 12 meses ativos, sem custos ou cancelamentos.', [])}
</section>"""


# ---------------------------------------------------------------- estilo
def css() -> str:
    f = lambda n: (FONTES / n).as_uri()
    return f"""
@font-face{{font-family:Lato;src:url({f('Lato-Regular.ttf')});font-weight:400}}
@font-face{{font-family:Lato;src:url({f('Lato-Bold.ttf')});font-weight:700}}
@font-face{{font-family:Lato;src:url({f('Lato-Black.ttf')});font-weight:900}}
@font-face{{font-family:Montserrat;src:url({f('Montserrat.ttf')});font-weight:100 900}}
@page{{size:1280px 720px;margin:0}}
*{{box-sizing:border-box}}
html,body{{margin:0;padding:0}}
body{{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
:root{{--fundo:#f8f0eb;--card:#f0e8df;--rosa:#fbdfd8;--navy:#192856;--cinza:#58627a;--coral:#f4776b;--pilula:#faa799}}
.pg{{width:1280px;height:720px;position:relative;overflow:hidden;background:var(--fundo);font-family:Lato,sans-serif;color:var(--navy);break-after:page}}
.pg:last-child{{break-after:auto}}
a{{color:inherit;text-decoration:none}}
.marca{{position:absolute;display:flex;align-items:center;font-size:64px;line-height:1}}
.m-ng{{height:1em;width:auto}}
.m-grupo{{height:.385em;width:auto;margin-left:.22em;margin-top:.06em}}
.m-barra{{width:2px;height:.47em;background:var(--coral);margin:0 .34em 0 .31em}}
.m-nome{{font-family:Montserrat;font-weight:700;font-size:.245em;letter-spacing:.07em;color:#1c2a5c}}
.m-pagina{{left:64px;top:28px}}
.m-diag{{left:50px;top:22px;font-size:62px}}
.m-capa{{left:60px;top:45px;font-size:92px}}
.secao{{position:absolute;left:843px;top:36px;font-weight:700;font-size:19px;letter-spacing:.2px;white-space:pre}}
.traco{{position:absolute;width:70px;height:4px;background:var(--coral);border-radius:2px}}
.titulo{{position:absolute;left:53px;top:112px;margin:0;font-weight:900;font-size:44px;letter-spacing:-.2px}}
.subtitulo{{position:absolute;left:53px;top:198px;margin:0;font-size:23px;color:var(--cinza)}}
.rodape{{position:absolute;left:53px;right:54px;top:660px;border-top:1.5px solid #e3d9d3;padding-top:14px;display:flex;font-size:14.5px;color:var(--cinza)}}
.rodape .nota{{width:597px}}
.rodape .fontes{{display:flex;gap:22px;font-weight:700;font-size:13.7px;color:var(--navy)}}
/* capa */
.capa{{background:#faf3ed}}
.capa .foto{{position:absolute;right:0;top:0;height:720px;width:551px;object-fit:cover}}
.capa .foto-fade{{position:absolute;right:431px;top:0;width:120px;height:720px;background:linear-gradient(90deg,#faf3ed,rgba(250,243,237,0))}}
.capa h1{{position:absolute;left:58px;top:188px;margin:0;font-family:Montserrat;font-weight:700;font-size:68px;line-height:1.07;letter-spacing:-.6px;color:#1c2a5c}}
.capa .traco{{width:80px;height:3px}}
.capa .sub{{position:absolute;left:60px;top:462px;margin:0;font-family:Montserrat;font-weight:500;font-size:28.5px;color:#1c2a5c}}
.capa .pilula{{position:absolute;left:50px;top:541px;max-width:650px;height:56px;padding:0 26px;border-radius:8px;background:var(--pilula);font-family:Montserrat;font-weight:500;font-size:24px;line-height:56px;white-space:nowrap;overflow:hidden;color:#1c2a5c}}
.capa .pilula b{{font-weight:700}}
/* diagnostico */
.secao-esq{{position:absolute;left:50px;top:110px;font-weight:700;font-size:23px}}
.titulo-diag{{position:absolute;left:50px;top:146px;width:760px;height:104px;margin:0;font-family:Montserrat;font-weight:800;font-size:46px;line-height:1.08;letter-spacing:-.8px;overflow:hidden}}
.info{{position:absolute;left:30px;top:285px;width:472px;height:280px;background:#f2e8e2;border-radius:14px;padding:12px 20px 0 21px;display:flex;flex-direction:column}}
.info .linha{{padding:4px 0 5px;border-bottom:1.5px solid #e2d8d1;flex:1;display:flex;flex-direction:column;justify-content:center}}
.info .linha:last-child{{border-bottom:0}}
.info .rotulo{{font-weight:700;font-size:12.3px;color:var(--cinza);text-transform:uppercase;letter-spacing:.2px}}
.info .valor{{font-weight:700;font-size:20px;line-height:1.2;white-space:nowrap;overflow:hidden}}
.achados{{position:absolute;left:525px;top:285px;width:726px;height:278px;display:grid;grid-template-columns:352px 360px;grid-template-rows:133px 133px;gap:12px 14px}}
.achado{{background:#f2e8e2;border-radius:14px;padding:16px 18px 10px 19px;overflow:hidden}}
.achado h3{{margin:0 0 8px;font-weight:700;font-size:24.5px}}
.achado p{{margin:0;font-size:19px;line-height:1.3;color:var(--cinza);height:52px;overflow:hidden}}
.faixa{{position:absolute;left:30px;top:590px;width:1220px;height:95px;background:#f9d8d1;border-radius:14px;display:grid;grid-template-columns:1fr 1fr 1fr;padding:14px 0}}
.metrica{{padding:0 24px;border-left:2px solid #f3a597}}
.metrica:first-child{{border-left:0}}
.metrica .rot{{font-size:17.6px}}
.metrica .num{{font-weight:900;font-size:30px;margin-top:6px;white-space:nowrap}}
.metrica .num.nd{{font-weight:700;font-size:22px;color:var(--cinza);margin-top:10px}}
.nota-diag{{position:absolute;left:53px;top:694px;font-size:13px;color:var(--cinza)}}
/* mercado */
.mercado{{position:absolute;left:53px;top:258px;width:410px;height:375px;background:var(--card);border-radius:14px;padding:16px 24px}}
.mercado h4{{margin:0;font-weight:700;font-size:23px;white-space:nowrap;overflow:hidden}}
.grande{{font-weight:900;font-size:59px;line-height:1.1;margin-top:2px}}
.cinza{{font-size:21.5px;color:var(--cinza);margin-top:2px}}
.mercado h4+.grande+.cinza+h4{{margin-top:22px;font-size:20.7px}}
.bairros{{margin-top:6px}}
.bairros .b{{display:flex;justify-content:space-between;padding:7px 40px 7px 0;border-bottom:1.5px solid #ddd3cb;font-size:17.6px}}
.concorrencia{{position:absolute;left:497px;top:258px;width:728px}}
.concorrencia h2{{margin:0;font-weight:700;font-size:26px}}
.concorrencia .cab{{display:grid;grid-template-columns:268px 207px 1fr;margin:10px 0 12px;padding-left:12px;font-weight:700;font-size:16.8px;color:var(--cinza)}}
.lin{{display:grid;grid-template-columns:268px 207px 1fr;align-items:center;height:50px;margin-bottom:7px;padding-left:12px;background:#f2e8e2;border-radius:6px}}
.lin.eu{{background:var(--rosa)}}
.lin b{{font-size:18.5px;white-space:nowrap;overflow:hidden;padding-right:8px}}
.lin span{{font-size:17.6px}}
.lin small{{font-size:15.3px;align-self:start;padding-top:8px;line-height:1.2}}
.direcao{{margin:16px 0 0;font-weight:700;font-size:19.9px;line-height:1.35;height:56px;overflow:hidden}}
/* aquisicao */
.segs{{position:absolute;left:53px;top:258px;display:flex;gap:20px}}
.seg{{width:375px;height:166px;background:var(--card);border-radius:14px;padding:10px 20px}}
.grande2{{font-weight:900;font-size:44px;line-height:1.15}}
.seg h3{{margin:0;font-weight:700;font-size:21.5px}}
.seg p{{margin:4px 0 0;font-size:18.5px;line-height:1.35;color:var(--cinza);height:50px;overflow:hidden}}
.radar{{position:absolute;left:53px;top:446px;margin:0;font-weight:700;font-size:26.5px}}
.radar-sub{{position:absolute;left:53px;top:484px;margin:0;font-size:18.5px;color:var(--cinza)}}
.empresas{{position:absolute;left:53px;top:525px;width:1167px;display:grid;grid-template-columns:573px 573px;gap:8px 21px}}
.emp{{background:var(--rosa);border-radius:6px;height:52px;padding:5px 13px;display:flex;flex-direction:column;justify-content:center}}
.emp b{{font-size:19.5px;white-space:nowrap;overflow:hidden;line-height:1.15}}
.emp small{{font-size:14.5px;color:var(--cinza)}}
/* receita */
.cens{{position:absolute;left:53px;top:260px;display:flex;gap:20px}}
.cen{{width:375px;height:267px;background:var(--card);border-radius:14px;padding:16px 20px}}
.cen .rot{{font-weight:700;font-size:18.5px;color:var(--cinza)}}
.cen .mes{{font-weight:900;font-size:52px;margin-top:14px;line-height:1.1}}
.cen .leg{{font-size:19.5px;margin-top:2px;padding-bottom:20px;border-bottom:1.5px solid #c9c1be}}
.cen .ano{{font-weight:700;font-size:28px;margin-top:18px}}
.cen.destaque{{background:#182856;color:#fff}}
.cen.destaque .rot{{color:#f6a491}}
.cen.destaque .leg{{border-bottom-color:#5d6a8d}}
.carteira{{position:absolute;left:53px;top:553px;width:1173px;height:82px;background:var(--rosa);border-radius:10px;padding:12px 20px}}
.carteira h3{{margin:0;font-weight:700;font-size:22px}}
.carteira p{{margin:4px 0 0;font-size:17.5px;height:24px;overflow:hidden}}
"""


# Encolhe a fonte do que nao coube e devolve o que continuou estourando.
AJUSTE_JS = """
() => {
  const estoura = el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  for (const el of document.querySelectorAll('.fit, .fit-linha, .fit-bloco')) {
    let tam = parseFloat(getComputedStyle(el).fontSize), min = tam * 0.62;
    while (estoura(el) && tam > min) { tam -= 0.5; el.style.fontSize = tam + 'px'; }
  }
  const ruins = [];
  for (const el of document.querySelectorAll('.fit, .fit-linha, .fit-bloco, .pilula, .achado, .info, .lin, .emp, .seg, .cen, .carteira, .mercado')) {
    if (estoura(el)) ruins.push((el.className + ': ' + el.textContent.trim()).slice(0, 90));
  }
  return ruins;
}
"""


def montar_html(d) -> str:
    paginas = [pagina_capa(d), pagina_diagnostico(d), pagina_mercado(d), pagina_aquisicao(d), pagina_receita(d)]
    return f'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>{css()}</style></head><body>{"".join(paginas)}</body></html>'


def validar(d):
    jsonschema.validate(d, SCHEMA)
    p = d["prospect"]
    problemas = []
    for campo in ("empresa", "cidade"):
        if "[" in p[campo] or "]" in p[campo]:
            problemas.append(f"placeholder em prospect.{campo}")
    if problemas:
        raise ValueError("; ".join(problemas))


def gerar(dados: dict, saida: Path, previa: bool = False) -> dict:
    validar(dados)
    saida.parent.mkdir(parents=True, exist_ok=True)
    html_path = saida.with_suffix(".html")
    html_path.write_text(montar_html(dados), encoding="utf-8")
    dinamico = saida.with_name(saida.stem + "_dinamico.pdf")
    with sync_playwright() as pw:
        nav = pw.chromium.launch()
        pg = nav.new_page(viewport={"width": 1280, "height": 720})
        pg.goto(html_path.as_uri(), wait_until="load")
        pg.evaluate("document.fonts.ready")
        estouros = pg.evaluate(AJUSTE_JS)
        pg.pdf(path=str(dinamico), width="1280px", height="720px", print_background=True, prefer_css_page_size=True)
        nav.close()

    din = pymupdf.open(dinamico)
    fix = pymupdf.open(ASSETS / "paginas_fixas.pdf")
    if din.page_count != 5:
        raise RuntimeError(f"HTML gerou {din.page_count} paginas, esperava 5 (algo estourou a pagina)")
    final = pymupdf.open()
    for origem, i in ((din, 0), (fix, 0), (din, 1), (din, 2), (din, 3), (din, 4), (fix, 1), (fix, 2)):
        final.insert_pdf(origem, from_page=i, to_page=i)
    final.set_metadata({"title": f"Mapa de Oportunidades Comerciais {dados['ano']} - {dados['prospect']['empresa']}",
                        "author": "Grupo NG Brasil", "subject": "Estudo estrategico para escritorios contabeis"})
    final.save(saida, garbage=4, deflate=True)
    din.close()
    dinamico.unlink(missing_ok=True)

    # conferencia
    doc = pymupdf.open(saida)
    tamanhos = {(round(p.rect.width), round(p.rect.height)) for p in doc}
    texto = "\n".join(p.get_text() for p in doc)
    links = [l.get("uri") for p in doc for l in p.get_links() if l.get("uri")]
    relatorio = {
        "pdf": str(saida),
        "paginas": doc.page_count,
        "tamanho_pt": sorted(tamanhos),
        "mb": round(saida.stat().st_size / 1024 / 1024, 2),
        "estouros": estouros,
        "placeholders": [t for t in ("[Nome", "[ENDERE", "[Empresa", "[Decisor") if t in texto],
        "links": links,
        "wa_me_ok": "https://wa.me/5537999577862" in links,
    }
    if previa:
        pasta = saida.with_name(saida.stem + "_previa")
        pasta.mkdir(exist_ok=True)
        for i, p in enumerate(doc):
            p.get_pixmap(dpi=72).save(pasta / f"p{i + 1}.png")
        relatorio["previa"] = str(pasta)
    doc.close()
    relatorio["ok"] = (relatorio["paginas"] == 8 and relatorio["tamanho_pt"] == [(960, 540)]
                       and not relatorio["estouros"] and not relatorio["placeholders"] and relatorio["wa_me_ok"])
    return relatorio


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("dados")
    ap.add_argument("saida")
    ap.add_argument("--previa", action="store_true", help="salva PNG de cada pagina")
    a = ap.parse_args()
    dados = json.loads(Path(a.dados).read_text(encoding="utf-8"))
    rel = gerar(dados, Path(a.saida).resolve(), a.previa)
    print(json.dumps(rel, ensure_ascii=False, indent=1))
    return 0 if rel["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
