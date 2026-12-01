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
          esforco: str = "", tempo_max: int = 1800, etapa: str = "pesquisa") -> tuple:
    """Devolve (dados, meta). Falha vira ErroEtapa(etapa, ...)."""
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
    try:
        r = subprocess.run(cmd, input=entrada, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=tempo_max, cwd=TRABALHO, env=ambiente)
    except subprocess.TimeoutExpired:
        raise ErroEtapa(etapa, f"o Claude passou de {tempo_max // 60} min sem terminar") from None
    finally:
        Path(arq_instr).unlink(missing_ok=True)

    buscas, paginas, resultado = [], [], None
    for linha in r.stdout.splitlines():
        linha = linha.strip()
        if not linha.startswith("{"):
            continue
        try:
            ev = json.loads(linha)
        except json.JSONDecodeError:
            continue
        if ev.get("type") == "assistant":
            for bloco in (ev.get("message") or {}).get("content") or []:
                if bloco.get("type") == "tool_use":
                    entrada_ferr = bloco.get("input") or {}
                    if bloco.get("name") == "WebSearch":
                        buscas.append(str(entrada_ferr.get("query", ""))[:200])
                    elif bloco.get("name") == "WebFetch":
                        paginas.append(str(entrada_ferr.get("url", ""))[:400])
        elif ev.get("type") == "result":
            resultado = ev
    if resultado is None:
        raise ErroEtapa(etapa, f"o Claude saiu sem resultado (codigo {r.returncode}): {(r.stderr or r.stdout)[-400:]}")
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
