/**
 * Helpers para obter contexto do tenant logado (server-side).
 *
 * Centraliza a busca de tenantId + modulos ativos para nao duplicar
 * a logica nos varios layouts e pages.
 */

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { getTenantModules, MODULE_KEYS, type TenantModulesMap } from "@/lib/modules";
import { restrictedPipelinesOf, allowedAreasOf, type AreaKey } from "@/lib/access-core";

export interface TenantContext {
    tenantId: string;
    userId: string;
    modules: TenantModulesMap;
    /** Funis liberados do usuario restrito (parceiro); null = acesso normal. */
    restrictedPipelines: number[] | null;
    /** Areas liberadas da pessoa; null = todas as da empresa. */
    areas: AreaKey[] | null;
}

// Modulo da empresa -> area da pessoa (a conexao de WhatsApp fica em Configuracoes).
const MODULE_AREA: Record<string, AreaKey> = {
    dashboard: "dashboard", leads: "leads", chat: "chat", cold_call: "cold_call", webinar: "webinar",
    emails: "emails", whatsapp_connect: "configuracoes", veterinaria: "veterinaria", disparos: "disparos",
    prospeccao: "prospeccao",
};

/**
 * Le o tenant_id e os modulos ativos do usuario logado.
 * Retorna null se nao houver sessao valida.
 *
 * Pode ser chamado de Server Components, layouts, server actions.
 */
export async function getTenantContext(): Promise<TenantContext | null> {
    const cookieStore = await cookies();

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() {
                    return cookieStore.getAll();
                },
                setAll(cookiesToSet) {
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, options)
                        );
                    } catch {
                        // Server Component / RSC: ignora.
                    }
                },
            },
        }
    );

    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return null;

    const admin = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { persistSession: false } }
    );

    const { data: profile } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", user.id)
        .maybeSingle();

    if (!profile?.tenant_id) return null;

    const restrictedPipelines = restrictedPipelinesOf(user);
    const areas = allowedAreasOf(user);
    // Modulo aparece se a empresa tem E a pessoa tem a area (o resto some do menu e o
    // guardModule barra a pagina). Restrito a funil = so Leads.
    const tenantModules = await getTenantModules(profile.tenant_id);
    const modules = Object.fromEntries(
        MODULE_KEYS.map((k) => [k, tenantModules[k] === true && (!areas || areas.includes(MODULE_AREA[k] ?? (k as AreaKey)))]),
    ) as TenantModulesMap;

    return {
        tenantId: profile.tenant_id,
        userId: user.id,
        modules,
        restrictedPipelines,
        areas,
    };
}
