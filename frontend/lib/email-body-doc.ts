// Monta o HTML do corpo do e-mail pro <iframe sandbox> (sem scripts, sem mesma origem).
// Margem interna e regras pra tabelas, imagens e citações largas não vazarem pra fora.

const STYLE = [
    "*{box-sizing:border-box}",
    "html,body{margin:0;background:#fff}",
    "body{font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;line-height:1.6;color:#334155;overflow-wrap:anywhere;word-break:break-word}",
    // A margem vai num <div> e nao no <body>: muito e-mail traz <body style="padding:0">,
    // e o navegador junta esse estilo no nosso body.
    "#crm-email-wrap{padding:20px 28px 32px !important}",
    "img{max-width:100%;height:auto}",
    "table{max-width:100%}",
    "pre{white-space:pre-wrap}",
    "blockquote{margin:8px 0 8px 4px;padding-left:12px;border-left:3px solid #e2e8f0;color:#475569}",
    "a{color:#4f46e5}",
    "p{margin:0 0 10px}",
].join("");

function escapeText(t: string) {
    return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function emailBodyDoc(msg: { body_html?: string | null; body_text?: string | null } | null | undefined) {
    const inner = msg?.body_html
        || (msg?.body_text ? `<div style="white-space:pre-wrap">${escapeText(msg.body_text)}</div>` : "")
        || '<em style="color:#94a3b8">Sem conteúdo</em>';
    return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${STYLE}</style></head><body><div id="crm-email-wrap">${inner}</div></body></html>`;
}

/** Data real do e-mail: quando chegou (recebido) ou quando saiu (enviado). */
export function emailDate(msg: any): string {
    if (msg?.direction === "inbound") return msg?.received_at || msg?.created_at;
    return msg?.sent_at || msg?.created_at;
}
