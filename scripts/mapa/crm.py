"""Cliente da funcao "mapa" do CRM (supabase/functions/mapa). Le MAPA_URL e MAPA_KEY do .env desta pasta."""
import base64
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

AQUI = Path(__file__).resolve().parent


def _env():
    arq = AQUI / ".env"
    if arq.exists():
        for linha in arq.read_text(encoding="utf-8").splitlines():
            if "=" in linha and not linha.lstrip().startswith("#"):
                k, v = linha.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())
    url, chave = os.environ.get("MAPA_URL"), os.environ.get("MAPA_KEY")
    if not url or not chave:
        raise RuntimeError("MAPA_URL/MAPA_KEY ausentes (scripts/mapa/.env)")
    return url, chave


def chamar(acao: str, **corpo) -> dict:
    url, chave = _env()
    req = urllib.request.Request(url, method="POST", data=json.dumps({"acao": acao, **corpo}).encode(),
                                 headers={"x-mapa-key": chave, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        corpo_erro = e.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"CRM respondeu {e.code}: {corpo_erro}") from None


def buscar(q: str) -> list:
    return chamar("buscar", q=q)["leads"]


def contexto(lead_id: str) -> dict:
    return chamar("contexto", id=lead_id)


def anexar(lead_id: str, pdf: Path, resumo: str = "", definir_no_lead: bool = True) -> dict:
    """Sobe o PDF pro Storage; com definir_no_lead, o lead passa a usar este Mapa no e-mail."""
    b64 = base64.b64encode(Path(pdf).read_bytes()).decode()
    return chamar("anexar", id=lead_id, arquivo=Path(pdf).name, pdf_base64=b64, resumo=resumo,
                  definir_no_lead=definir_no_lead)
