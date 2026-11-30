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
import { restrictedPipelinesOf } from "@/lib/access-core";

export interface TenantContext {
    tenantId: string;
    userId: string;
    modules: TenantModulesMap;
    /** Funis liberados do usuario restrito (parceiro); null = acesso normal. */
    restrictedPipelines: number[] | null;
}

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
    // Usuario restrito so tem a aba Leads (o resto some do menu e o guardModule barra).
    const modules = restrictedPipelines
        ? (Object.fromEntries(MODULE_KEYS.map((k) => [k, k === "leads"])) as TenantModulesMap)
        : await getTenantModules(profile.tenant_id);

    return {
        tenantId: profile.tenant_id,
        userId: user.id,
        modules,
        restrictedPipelines,
    };
}
