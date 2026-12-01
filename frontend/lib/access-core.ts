// Permissoes por pessoa: AREAS que ela ve e FUNIS que ela ve.
//
// Ficam no app_metadata do login (so a chave de servico grava; a pessoa nao consegue
// mudar): allowed_areas (lista de areas) e allowed_pipelines (lista de funis).
// Sem a chave = sem restricao. Quem tem funis escolhidos fica SO com Leads, porque as
// outras areas (cold call, disparos, conversas, dashboard...) mostram dados de todos os
// funis da empresa.
//
// A trava vale em 4 camadas: menu, rotas (middleware), servidor (getTenantId/assert*) e
// banco (regras restritivas que leem o mesmo app_metadata do token).
// Este arquivo nao usa nada de Node: roda tambem no middleware (Edge).

export const RESTRICTED_MESSAGE = "Acesso restrito: seu usuário só acessa os leads do seu funil.";
export const AREA_MESSAGE = "Seu usuário não tem acesso a esta área.";

export type AreaKey =
    | "dashboard" | "meu_dia" | "leads" | "cold_call" | "disparos" | "webinar"
    | "prospeccao" | "chat" | "emails" | "veterinaria" | "inteligencia" | "configuracoes";

export const AREAS: { key: AreaKey; label: string; hint: string; module?: string; routes: string[] }[] = [
    { key: "dashboard", label: "Dashboard", hint: "números da empresa e metas", module: "dashboard", routes: ["/dashboard"] },
    { key: "meu_dia", label: "Meu Dia", hint: "tarefas", routes: ["/meu-dia"] },
    { key: "leads", label: "Leads", hint: "funil e página do card", module: "leads", routes: ["/leads", "/deals"] },
    { key: "cold_call", label: "Cold Call", hint: "prospecção por ligação", module: "cold_call", routes: ["/cold-call", "/api/cold-leads", "/mapas"] },
    { key: "disparos", label: "Disparos", hint: "campanhas de WhatsApp", module: "disparos", routes: ["/disparos"] },
    { key: "webinar", label: "Webinar", hint: "", module: "webinar", routes: ["/webinar", "/api/webinar"] },
    { key: "prospeccao", label: "Prospecção", hint: "", module: "prospeccao", routes: ["/prospeccao", "/api/prospeccao"] },
    { key: "chat", label: "Conversas", hint: "WhatsApp", module: "chat", routes: ["/chat"] },
    { key: "emails", label: "E-mails", hint: "", module: "emails", routes: ["/emails"] },
    { key: "veterinaria", label: "Clínica", hint: "agenda e pacientes", module: "veterinaria", routes: ["/agenda", "/pets"] },
    { key: "inteligencia", label: "Inteligência", hint: "análise das conversas", routes: ["/inteligencia"] },
    { key: "configuracoes", label: "Configurações", hint: "funis, equipe, etiquetas, WhatsApp", routes: ["/settings", "/ngzap", "/debug"] },
];

const AREA_KEYS = new Set<string>(AREAS.map((a) => a.key));

type WithMeta = { app_metadata?: Record<string, unknown> | null } | null | undefined;

/** Funis liberados da pessoa, ou null quando ela ve todos. */
export function restrictedPipelinesOf(user: WithMeta): number[] | null {
    const v = user?.app_metadata?.allowed_pipelines;
    if (!Array.isArray(v)) return null;
    return v.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
}

/** Areas liberadas da pessoa, ou null quando ela ve todas as da empresa. */
export function allowedAreasOf(user: WithMeta): AreaKey[] | null {
    if (restrictedPipelinesOf(user)) return ["leads"]; // funil escolhido = so Leads
    const v = user?.app_metadata?.allowed_areas;
    if (!Array.isArray(v)) return null;
    return v.filter((x): x is AreaKey => typeof x === "string" && AREA_KEYS.has(x));
}

/** A pessoa pode usar esta area? */
export function areaAllowed(user: WithMeta, area: AreaKey): boolean {
    const areas = allowedAreasOf(user);
    return !areas || areas.includes(area);
}

/** Area dona da rota (null = rota sem area, ex.: /login). */
export function areaOfPath(pathname: string): AreaKey | null {
    for (const a of AREAS) {
        for (const r of a.routes) {
            if (pathname === r || pathname.startsWith(r + "/")) return a.key;
        }
    }
    return null;
}

/** Primeira pagina que a pessoa pode abrir. */
export function homeForAreas(areas: AreaKey[]): string {
    const order: AreaKey[] = ["dashboard", "leads", "meu_dia", "cold_call", "chat", "disparos", "prospeccao", "webinar", "emails", "veterinaria", "inteligencia", "configuracoes"];
    for (const k of order) {
        if (areas.includes(k)) {
            const page = AREAS.find((a) => a.key === k)!.routes.find((r) => !r.startsWith("/api/"));
            if (page) return page === "/settings" ? "/settings/profile" : page;
        }
    }
    return "/login";
}

/** Pagina inicial do usuario restrito a funis. */
export const RESTRICTED_HOME = "/leads";

const PUBLIC_PATHS = ["/login", "/auth/", "/module-disabled", "/setup", "/register"];

/** Rotas que o usuario restrito a funis pode abrir: so Leads e a pagina do card. */
export function isPathAllowedForRestricted(pathname: string): boolean {
    if (pathname === "/leads" || pathname.startsWith("/leads/")) return true;
    if (/^\/deals\/[^/]+\/?$/.test(pathname)) return true;
    if (pathname === "/login" || pathname.startsWith("/login/")) return true;
    if (pathname.startsWith("/auth/")) return true;
    return false;
}

/** A rota pode ser aberta por quem tem estas areas? */
export function isPathAllowedForAreas(areas: AreaKey[], pathname: string): boolean {
    if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"))) return true;
    if (pathname === "/") return areas.includes("dashboard");
    const area = areaOfPath(pathname);
    if (!area) return true; // rota sem area (cron, health, API publica por chave, /module-disabled)
    return areas.includes(area);
}
