"use server";

import { createClient } from "@supabase/supabase-js";
import { createClient as createServerClient } from "@/utils/supabase/server";
import { getTenantId, getCurrentProfile } from "@/app/actions";
import { revalidatePath } from "next/cache";
import { getTenantModules } from "@/lib/modules";
import { AREAS } from "@/lib/access-core";
import { randomInt } from "crypto";

export async function getMembers() {
    try {
        const tenantId = await getTenantId();
        const supabase = await createServerClient();

        // Buscar convites pendentes
        const { data: invites, error: inviteError } = await supabase
            .from("team_invites")
            .select("*")
            .eq("tenant_id", tenantId)
            .eq("status", "pending");

        if (inviteError) throw inviteError;

        const pendingEmails = new Set(invites?.map((i: any) => i.email?.toLowerCase()) || []);

        // Buscar profiles do mesmo tenant
        const { data: profiles, error } = await supabase
            .from("profiles")
            .select("*")
            .eq("tenant_id", tenantId);

        if (error) throw error;

        // Filtrar profiles que ainda são convites pendentes (evita duplicidade visual "Novo Membro")
        const activeProfiles = profiles?.filter((p: any) => !pendingEmails.has(p.email?.toLowerCase())) || [];

        return { success: true, profiles: activeProfiles, invites };
    } catch (error: any) {
        console.error("getMembers Error:", error);
        return { success: false, error: error.message };
    }
}

export async function inviteMember(formData: FormData) {
    try {
        const tenantId = await getTenantId({ area: "configuracoes" });
        const emailToInvite = formData.get('email')?.toString().toLowerCase().trim();

        if (!emailToInvite) throw new Error("Email é obrigatório");

        // Permissoes escolhidas na propria janela de convite (null = acesso total).
        const access = parseAccess(formData.get('access'));
        const restringe = !!access && (!!access.pipelines?.length || !!access.areas);
        if (restringe) {
            const me = await getCurrentProfile();
            if (!me || me.role !== "admin") throw new Error("Apenas administradores convidam com permissões.");
        }

        // Supabase Admin para convidar usuário (Service Role)
        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        // 1. Criar registro de convite na tabela team_invites PRIMEIRO
        // Isso garante que o registro existe antes do auth disparar qualquer coisa
        const { data: inviteRecord, error: inviteDbError } = await supabaseAdmin
            .from("team_invites")
            .insert({
                email: emailToInvite,
                tenant_id: tenantId,
                role: 'vendedor',
                status: 'pending'
            })
            .select()
            .single();

        if (inviteDbError) {
            // Se já existir, provavelmente é erro de chave única ou política
            console.error("Erro ao salvar convite no banco:", inviteDbError);
            if (inviteDbError.code === '23505') { // Código Postgres para violação de unique
                throw new Error('Este e-mail já possui um convite pendente.');
            }
            throw new Error('Erro ao salvar convite: ' + inviteDbError.message);
        }

        // 2. Convidar usuário no Auth
        let baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
        if (!baseUrl) {
            console.warn("⚠️ NEXT_PUBLIC_BASE_URL não definido. Usando http://localhost:3000 como fallback.");
            baseUrl = "http://localhost:3000";
        }

        // LOG: Verificar o que estamos enviando
        console.log("INVITE Payload:", {
            email: emailToInvite,
            tenantId: tenantId,
            redirectTo: `${baseUrl}/setup`
        });

        const { data, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(emailToInvite, {
            data: {
                tenant_id: tenantId,
                role: 'vendedor',
                full_name: 'Novo Membro' // Fallback para evitar erro de NOT NULL na trigger
            },
            redirectTo: `${baseUrl}/setup`
        });

        if (error) {
            // ROLLBACK MANUAL: Se falhar o envio do email, removemos o registro do banco
            console.error("Erro no Auth (inviteUserByEmail):", JSON.stringify(error, null, 2));
            await supabaseAdmin.from("team_invites").delete().eq("id", inviteRecord.id);

            if (error.message?.includes('already has been registered') || error.status === 422) {
                throw new Error('Este usuário já está cadastrado no sistema.');
            }
            throw error;
        }

        // Grava as permissoes antes de a pessoa conseguir entrar (ela so entra depois de
        // abrir o e-mail e criar a senha). Se falhar, desfaz o convite: nao sobra conta
        // com acesso total por engano.
        if (restringe && data?.user?.id) {
            try {
                await applyMemberAccess(supabaseAdmin, tenantId, data.user.id, access!);
            } catch (accErr: any) {
                await supabaseAdmin.from("profiles").delete().eq("id", data.user.id);
                await supabaseAdmin.auth.admin.deleteUser(data.user.id);
                await supabaseAdmin.from("team_invites").delete().eq("id", inviteRecord.id);
                throw new Error("Não consegui aplicar as permissões, o convite foi cancelado: " + accErr.message);
            }
        }

        console.log("INVITE Success:", data);

        revalidatePath("/settings/team");
        return { success: true };

    } catch (error: any) {
        console.error("inviteMember Critical Error:", error);

        // Tratamento amigável
        if (error?.message?.includes('Database error saving new user')) {
            return { success: false, error: "Erro interno do banco de dados (Trigger falhou). Verifique: 1) Se executou o SQL v2. 2) Se o tenant_id existe." };
        }

        return { success: false, error: error.message };
    }
}

export async function revokeInvite(inviteId: string) {
    try {
        const tenantId = await getTenantId({ area: "configuracoes" });
        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const { error } = await supabaseAdmin
            .from("team_invites")
            .delete()
            .eq("id", inviteId)
            .eq("tenant_id", tenantId);

        if (error) throw error;

        return { success: true };
    } catch (error: any) {
        console.error("revokeInvite Error:", error);
        return { success: false, error: error.message };
    }
}

export async function removeMember(userId: string) {
    try {
        const tenantId = await getTenantId({ area: "configuracoes" });
        const supabase = await createServerClient();
        const { data: { user: currentUser } } = await supabase.auth.getUser();

        if (!currentUser) throw new Error("Não autorizado");

        // Admin check (optional strictness, for now relies on tenant match)
        // Verify target user belongs to same tenant
        const { data: targetProfile, error: profileError } = await supabase
            .from("profiles")
            .select("tenant_id")
            .eq("id", userId)
            .single();

        if (profileError || targetProfile?.tenant_id !== tenantId) {
            throw new Error("Usuário não encontrado ou de outra organização.");
        }

        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        // 1. REASSIGN DATA (Crucial to avoid FK errors)
        // Transfer deals and contacts to the admin performing the deletion (currentUser)
        // or set to NULL if your schema allows. Reassigning is safer.

        console.log(`[removeMember] Reassigning data from ${userId} to ${currentUser.id}...`);

        await supabaseAdmin
            .from("deals")
            .update({ owner_id: currentUser.id })
            .eq("owner_id", userId);

        await supabaseAdmin
            .from("contacts")
            .update({ owner_id: currentUser.id })
            .eq("owner_id", userId);

        await supabaseAdmin
            .from("whatsapp_instances")
            .update({ owner_profile_id: currentUser.id })
            .eq("owner_profile_id", userId);


        // 2. DELETE PROFILE (Manual Cleanup)
        // Helps ensure public schema is clean before Auth touches it
        const { error: profileDelError } = await supabaseAdmin
            .from("profiles")
            .delete()
            .eq("id", userId);

        if (profileDelError) {
            console.error("[removeMember] Failed to delete profile (soft fail):", profileDelError);
            // We continue to try auth delete, but it might fail if profile stuck
        }

        // 3. DELETE AUTH USER
        const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);

        if (deleteError) throw deleteError;

        revalidatePath("/settings/team");
        return { success: true };

    } catch (error: any) {
        console.error("removeMember Error:", error);
        return { success: false, error: error.message };
    }
}

export async function updateMemberRole(userId: string, newRole: 'admin' | 'vendedor') {
    try {
        const tenantId = await getTenantId({ area: "configuracoes" });
        const supabase = await createServerClient();

        // Security: Ensure current user is allowed to change roles (omitted for now, assuming UI restriction + basic auth)
        // Ensure target user is in same tenant
        const { data: targetProfile, error: checkError } = await supabase
            .from("profiles")
            .select("id")
            .eq("id", userId)
            .eq("tenant_id", tenantId)
            .single();

        if (checkError || !targetProfile) {
            throw new Error("Usuário alvo inválido.");
        }

        // Update role in profiles table
        const { error: updateError } = await supabase
            .from("profiles")
            .update({ role: newRole })
            .eq("id", userId);

        if (updateError) throw updateError;

        // Sync with Auth metadata (best practice for middleware checks)
        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        await supabaseAdmin.auth.admin.updateUserById(userId, {
            user_metadata: { role: newRole }
        });

        revalidatePath("/settings/team");
        return { success: true };

    } catch (error: any) {
        console.error("updateMemberRole Error:", error);
        return { success: false, error: error.message };
    }
}


/** Areas que a empresa tem (modulos ligados + as que nao dependem de modulo) e funis de vendas. */
export async function getAccessOptions() {
    try {
        const me = await getCurrentProfile();
        if (!me || me.role !== "admin") throw new Error("Apenas administradores.");
        const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
        const [modules, { data: pipes }] = await Promise.all([
            getTenantModules(me.tenantId),
            admin.from("pipelines").select("id, name").eq("tenant_id", me.tenantId).eq("kind", "deals").order("created_at"),
        ]);
        const areas = AREAS
            .filter((a) => !a.module || (modules as any)[a.module] === true)
            .map((a) => ({ key: a.key, label: a.label, hint: a.hint }));
        return { success: true, areas, pipelines: (pipes ?? []).map((p: any) => ({ id: Number(p.id), name: p.name as string })) };
    } catch (error: any) {
        return { success: false, error: error.message, areas: [], pipelines: [] };
    }
}

type AccessInput = { areas: string[] | null; pipelines: number[] | null };

/**
 * Grava as permissoes de uma pessoa (uso interno: janela de Permissoes e convite).
 *  - areas null = todas as areas da empresa; pipelines null = todos os funis.
 *  - funis escolhidos = so a area Leads (as outras mostram dados de todos os funis).
 * Vai pro app_metadata do login (so a chave de servico grava) e pro perfil (pra tela).
 */
async function applyMemberAccess(admin: any, tenantId: string, userId: string, input: AccessInput) {
    let pipelines: number[] | null = null;
    if (input.pipelines && input.pipelines.length > 0) {
        const { data: pipes } = await admin
            .from("pipelines").select("id")
            .eq("tenant_id", tenantId).eq("kind", "deals")
            .in("id", input.pipelines.map(Number));
        const ids: number[] = (pipes ?? []).map((p: any) => Number(p.id));
        if (ids.length === 0) throw new Error("Escolha pelo menos um funil de vendas desta empresa.");
        pipelines = ids;
    }

    const known = new Set<string>(AREAS.map((a) => a.key));
    let areas: string[] | null = null;
    if (pipelines) {
        areas = ["leads"];
    } else if (input.areas) {
        areas = [...new Set(input.areas.filter((a) => known.has(a)))];
        if (areas.length === 0) throw new Error("Escolha pelo menos uma área.");
    }

    const { error: authErr } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { allowed_pipelines: pipelines, allowed_areas: areas },
    });
    if (authErr) throw authErr;

    const { error: profErr } = await admin
        .from("profiles")
        .update(pipelines
            ? { allowed_pipeline_ids: pipelines, allowed_areas: areas, role: "vendedor" } // restrito a funil nunca fica admin
            : { allowed_pipeline_ids: null, allowed_areas: areas })
        .eq("id", userId);
    if (profErr) throw profErr;
}

/** Le e confere as permissoes que vieram do formulario de convite ("access" em JSON). */
function parseAccess(raw: FormDataEntryValue | null): AccessInput | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(String(raw));
        const areas = Array.isArray(v?.areas) ? v.areas.map(String) : null;
        const pipelines = Array.isArray(v?.pipelines) ? v.pipelines.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : null;
        return { areas, pipelines };
    } catch {
        throw new Error("Permissões do convite inválidas.");
    }
}

/**
 * Permissoes de uma pessoa ja cadastrada (janela "Permissoes" da Equipe).
 * Grava e desconecta a pessoa, pra ela entrar de novo ja com as permissoes novas.
 * Vale em menu, rotas, servidor e banco.
 */
export async function setMemberAccess(userId: string, input: AccessInput) {
    try {
        const me = await getCurrentProfile();
        if (!me) throw new Error("Não autenticado.");
        if (me.role !== "admin") throw new Error("Apenas administradores mudam permissões.");
        if (userId === me.userId) throw new Error("Você não pode mudar as suas próprias permissões.");

        const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
        const { data: target } = await admin.from("profiles").select("id, tenant_id").eq("id", userId).maybeSingle();
        if (!target || target.tenant_id !== me.tenantId) throw new Error("Usuário não encontrado nesta empresa.");

        await applyMemberAccess(admin, me.tenantId, userId, input);

        // Desconecta: o proximo login ja vem com as permissoes novas em todas as camadas.
        const { error: revErr } = await admin.rpc("admin_revoke_user_sessions", { p_user: userId });
        if (revErr) console.error("admin_revoke_user_sessions:", revErr.message);

        revalidatePath("/settings/team");
        return { success: true };
    } catch (error: any) {
        console.error("setMemberAccess Error:", error);
        return { success: false, error: error.message };
    }
}

// Senha forte e facil de ditar (sem 0/O, 1/l/I). Gerada no servidor com sorteio seguro.
function gerarSenha(): string {
    const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    let s = "";
    for (let i = 0; i < 12; i++) s += alfabeto[randomInt(alfabeto.length)];
    return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

/**
 * Cria o acesso de uma pessoa direto com senha (sem mandar e-mail), ja com as
 * permissoes escolhidas. Devolve a senha UMA vez pra mostrar na tela; ela nao fica
 * guardada em lugar nenhum alem do login.
 */
export async function createMemberWithPassword(formData: FormData) {
    let createdId: string | null = null;
    let email = "";
    let tenantId = "";
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    try {
        tenantId = await getTenantId({ area: "configuracoes" });
        const me = await getCurrentProfile();
        if (!me || me.role !== "admin") throw new Error("Apenas administradores criam acessos.");

        email = formData.get("email")?.toString().toLowerCase().trim() ?? "";
        const nome = formData.get("name")?.toString().trim() ?? "";
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("E-mail inválido.");
        if (!nome) throw new Error("Informe o nome da pessoa.");
        const access = parseAccess(formData.get("access"));

        // O gatilho de cadastro so coloca a pessoa nesta empresa com um convite pendente.
        await admin.from("team_invites").delete().eq("email", email).eq("tenant_id", tenantId);
        const { error: invErr } = await admin.from("team_invites").insert({ email, tenant_id: tenantId, role: "vendedor", status: "pending" });
        if (invErr) throw new Error("Erro ao preparar o acesso: " + invErr.message);

        const senha = gerarSenha();
        const { data, error } = await admin.auth.admin.createUser({
            email,
            password: senha,
            email_confirm: true,
            user_metadata: { tenant_id: tenantId, role: "vendedor", full_name: nome },
        });
        if (error || !data?.user) {
            await admin.from("team_invites").delete().eq("email", email).eq("tenant_id", tenantId);
            if (error?.message?.toLowerCase().includes("already") || (error as any)?.status === 422) {
                throw new Error("Este e-mail já tem acesso ao CRM.");
            }
            throw new Error(error?.message ?? "Erro ao criar o acesso.");
        }
        createdId = data.user.id;

        // Confere que caiu nesta empresa (nunca numa conta nova por engano).
        const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", createdId).maybeSingle();
        if (!prof || prof.tenant_id !== tenantId) throw new Error("O acesso não ficou nesta empresa.");

        if (access && (access.pipelines?.length || access.areas)) {
            await applyMemberAccess(admin, tenantId, createdId, access);
        }
        await admin.from("team_invites").delete().eq("email", email).eq("tenant_id", tenantId);

        revalidatePath("/settings/team");
        return { success: true, email, senha, nome };
    } catch (error: any) {
        // Desfaz tudo: nao sobra conta sem as permissoes certas.
        if (createdId) {
            await admin.from("profiles").delete().eq("id", createdId);
            await admin.auth.admin.deleteUser(createdId);
        }
        if (email && tenantId) await admin.from("team_invites").delete().eq("email", email).eq("tenant_id", tenantId);
        console.error("createMemberWithPassword Error:", error?.message);
        return { success: false, error: error.message };
    }
}

/** Gera uma senha nova pra uma pessoa da equipe e desconecta ela. Devolve a senha UMA vez. */
export async function resetMemberPassword(userId: string) {
    try {
        const me = await getCurrentProfile();
        if (!me || me.role !== "admin") throw new Error("Apenas administradores trocam senha de outra pessoa.");
        if (userId === me.userId) throw new Error("Pra trocar a sua senha use Meu Perfil.");
        const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
        const { data: target } = await admin.from("profiles").select("id, tenant_id, full_name").eq("id", userId).maybeSingle();
        if (!target || target.tenant_id !== me.tenantId) throw new Error("Usuário não encontrado nesta empresa.");
        const { data: u } = await admin.auth.admin.getUserById(userId);

        const senha = gerarSenha();
        const { error } = await admin.auth.admin.updateUserById(userId, { password: senha });
        if (error) throw error;
        const { error: revErr } = await admin.rpc("admin_revoke_user_sessions", { p_user: userId });
        if (revErr) console.error("admin_revoke_user_sessions:", revErr.message);

        return { success: true, email: u?.user?.email ?? "", senha, nome: target.full_name ?? "" };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}
