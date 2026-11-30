// Usuario restrito a funis (ex.: parceiro que so ve o funil dele).
// A marca fica em app_metadata.allowed_pipelines do login, que so a chave de servico
// consegue gravar. Este arquivo nao usa nada de Node: roda tambem no middleware (Edge).

export const RESTRICTED_MESSAGE = "Acesso restrito: seu usuário só acessa os leads do seu funil.";

/** Funis liberados do usuario, ou null quando ele nao tem restricao. */
export function restrictedPipelinesOf(
    user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): number[] | null {
    const v = user?.app_metadata?.allowed_pipelines;
    if (!Array.isArray(v)) return null;
    return v.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
}

/** Pagina inicial do usuario restrito. */
export const RESTRICTED_HOME = "/leads";

/** Rotas que o usuario restrito pode abrir. O resto volta pra /leads (ou 403 na API). */
export function isPathAllowedForRestricted(pathname: string): boolean {
    if (pathname === "/leads" || pathname.startsWith("/leads/")) return true;
    if (/^\/deals\/[^/]+\/?$/.test(pathname)) return true;
    if (pathname === "/login" || pathname.startsWith("/login/")) return true;
    if (pathname.startsWith("/auth/")) return true;
    return false;
}
