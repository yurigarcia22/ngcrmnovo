// Ajudantes do e-mail de prospeccao: nome curto da empresa, "quando conversamos"
// e texto digitado -> HTML. Sem dependencias: roda no navegador e no servidor.

const SEPARADORES = /\s*[|–—]\s*|\s*-\s+|:\s+/;
const SUFIXOS = /[\s,.-]*\b(ltda|ltda\.|me|epp|eireli|s\/s|s\.s\.|s\/a|s\.a\.|sociedade simples)\.?\s*$/i;
const CONECTORES = new Set(["de", "da", "do", "das", "dos", "e", "em", "para", "a", "o"]);
// Parte que so descreve o servico/cidade (ex.: "Contabilidade em Betim"): pula pra proxima.
const GENERICO = /^(escrit[oó]rio de )?(contabilidade|contador(a)?|assessoria cont[aá]bil)( em .*)?$/i;

function arrumarCaixa(nome: string) {
    const palavras = nome.split(/\s+/);
    const tudoMaiusculo = palavras.filter((p) => /[A-ZÀ-Ú]/.test(p)).every((p) => p === p.toUpperCase());
    return palavras
        .map((p, i) => {
            if (!/[A-Za-zÀ-ú]/.test(p)) return p;
            const letras = p.replace(/[^A-Za-zÀ-ú]/g, "");
            // Sigla curta em maiusculas fica (CS, ORG, LPL, ADC).
            if (p === p.toUpperCase() && letras.length <= 3) return p;
            if (!tudoMaiusculo && p !== p.toUpperCase()) return p; // respeita "ProjeTIZE"
            const lower = p.toLowerCase();
            if (i > 0 && CONECTORES.has(lower)) return lower;
            return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join(" ");
}

/**
 * Nome curto da empresa pro e-mail. O nome do Google Maps costuma vir com SEO:
 * "Athena Contabilidade | Especialista Hortifruti | CEASA" -> "Athena Contabilidade".
 */
export function nomeCurtoEmpresa(nome: string | null | undefined): string {
    let s = String(nome || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    const partes = s.split(SEPARADORES).map((p) => p.trim()).filter(Boolean);
    s = partes.find((p) => !GENERICO.test(p)) || partes[0] || s;
    // "Methodus Contabilidade em Governador Valadares" -> "Methodus Contabilidade"
    s = s.replace(/\s+em\s+[A-ZÀ-Ú][\s\S]*$/, "");
    for (let i = 0; i < 2; i++) s = s.replace(SUFIXOS, "");
    s = s.replace(/[\s,.;:–—-]+$/, "").trim();
    s = arrumarCaixa(s);
    return s || String(nome || "").trim();
}

const DIAS = ["no domingo", "na segunda-feira", "na terça-feira", "na quarta-feira", "na quinta-feira", "na sexta-feira", "no sábado"];

function diaBrasilia(d: Date) {
    // Meia-noite em Brasilia (UTC-3, sem horario de verao).
    const ms = d.getTime() - 3 * 3600 * 1000;
    return Math.floor(ms / 86400000);
}

/** "hoje", "ontem", "na segunda-feira", "na semana passada" ou "recentemente". */
export function quandoConversamos(data: string | Date | null | undefined, agora: Date = new Date()): string {
    if (!data) return "";
    const d = new Date(data);
    if (Number.isNaN(d.getTime())) return "";
    const diff = diaBrasilia(agora) - diaBrasilia(d);
    if (diff <= 0) return "hoje";
    if (diff === 1) return "ontem";
    if (diff < 7) return DIAS[new Date(d.getTime() - 3 * 3600 * 1000).getUTCDay()];
    if (diff < 14) return "na semana passada";
    return "recentemente";
}

/** Primeiro nome ("Cristiane Souza" -> "Cristiane"). */
export function primeiroNome(nome: string | null | undefined): string {
    return String(nome || "").trim().split(/\s+/)[0] || "";
}

function escapar(t: string) {
    return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * O corpo do e-mail e digitado como texto. Sem isso, as quebras de linha somem e o
 * e-mail chega num paragrafo so. Se ja for HTML, passa direto.
 */
export function textoParaHtml(corpo: string): string {
    if (/<(p|br|div|table|ul|ol|strong|b|a|span|img)\b[^>]*>/i.test(corpo)) return corpo;
    const paragrafos = corpo.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
    return paragrafos
        .map((p) => `<p style="margin:0 0 14px">${escapar(p).replace(/\n/g, "<br>")}</p>`)
        .join("");
}
