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
        // E-mail mandado pro lead depois que o Mapa ficou pronto (enviado, aberto, respondido)
        let email: any = null;
        if (pedido.status === "pronto" && pedido.concluido_em) {
            const { data: em } = await db.from("email_messages")
                .select("sent_at, opened_at, replied_at, to_emails")
                .eq("tenant_id", tenantId).eq("direction", "outbound").eq("status", "sent").is("deleted_at", null)
                .eq("lead_id", pedido.cold_lead_id).gte("sent_at", pedido.concluido_em)
                .order("sent_at", { ascending: true }).limit(1).maybeSingle();
            if (em) {
                const para = Array.isArray(em.to_emails) ? em.to_emails.join(", ") : String(em.to_emails || "");
                email = { enviadoEm: em.sent_at, abertoEm: em.opened_at, respondidoEm: em.replied_at, para };
            }
        }
        return {
            success: true,
            data: {
                pedido,
                lead: lead ? { id: lead.id, nome: lead.nome, mapaNoLead: cf.mapa?.path || null } : null,
                gerador: { online: Date.now() - visto < 90_000, visto_em: gerador?.visto_em || null, maquina: gerador?.maquina || null },
                posicao,
                pdfUrl,
                email,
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

const DIA = 86_400_000;

/** Tudo o que o painel /mapas mostra: esteira, listas de acao, grafico, desempenho e tabela. */
export async function getPainelMapas(dias: number = 30) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const periodo = Math.max(7, Math.min(365, dias));
        const desde = new Date(Date.now() - periodo * DIA);
        const { data: pedidos, error } = await db.from("mapa_pedidos")
            .select("id, cold_lead_id, status, progresso, etapa, criado_em, concluido_em, resultado")
            .eq("tenant_id", tenantId).neq("status", "cancelado")
            .gte("criado_em", desde.toISOString())
            .order("criado_em", { ascending: false }).limit(500);
        if (error) throw error;
        const lista = pedidos || [];
        const leadIds = Array.from(new Set(lista.map((p) => p.cold_lead_id)));
        const [{ data: leads }, { data: emails }] = await Promise.all([
            leadIds.length ? db.from("cold_leads").select("id, nome, custom_fields").in("id", leadIds) : Promise.resolve({ data: [] as any[] }),
            leadIds.length
                ? db.from("email_messages").select("lead_id, sent_at, opened_at, replied_at")
                    .eq("tenant_id", tenantId).eq("direction", "outbound").eq("status", "sent")
                    .is("deleted_at", null).in("lead_id", leadIds).order("sent_at", { ascending: true })
                : Promise.resolve({ data: [] as any[] }),
        ]);
        const porLead = new Map((leads || []).map((l: any) => [l.id, l]));
        const emailsPorLead = new Map<string, any[]>();
        for (const e of emails || []) {
            if (!emailsPorLead.has(e.lead_id)) emailsPorLead.set(e.lead_id, []);
            emailsPorLead.get(e.lead_id)!.push(e);
        }
        // Pedido mais recente de cada lead: so ele conta como "o Mapa do lead"
        const maisRecente = new Set<string>();
        const vistos = new Set<string>();
        for (const p of lista) {
            if (!vistos.has(p.cold_lead_id)) { vistos.add(p.cold_lead_id); maisRecente.add(p.id); }
        }

        const linhas = lista.map((p: any) => {
            const lead: any = porLead.get(p.cold_lead_id) || {};
            const r = p.resultado || {};
            const cf = lead.custom_fields || {};
            const noLead = p.status === "pronto" && !!r.mapa_crm?.path && cf.mapa?.path === r.mapa_crm.path;
            const email = p.status === "pronto" && p.concluido_em
                ? (emailsPorLead.get(p.cold_lead_id) || []).find((e) => e.sent_at && e.sent_at >= p.concluido_em) || null
                : null;
            return {
                id: p.id as string, leadId: p.cold_lead_id as string,
                empresa: (r.empresa as string) || (lead.nome as string) || "(lead apagado)",
                cidade: r.cidade ? `${r.cidade}/${r.uf}` : (cf.cidade ? `${cf.cidade}/${cf.uf}` : null),
                decisor: cf.decisor_nome || null,
                status: p.status as string, progresso: p.progresso as number, etapa: p.etapa as string | null,
                pontuacao: (r.pontuacao ?? null) as number | null, statusAuditoria: (r.status ?? null) as string | null,
                noLead, temPdf: !!r.mapa_crm?.path, atual: maisRecente.has(p.id),
                segundos: r.totais?.segundos ?? null, custoLista: r.totais?.custo_lista_usd ?? null,
                criadoEm: p.criado_em as string, concluidoEm: p.concluido_em as string | null,
                email: email ? { enviadoEm: email.sent_at, abertoEm: email.opened_at, respondidoEm: email.replied_at } : null,
            };
        });

        const prontos = linhas.filter((l) => l.status === "pronto");
        const enviados = prontos.filter((l) => l.email);
        const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
        const atuais = linhas.filter((l) => l.atual);

        // Serie: Mapas concluidos acumulados por dia no periodo
        const serie: { dia: string; total: number; noDia: number }[] = [];
        const concluidos = linhas.filter((l) => ["pronto", "bloqueado"].includes(l.status) && l.concluidoEm)
            .map((l) => l.concluidoEm!.slice(0, 10));
        let acumulado = 0;
        for (let i = periodo - 1; i >= 0; i--) {
            const dia = new Date(Date.now() - i * DIA).toISOString().slice(0, 10);
            const noDia = concluidos.filter((d) => d === dia).length;
            acumulado += noDia;
            serie.push({ dia, total: acumulado, noDia });
        }

        return {
            success: true,
            data: {
                dias: periodo,
                esteira: {
                    pedidos: linhas.length,
                    prontos: prontos.length,
                    noLead: prontos.filter((l) => l.noLead).length,
                    enviados: enviados.length,
                    abertos: enviados.filter((l) => l.email?.abertoEm).length,
                    respondidos: enviados.filter((l) => l.email?.respondidoEm).length,
                },
                agora: linhas.filter((l) => l.status === "processando" || l.status === "na_fila")
                    .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm)),
                paraEnviar: atuais.filter((l) => l.status === "pronto" && l.noLead && !l.email),
                atencao: atuais.filter((l) => (l.status === "pronto" && !l.noLead && !l.email) || l.status === "bloqueado" || l.status === "erro"),
                desempenho: {
                    notaMedia: media(prontos.map((l) => l.pontuacao).filter((x): x is number => typeof x === "number")),
                    minutosMedio: media(prontos.map((l) => l.segundos).filter((x): x is number => typeof x === "number").map((s) => s / 60)),
                    custoListaMedio: media(prontos.map((l) => l.custoLista).filter((x): x is number => typeof x === "number")),
                    taxaResposta: enviados.length ? enviados.filter((l) => l.email?.respondidoEm).length / enviados.length : null,
                    taxaAbertura: enviados.length ? enviados.filter((l) => l.email?.abertoEm).length / enviados.length : null,
                },
                serie,
                linhas,
            },
        };
    } catch (e: any) {
        console.error("getPainelMapas Error:", e);
        return { success: false, error: e.message };
    }
}

/** Exclui um Mapa: o pedido, o PDF no Storage e, se for o Mapa atual do lead, tira do lead.
 *  O lead continua; a copia local no PC do Yuri tambem. Mapa sendo gerado nao pode ser excluido. */
export async function excluirMapa(pedidoId: string) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const db = admin();
        const { data: pedido } = await db.from("mapa_pedidos").select("id, cold_lead_id, status, resultado")
            .eq("id", pedidoId).eq("tenant_id", tenantId).maybeSingle();
        if (!pedido) return { success: false, error: "Mapa não encontrado." };
        if (pedido.status === "processando") {
            return { success: false, error: "Esse Mapa está sendo gerado agora. Espere terminar pra excluir." };
        }
        const caminho = pedido.resultado?.mapa_crm?.path as string | undefined;
        if (caminho) {
            const { data: lead } = await db.from("cold_leads").select("custom_fields")
                .eq("id", pedido.cold_lead_id).eq("tenant_id", tenantId).maybeSingle();
            const cf: any = lead?.custom_fields || {};
            if (cf.mapa?.path === caminho) {
                const { mapa: _tirado, ...resto } = cf;
                await db.from("cold_leads").update({ custom_fields: resto })
                    .eq("id", pedido.cold_lead_id).eq("tenant_id", tenantId);
            }
            if (caminho.startsWith(`mapas/${pedido.cold_lead_id}/`)) {
                await db.storage.from("crm-media").remove([caminho]);
            }
        }
        const { error } = await db.from("mapa_pedidos").delete().eq("id", pedidoId).eq("tenant_id", tenantId);
        if (error) throw error;
        return { success: true };
    } catch (e: any) {
        console.error("excluirMapa Error:", e);
        return { success: false, error: e.message };
    }
}

/** Busca de lead do Cold Call pro botao "Novo Mapa" do painel. */
export async function buscarLeadsMapa(q: string) {
    try {
        if (!(await permitido())) return { success: false, error: NEGADO };
        const tenantId = await getTenantId({ area: "cold_call" });
        const termo = q.trim().replace(/[%,()*\\]/g, " ").slice(0, 60);
        if (termo.length < 2) return { success: true, data: [] };
        const { data, error } = await admin().from("cold_leads").select("id, nome, custom_fields")
            .eq("tenant_id", tenantId).ilike("nome", `%${termo}%`)
            .order("ultima_interacao", { ascending: false, nullsFirst: false }).limit(8);
        if (error) throw error;
        return {
            success: true,
            data: (data || []).map((l: any) => ({
                id: l.id, nome: l.nome,
                cidade: l.custom_fields?.cidade ? `${l.custom_fields.cidade}/${l.custom_fields.uf}` : null,
                decisor: l.custom_fields?.decisor_nome || null,
            })),
        };
    } catch (e: any) {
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
