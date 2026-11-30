// Escopo de acesso do usuario logado (server-side).
//
// As actions usam a chave de servico e passam por cima das regras do banco, entao a
// restricao por funil tambem precisa ser conferida aqui. Regra geral:
//   - getTenantId() barra o usuario restrito em TODAS as actions (padrao: negar);
//   - so as actions da tela de Leads e do card chamam getAccessScope() e conferem
//     o funil com os assert* abaixo.
// Pra usuario normal os assert* so conferem a conta (nao mudam nada do que ja era).

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { restrictedPipelinesOf, allowedAreasOf, RESTRICTED_MESSAGE, AREA_MESSAGE, type AreaKey } from "@/lib/access-core";

export type AccessScope = {
    userId: string;
    tenantId: string;
    /** Funis liberados; null = usuario sem restricao. */
    pipelines: number[] | null;
    /** Areas liberadas; null = todas as da empresa. */
    areas: AreaKey[] | null;
};

function admin() {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
        auth: { persistSession: false },
    });
}

/** Usuario da sessao (cookies) ou null. */
export async function getSessionUser() {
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
                        cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
                    } catch {
                        // Server Component: ignora (o middleware renova a sessao).
                    }
                },
            },
        },
    );
    const { data: { user } } = await supabase.auth.getUser();
    return user ?? null;
}

/** Conta + funis liberados do usuario logado. Lanca erro se nao tiver sessao. */
export async function getAccessScope(): Promise<AccessScope> {
    const user = await getSessionUser();
    if (!user) throw new Error("Usuário não autenticado.");
    const { data: profile, error } = await admin()
        .from("profiles")
        .select("tenant_id")
        .eq("id", user.id)
        .single();
    if (error || !profile?.tenant_id) {
        console.error("Erro ao buscar tenant_id:", error);
        throw new Error("Falha ao identificar a empresa do usuário.");
    }
    return { userId: user.id, tenantId: profile.tenant_id, pipelines: restrictedPipelinesOf(user), areas: allowedAreasOf(user) };
}

/** Lanca erro se a pessoa nao tiver acesso a area. */
export function assertAreaInScope(scope: AccessScope, area: AreaKey) {
    if (scope.areas && !scope.areas.includes(area)) throw new Error(AREA_MESSAGE);
}

/** Mesma conferencia direto pelo usuario do login (pra quem nao usa getAccessScope). */
export function denyAreaForUser(user: { app_metadata?: Record<string, unknown> | null } | null | undefined, area: AreaKey) {
    const areas = allowedAreasOf(user);
    if (areas && !areas.includes(area)) throw new Error(AREA_MESSAGE);
}

/** Lanca erro se o usuario for restrito (pra actions que ele nunca pode usar). */
export function denyRestrictedUser(user: { app_metadata?: Record<string, unknown> | null } | null | undefined) {
    if (restrictedPipelinesOf(user)) throw new Error(RESTRICTED_MESSAGE);
}

const fora = () => new Error("Este card não está no seu funil.");

/** Funil liberado pro usuario (sempre ok pra usuario normal). */
export function assertPipelineInScope(scope: AccessScope, pipelineId: string | number | null | undefined) {
    if (!scope.pipelines) return;
    if (pipelineId == null || !scope.pipelines.includes(Number(pipelineId))) throw new Error(RESTRICTED_MESSAGE);
}

/** Etapa existe na conta e, se restrito, esta num funil liberado. */
export async function assertStageInScope(scope: AccessScope, stageId: string | number | null | undefined) {
    if (stageId == null || stageId === "") return;
    const { data } = await admin()
        .from("stages")
        .select("id, pipeline_id, tenant_id")
        .eq("id", stageId)
        .maybeSingle();
    if (!data || data.tenant_id !== scope.tenantId) throw new Error("Etapa não encontrada.");
    if (scope.pipelines && !scope.pipelines.includes(Number(data.pipeline_id))) throw new Error(RESTRICTED_MESSAGE);
}

/** Todos os cards sao da conta e, se restrito, estao nos funis liberados. */
export async function assertDealsInScope(scope: AccessScope, dealIds: (string | null | undefined)[]) {
    const ids = [...new Set(dealIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return;
    const { data, error } = await admin()
        .from("deals")
        .select("id, tenant_id, stages(pipeline_id)")
        .in("id", ids);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as any[];
    if (rows.length !== ids.length) throw new Error("Card não encontrado.");
    for (const d of rows) {
        if (d.tenant_id !== scope.tenantId) throw new Error("Card não encontrado.");
        if (scope.pipelines) {
            const pipe = Number(Array.isArray(d.stages) ? d.stages[0]?.pipeline_id : d.stages?.pipeline_id);
            if (!scope.pipelines.includes(pipe)) throw fora();
        }
    }
}

/** Contato da conta e, se restrito, ligado a um card dos funis liberados. */
export async function assertContactInScope(scope: AccessScope, contactId: string | null | undefined) {
    if (!contactId) return;
    const db = admin();
    const { data: c } = await db.from("contacts").select("id, tenant_id").eq("id", contactId).maybeSingle();
    if (!c || c.tenant_id !== scope.tenantId) throw new Error("Contato não encontrado.");
    if (!scope.pipelines) return;
    const { data: deals } = await db
        .from("deals")
        .select("id, stages!inner(pipeline_id)")
        .eq("contact_id", contactId)
        .eq("tenant_id", scope.tenantId)
        .in("stages.pipeline_id", scope.pipelines)
        .limit(1);
    if (!deals || deals.length === 0) throw fora();
}

/** deal_id de uma linha ligada a card (tarefa, membro, contato do card, mensagem). */
export async function dealIdOf(table: "tasks" | "deal_members" | "deal_contacts" | "messages", rowId: string): Promise<string | null> {
    const { data } = await admin().from(table).select("deal_id").eq("id", rowId).maybeSingle();
    return (data as any)?.deal_id ?? null;
}
