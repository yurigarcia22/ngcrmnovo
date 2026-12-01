"""Gerador da fila do CRM: roda no PC do Yuri e processa os Mapas pedidos pelo botao "Gerar Mapa".

- Pega o proximo pedido na funcao "mapa" do CRM (fila_pegar) a cada 15 s.
- Roda o mesmo fluxo do bot (mapa.executar_gerar) pela assinatura do Claude e manda o
  progresso pra pagina /mapas/<pedido> (fila_progresso).
- No fim sobe o PDF pro Storage; se a auditoria aprovou, o lead ja passa a usar o Mapa no e-mail.
- So o Yuri pede (tabela mapa_permitidos no CRM): assinatura e uso individual.

Sobe sozinho no login pelo Startup\\Mapa_Gerador.vbs (sem janela, sem ANTHROPIC_API_KEY).
Log em E:\\Projetos\\Grupo NG\\MAPAS\\_fila.log.
"""
import platform
import socket
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import crm  # noqa: E402
import mapa  # noqa: E402

LOG = mapa.SAIDA / "_fila.log"
MAQUINA = platform.node()[:60]
ETAPAS = {"pesquisa": "na pesquisa", "analise": "na análise", "renderizacao": "na montagem do PDF"}


def log(msg: str):
    linha = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(linha + "\n")
    except OSError:
        pass
    print(linha, flush=True)


mapa.log = log  # as etapas do mapa.py tambem escrevem no log da fila


def resumo(out: dict) -> dict:
    """O que a pagina do CRM mostra (cabe no limite de 60 KB da funcao)."""
    chaves = ("empresa", "cidade", "uf", "status", "pontuacao", "criterios", "sugestoes", "teste_troca_de_nome",
              "criticos", "concorrentes", "segmentos", "mapa_crm", "no_lead", "revisoes", "totais", "buscas", "paginas")
    r = {k: out.get(k) for k in chaves}
    r["lacunas"] = (out.get("lacunas") or [])[:10]
    r["avisos"] = (out.get("avisos") or [])[:8]
    return r


def processar(ped: dict):
    pid = ped["id"]
    ultimo = {"t": 0.0, "pct": -1, "etapa": ""}

    def prog(pct, etapa):
        agora = time.time()
        if (pct, etapa) == (ultimo["pct"], ultimo["etapa"]) or (pct == ultimo["pct"] and agora - ultimo["t"] < 5):
            return
        ultimo.update(t=agora, pct=pct, etapa=etapa)
        try:
            crm.chamar("fila_progresso", pedido_id=pid, progresso=pct, etapa=etapa, maquina=MAQUINA)
        except Exception as e:  # noqa: BLE001
            log(f"pedido {pid}: não consegui mandar o progresso ({e})")

    log(f"pedido {pid}: lead {ped['cold_lead_id']}")
    try:
        out = mapa.executar_gerar(ped["cold_lead_id"], enviar=False, subir_crm=True, prog=prog)
    except Exception as e:  # noqa: BLE001
        log(traceback.format_exc())
        out = {"erro": f"{type(e).__name__}: {e}", "tipo": "pesquisa"}

    if "erro" in out:
        final = {"status": "erro", "etapa": f"Travou {ETAPAS.get(out.get('tipo'), '')}", "erro": out["erro"],
                 "resultado": {"tipo": out.get("tipo")}}
    elif out.get("bloqueado") and not out.get("pdf"):
        final = {"status": "bloqueado", "etapa": "Falha crítica: o PDF não foi gerado", "resultado": resumo(out)}
    else:
        etapa = "Pronto: já está no lead" if out.get("no_lead") else "Pronto: revise antes de usar"
        final = {"status": "pronto", "etapa": etapa, "resultado": resumo(out)}
    try:
        crm.chamar("fila_progresso", pedido_id=pid, progresso=100, maquina=MAQUINA, **final)
    except Exception as e:  # noqa: BLE001
        log(f"pedido {pid}: não consegui gravar o resultado ({e})")
    log(f"pedido {pid}: {final['status']} ({out.get('pontuacao')}/100)")
    try:  # aviso no Telegram do bot Mapa, se ele existir
        if final["status"] == "pronto":
            mapa.hermes_send(f"📄 Mapa da {out.get('empresa')} pronto no CRM: {out.get('pontuacao')}/100. "
                             "Abra o lead ou a página de Mapas pra revisar e mandar.")
        elif final["status"] == "bloqueado":
            mapa.hermes_send(f"⛔ Mapa da {out.get('empresa')} bloqueado por falha crítica. Detalhes na página de Mapas do CRM.")
    except Exception:  # noqa: BLE001
        pass


def main():
    trava = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        trava.bind(("127.0.0.1", 47811))  # um gerador so por PC
    except OSError:
        print("o gerador já está rodando")
        return
    log(f"gerador ligado em {MAQUINA}")
    while True:
        try:
            ped = crm.chamar("fila_pegar", maquina=MAQUINA).get("pedido")
        except Exception as e:  # noqa: BLE001
            log(f"sem conexão com o CRM: {e}")
            time.sleep(60)
            continue
        if ped:
            processar(ped)
        else:
            time.sleep(15)


if __name__ == "__main__":
    main()
