"""Chamada ao Claude Code da assinatura (claude -p), comum aos tres agentes do Mapa.

- Sempre pela assinatura: tira ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN do ambiente.
- Instrucoes por arquivo (--system-prompt-file): o prompt V2 + exemplo passa do limite
  de linha de comando do Windows se for por argumento.
- stream-json: conta buscas (WebSearch) e paginas abertas (WebFetch) e guarda as URLs.
- Pasta de trabalho neutra (sem CLAUDE.md nem memoria de projeto).
"""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

TRABALHO = Path(os.environ.get("MAPA_SAIDA", r"E:\Projetos\Grupo NG\MAPAS")) / "_trabalho"


class ErroEtapa(RuntimeError):
    """Erro com a etapa onde aconteceu: pesquisa, analise ou renderizacao."""

    def __init__(self, tipo: str, msg: str):
        super().__init__(msg)
        self.tipo = tipo


def _achar_claude() -> str:
    """O claude.cmd do npm passa pelo cmd.exe (corta a linha em 8 mil caracteres): usa o claude.exe direto."""
    sufixo = Path("node_modules") / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe"
    achado = shutil.which("claude")
    if achado and achado.lower().endswith((".cmd", ".bat")) and (Path(achado).parent / sufixo).exists():
        return str(Path(achado).parent / sufixo)
    padrao = Path.home() / "AppData" / "Roaming" / "npm" / sufixo  # o Hermes pode rodar sem o npm no PATH
    if padrao.exists():
        return str(padrao)
    return achado or "claude"


CLAUDE = _achar_claude()


def rodar(instrucoes: str, entrada: str, schema: dict, *, ferramentas: str = "", modelo: str = "opus",
          esforco: str = "", tempo_max: int = 1800, etapa: str = "pesquisa", ao_evento=None) -> tuple:
    """Devolve (dados, meta). Falha vira ErroEtapa(etapa, ...).
    ao_evento(nome, alvo) e chamado ao vivo a cada busca/pagina (pra barra de progresso)."""
    TRABALHO.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8", dir=TRABALHO) as f:
        f.write(instrucoes)
        arq_instr = f.name
    cmd = [CLAUDE, "-p", "--model", modelo, "--output-format", "stream-json", "--verbose",
           "--tools", ferramentas, "--strict-mcp-config", "--no-session-persistence",
           "--system-prompt-file", arq_instr, "--json-schema", json.dumps(schema, ensure_ascii=False)]
    if ferramentas:
        cmd += ["--allowedTools", ferramentas]
    if esforco:
        cmd += ["--effort", esforco]
    ambiente = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}
    inicio = time.time()
    buscas, paginas, resultado, cauda = [], [], None, []
    with tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace", dir=TRABALHO) as err:
        try:
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, text=True,
                                    encoding="utf-8", errors="replace", cwd=TRABALHO, env=ambiente)
        except OSError as e:
            Path(arq_instr).unlink(missing_ok=True)
            raise ErroEtapa(etapa, f"não consegui abrir o Claude Code: {e}") from None
        estourou = threading.Event()

        def vigia():
            if proc.poll() is None:
                estourou.set()
                proc.kill()
        relogio = threading.Timer(tempo_max, vigia)
        relogio.start()
        try:
            proc.stdin.write(entrada)
            proc.stdin.close()
            for linha in proc.stdout:  # le ao vivo, evento por evento
                linha = linha.strip()
                if not linha.startswith("{"):
                    if linha:
                        cauda = (cauda + [linha])[-5:]
                    continue
                try:
                    ev = json.loads(linha)
                except json.JSONDecodeError:
                    continue
                if ev.get("type") == "assistant":
                    for bloco in (ev.get("message") or {}).get("content") or []:
                        if bloco.get("type") != "tool_use":
                            continue
                        ent = bloco.get("input") or {}
                        if bloco.get("name") == "WebSearch":
                            buscas.append(str(ent.get("query", ""))[:200])
                            alvo = buscas[-1]
                        elif bloco.get("name") == "WebFetch":
                            paginas.append(str(ent.get("url", ""))[:400])
                            alvo = paginas[-1]
                        else:
                            continue
                        if ao_evento:
                            try:
                                ao_evento(bloco.get("name"), alvo)
                            except Exception:  # noqa: BLE001  (barra de progresso nunca derruba a pesquisa)
                                pass
                elif ev.get("type") == "result":
                    resultado = ev
            proc.wait()
        finally:
            relogio.cancel()
            Path(arq_instr).unlink(missing_ok=True)
        if estourou.is_set():
            raise ErroEtapa(etapa, f"o Claude passou de {tempo_max // 60} min sem terminar")
        err.seek(0)
        stderr = err.read()[-400:]
    if resultado is None:
        raise ErroEtapa(etapa, f"o Claude saiu sem resultado (codigo {proc.returncode}): {stderr or ' '.join(cauda)}")
    if resultado.get("is_error"):
        raise ErroEtapa(etapa, f"o Claude devolveu erro: {str(resultado.get('result'))[:400]}")
    dados = resultado.get("structured_output")
    if dados is None:
        bruto = str(resultado.get("result") or "").strip().removeprefix("```json").removesuffix("```")
        try:
            dados = json.loads(bruto)
        except json.JSONDecodeError:
            raise ErroEtapa(etapa, "o Claude nao devolveu JSON valido") from None

    uso = resultado.get("modelUsage") or {}
    meta = {
        "segundos": round(time.time() - inicio),
        "modelo": modelo,
        "tokens_entrada": sum(int(v.get(k) or 0) for v in uso.values()
                              for k in ("inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens")),
        "tokens_saida": sum(int(v.get("outputTokens") or 0) for v in uso.values()),
        "custo_lista_usd": round(float(resultado.get("total_cost_usd") or 0), 4),
        "turnos": resultado.get("num_turns"),
        "buscas": len(buscas),
        "paginas": len(paginas),
        "consultas": buscas,
        "urls_abertas": paginas,
    }
    return dados, meta
