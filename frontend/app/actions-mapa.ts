"use server";

// Mapa de Oportunidades pedido de dentro do CRM.
// O pedido entra na fila (mapa_pedidos) e quem processa e o gerador no PC do Yuri
// (scripts/mapa/fila.py), pela assinatura do Claude dele. Por isso so quem esta em
// mapa_permitidos pode pedir: assinatura do Claude e uso individual, nao da equipe.

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { getTenantId } from "./actions";

const ATIVOS = ["na_fila", "processando"];

function admin() {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

async function usuarioAtual(): Promise<string | null> {
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() { return cookieStore.getAll(); },
                setAll(cookiesToSet) {
                    try { cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                },
            },
        },
    );
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
}

async function permitido(): Promise<string | null> {
    const uid = await usuarioAtual();
    if (!uid) return null;
    const { data } = await admin().from("mapa_permitidos").select("user_id").eq("user_id", uid).maybeSingle();
    return data ? uid : null;
}

const NEGADO = "Só o Yuri gera Mapa: roda na assinatura do Claude dele.";

export async function mapaPermitido() {
    try {
        return { permitido: !!(await permitido()) };
    } catch {
        return { permitido: false };
    }
}

export async function pedirMapa(coldLeadId: string) {
    try {
        const uid = await permitido();
        if (!uid) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const { data: lead } = await db.from("cold_leads").select("id, nome, custom_fields")
            .eq("id", coldLeadId).eq("tenant_id", tenantId).maybeSingle();
        if (!lead) return { success: false, error: "Lead não encontrado." };
        const cf: any = lead.custom_fields || {};
        if (!cf.cidade || !cf.uf) return { success: false, error: "Preencha a cidade e a UF do lead antes de gerar o Mapa." };
        // Ja tem um na fila ou rodando: abre o mesmo
        const { data: ativo } = await db.from("mapa_pedidos").select("id")
            .eq("tenant_id", tenantId).eq("cold_lead_id", coldLeadId).in("status", ATIVOS).limit(1).maybeSingle();
        if (ativo) return { success: true, id: ativo.id as string, existente: true };
        const { data, error } = await db.from("mapa_pedidos")
            .insert({ tenant_id: tenantId, cold_lead_id: coldLeadId, pedido_por: uid })
            .select("id").single();
        if (error) throw error;
        return { success: true, id: data.id as string, existente: false };
    } catch (e: any) {
        console.error("pedirMapa Error:", e);
        return { success: false, error: e.message };
    }
}

/** Ultimo Mapa pedido pra um lead (mostra o progresso dentro do proprio lead). */
export async function getMapaDoLead(coldLeadId: string) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const { data } = await admin().from("mapa_pedidos")
            .select("id, status, progresso, etapa, resultado")
            .eq("tenant_id", tenantId).eq("cold_lead_id", coldLeadId).neq("status", "cancelado")
            .order("criado_em", { ascending: false }).limit(1).maybeSingle();
        if (!data) return { success: true, data: null };
        return {
            success: true,
            data: {
                id: data.id as string, status: data.status as string, progresso: data.progresso as number,
                etapa: data.etapa as string | null, pontuacao: data.resultado?.pontuacao ?? null,
                noLead: !!data.resultado?.no_lead,
            },
        };
    } catch (e: any) {
        return { success: false, error: e.message };
    }
}

export async function getMapaPedido(id: string) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const { data: pedido } = await db.from("mapa_pedidos").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
        if (!pedido) return { success: false, error: "Pedido não encontrado." };
        const [{ data: lead }, { data: gerador }] = await Promise.all([
            db.from("cold_leads").select("id, nome, email, custom_fields").eq("id", pedido.cold_lead_id).maybeSingle(),
            db.from("mapa_gerador").select("visto_em, maquina").eq("id", 1).maybeSingle(),
        ]);
        let posicao: number | null = null;
        if (pedido.status === "na_fila") {
            const { count } = await db.from("mapa_pedidos").select("id", { count: "exact", head: true })
                .eq("tenant_id", tenantId).in("status", ATIVOS).lt("criado_em", pedido.criado_em);
            posicao = (count || 0) + 1;
        }
        const caminho = pedido.resultado?.mapa_crm?.path as string | undefined;
        let pdfUrl: string | null = null;
        if (caminho) {
            const { data: assinado } = await db.storage.from("crm-media").createSignedUrl(caminho, 3600);
            pdfUrl = assinado?.signedUrl || null;
        }
        const cf: any = lead?.custom_fields || {};
        const visto = gerador?.visto_em ? new Date(gerador.visto_em).getTime() : 0;
        return {
            success: true,
            data: {
                pedido,
                lead: lead ? { id: lead.id, nome: lead.nome, mapaNoLead: cf.mapa?.path || null } : null,
                gerador: { online: Date.now() - visto < 90_000, visto_em: gerador?.visto_em || null, maquina: gerador?.maquina || null },
                posicao,
                pdfUrl,
            },
        };
    } catch (e: any) {
        console.error("getMapaPedido Error:", e);
        return { success: false, error: e.message };
    }
}

export async function listMapaPedidos() {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const { data, error } = await db.from("mapa_pedidos")
            .select("id, cold_lead_id, status, progresso, etapa, criado_em, concluido_em, resultado")
            .eq("tenant_id", tenantId).order("criado_em", { ascending: false }).limit(60);
        if (error) throw error;
        const ids = Array.from(new Set((data || []).map((p) => p.cold_lead_id)));
        const { data: leads } = ids.length
            ? await db.from("cold_leads").select("id, nome").in("id", ids)
            : { data: [] as any[] };
        const nomes = new Map((leads || []).map((l: any) => [l.id, l.nome]));
        return {
            success: true,
            data: (data || []).map((p: any) => ({
                id: p.id, status: p.status, progresso: p.progresso, etapa: p.etapa,
                criado_em: p.criado_em, concluido_em: p.concluido_em,
                lead: nomes.get(p.cold_lead_id) || "(lead apagado)",
                empresa: p.resultado?.empresa || null, pontuacao: p.resultado?.pontuacao ?? null,
            })),
        };
    } catch (e: any) {
        console.error("listMapaPedidos Error:", e);
        return { success: false, error: e.message };
    }
}

/** O Yuri revisou e quer usar no e-mail um Mapa que a auditoria nao aprovou sozinha. */
export async function usarMapaNoLead(pedidoId: string) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const { data: pedido } = await db.from("mapa_pedidos").select("cold_lead_id, resultado, status")
            .eq("id", pedidoId).eq("tenant_id", tenantId).maybeSingle();
        const mapa = pedido?.resultado?.mapa_crm;
        if (!pedido || !mapa?.path) return { success: false, error: "Esse pedido não tem PDF." };
        if (!String(mapa.path).startsWith(`mapas/${pedido.cold_lead_id}/`)) return { success: false, error: "PDF de outro lead." };
        const { data: lead } = await db.from("cold_leads").select("custom_fields")
            .eq("id", pedido.cold_lead_id).eq("tenant_id", tenantId).maybeSingle();
        if (!lead) return { success: false, error: "Lead não encontrado." };
        const cf: any = lead.custom_fields || {};
        const { error } = await db.from("cold_leads")
            .update({ custom_fields: { ...cf, mapa: { ...mapa, resumo: "Revisado e liberado pelo Yuri no CRM" } } })
            .eq("id", pedido.cold_lead_id).eq("tenant_id", tenantId);
        if (error) throw error;
        return { success: true };
    } catch (e: any) {
        console.error("usarMapaNoLead Error:", e);
        return { success: false, error: e.message };
    }
}
