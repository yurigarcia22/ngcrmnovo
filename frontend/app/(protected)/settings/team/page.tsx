"use client";

import { useState, useEffect } from "react";
import { getMembers, inviteMember, revokeInvite, removeMember, updateMemberRole, getAccessOptions, createMemberWithPassword, resetMemberPassword } from "./actions";
import { CredentialsModal, type Credentials } from "./CredentialsModal";
import { PermissionsModal, PermissionsPicker, accessSummary, pickerFromMember, pickerToAccess, type PickerState } from "./PermissionsModal";
import { User, Plus, Mail, Shield, Clock, CheckCircle, Trash2, Users, Lock, ShieldCheck, KeyRound } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { toast } from "@/lib/toast";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/ui/page-header";

export default function TeamPage() {
    const [members, setMembers] = useState<any[]>([]);
    const [invites, setInvites] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteLoading, setInviteLoading] = useState(false);
    const [currentUser, setCurrentUser] = useState<any>(null);
    // Permissoes por pessoa: areas que a empresa tem e funis de vendas.
    const [areaOpts, setAreaOpts] = useState<{ key: string; label: string; hint: string }[]>([]);
    const [pipeOpts, setPipeOpts] = useState<{ id: number; name: string }[]>([]);
    const [permMember, setPermMember] = useState<any>(null);
    // Permissoes escolhidas na propria janela de convite (padrao: acesso total).
    const [inviteAccess, setInviteAccess] = useState<PickerState>({ pipeMode: "todos", pipes: [], areas: [] });
    // Criar com senha (padrao; o e-mail do servidor de login ainda nao esta configurado) ou convite por e-mail.
    const [inviteMode, setInviteMode] = useState<"senha" | "email">("senha");
    const [inviteName, setInviteName] = useState("");
    const [cred, setCred] = useState<Credentials | null>(null);

    const supabase = createClient();
    const confirm = useConfirm();

    useEffect(() => {
        fetchData();
        getCurrentUser();
        getAccessOptions().then((r: any) => {
            if (r?.success) { setAreaOpts(r.areas ?? []); setPipeOpts(r.pipelines ?? []); }
        });
    }, []);

    useEffect(() => {
        if (!isInviteModalOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setIsInviteModalOpen(false);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [isInviteModalOpen]);

    async function getCurrentUser() {
        const { data: { user } } = await supabase.auth.getUser();
        setCurrentUser(user);
    }

    async function fetchData() {
        setLoading(true);
        const res = await getMembers();
        if (res.success) {
            setMembers(res.profiles || []);
            setInvites(res.invites || []);
        }
        setLoading(false);
    }

    async function handleInvite(e: React.FormEvent) {
        e.preventDefault();
        if (!inviteEmail) return;

        const acc = pickerToAccess(inviteAccess, areaOpts);
        if (!acc.ok) { toast.error(acc.error); return; }

        setInviteLoading(true);
        const formData = new FormData();
        formData.append('email', inviteEmail);
        formData.append('access', JSON.stringify(acc.access));

        if (inviteMode === "senha") {
            formData.append('name', inviteName);
            const r: any = await createMemberWithPassword(formData);
            setInviteLoading(false);
            if (r.success) {
                setInviteEmail("");
                setInviteName("");
                setIsInviteModalOpen(false);
                fetchData();
                setCred({ email: r.email, senha: r.senha, nome: r.nome });
            } else {
                toast.error("Erro ao criar acesso", r.error);
            }
            return;
        }

        const res = await inviteMember(formData);
        setInviteLoading(false);

        if (res.success) {
            setInviteEmail("");
            setIsInviteModalOpen(false);
            fetchData();
            toast.success("Convite enviado com sucesso!");
        } else {
            toast.error("Erro ao enviar convite", res.error);
        }
    }

    async function handleRevoke(inviteId: string) {
        const ok = await confirm({
            title: "Cancelar convite?",
            description: "O convidado nao podera mais usar este link.",
            tone: "warning",
            confirmText: "Cancelar convite",
        });
        if (!ok) return;

        const res = await revokeInvite(inviteId);
        if (res.success) {
            fetchData();
        } else {
            toast.error("Erro ao cancelar convite", res.error);
        }
    }

    async function handleRemoveMember(userId: string) {
        const ok = await confirm({
            title: "Remover membro?",
            description: "Essa acao removera o acesso deste usuario permanentemente.",
            tone: "warning",
            confirmText: "Remover",
        });
        if (!ok) return;

        const res = await removeMember(userId);
        if (res.success) {
            fetchData();
        } else {
            toast.error("Erro ao remover membro", res.error);
        }
    }

    async function handleResetPassword(member: any) {
        const nome = member.full_name || "esta pessoa";
        const ok = await confirm({
            title: `Gerar senha nova pra ${nome}?`,
            description: "A senha atual deixa de funcionar e a pessoa é desconectada. Você vai ver a senha nova pra mandar pra ela.",
            tone: "warning",
            confirmText: "Gerar senha nova",
        });
        if (!ok) return;
        const r: any = await resetMemberPassword(member.id);
        if (r.success) setCred({ email: r.email, senha: r.senha, nome: r.nome, novaSenha: true });
        else toast.error("Erro ao gerar senha", r.error);
    }

    async function handleRoleUpdate(userId: string, newRole: 'admin' | 'vendedor') {
        const res = await updateMemberRole(userId, newRole);
        if (res.success) {
            fetchData();
        } else {
            toast.error("Erro ao atualizar funcao", res.error);
        }
    }

    return (
        <div className="mx-auto max-w-5xl px-6 py-8 sm:px-8">
            <PageHeader
                title="Minha Equipe"
                description="Gerencie os membros do seu time e convites."
                icon={<Users className="w-5 h-5" />}
                breadcrumbs={[
                    { label: "Configuracoes", href: "/settings" },
                    { label: "Minha Equipe" },
                ]}
                actions={
                    <button
                        onClick={() => { setInviteAccess(pickerFromMember(null, areaOpts)); setInviteMode("senha"); setIsInviteModalOpen(true); }}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors"
                    >
                        <Plus size={20} />
                        Adicionar pessoa
                    </button>
                }
            />

            {/* Lista de Membros */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mb-8 shadow-sm">
                <div className="p-4 border-b border-slate-200 bg-slate-50">
                    <h2 className="font-semibold flex items-center gap-2 text-slate-800">
                        <User size={18} className="text-blue-600" />
                        Membros Ativos
                    </h2>
                </div>

                {loading ? (
                    <div className="p-8 text-center text-slate-500">Carregando...</div>
                ) : members.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">Nenhum membro encontrado.</div>
                ) : (
                    <div className="divide-y divide-slate-200">
                        {members.map((member) => (
                            <div key={member.id} className="p-4 flex items-center justify-between hover:bg-slate-50 transition-colors">
                                <div className="flex items-center gap-4">
                                    <div className="w-10 h-10 bg-slate-100 rounded-full flex items-center justify-center text-lg font-bold text-slate-500 border border-slate-200">
                                        {member.full_name?.[0]?.toUpperCase() || <User size={20} />}
                                    </div>
                                    <div>
                                        <div className="font-medium flex items-center gap-2 text-slate-900">
                                            {member.full_name || "Usuário sem nome"}
                                            {currentUser?.id === member.id && (
                                                <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                                                    Você
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-sm text-slate-500">{member.email}</div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-4">
                                    {(() => {
                                        const sum = accessSummary(member, areaOpts, pipeOpts);
                                        const self = currentUser?.id === member.id;
                                        return (
                                            <button
                                                type="button"
                                                onClick={() => !self && setPermMember(member)}
                                                disabled={self}
                                                title={self ? "Você não muda as suas próprias permissões" : "Ver e mudar o que essa pessoa vê"}
                                                className={`inline-flex items-center gap-1.5 max-w-[260px] rounded-lg border px-2.5 py-1 text-xs font-medium transition ${sum.restricted ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"} disabled:opacity-60 disabled:cursor-default`}
                                            >
                                                {sum.restricted ? <Lock size={12} className="shrink-0" /> : <ShieldCheck size={12} className="shrink-0" />}
                                                <span className="truncate">{sum.text}</span>
                                                {!self && <span className="shrink-0 text-blue-600 font-semibold">· Permissões</span>}
                                            </button>
                                        );
                                    })()}
                                    <select
                                        aria-label={`Função de ${member.full_name || member.email}`}
                                        className="text-sm bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-700 outline-none focus:ring-2 focus:ring-blue-100"
                                        value={member.role || 'vendedor'}
                                        onChange={(e) => handleRoleUpdate(member.id, e.target.value as 'admin' | 'vendedor')}
                                        disabled={currentUser?.id === member.id}
                                    >
                                        <option value="vendedor">Vendedor</option>
                                        <option value="admin">Admin</option>
                                    </select>

                                    {currentUser?.id !== member.id && (
                                        <button
                                            onClick={() => handleResetPassword(member)}
                                            className="text-slate-500 hover:text-blue-600 transition-colors p-2.5"
                                            aria-label={`Gerar senha nova pra ${member.full_name || member.email}`}
                                            title="Gerar senha nova"
                                        >
                                            <KeyRound size={18} />
                                        </button>
                                    )}
                                    {currentUser?.id !== member.id && (
                                        <button
                                            onClick={() => handleRemoveMember(member.id)}
                                            className="text-slate-500 hover:text-rose-600 transition-colors p-2.5"
                                            aria-label={`Remover ${member.full_name || member.email}`}
                                            title="Remover membro"
                                        >
                                            <Trash2 size={18} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Lista de Convites */}
            {invites.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-4 border-b border-slate-200 bg-slate-50">
                        <h2 className="font-semibold flex items-center gap-2 text-slate-800">
                            <Mail size={18} className="text-amber-600" />
                            Convites Pendentes
                        </h2>
                    </div>
                    <div className="divide-y divide-slate-200">
                        {invites.map((invite) => (
                            <div key={invite.id} className="p-4 flex items-center justify-between hover:bg-slate-50 transition-colors">
                                <div className="flex items-center gap-4">
                                    <div className="w-10 h-10 bg-amber-50 rounded-full flex items-center justify-center text-amber-700 border border-amber-100">
                                        <Clock size={20} />
                                    </div>
                                    <div>
                                        <div className="font-medium text-slate-900">{invite.email}</div>
                                        <div className="text-sm text-slate-500">Convidado em {new Date(invite.created_at).toLocaleDateString()}</div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-4">
                                    <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 px-3 py-1 rounded-full">
                                        Pendente
                                    </div>
                                    <button
                                        onClick={() => handleRevoke(invite.id)}
                                        className="text-slate-500 hover:text-rose-600 transition-colors p-2.5"
                                        aria-label={`Cancelar convite de ${invite.email}`}
                                        title="Cancelar convite"
                                    >
                                        <Trash2 size={18} />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Modal de Convite */}
            {
                isInviteModalOpen && (
                    <div
                        className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4"
                        onClick={() => setIsInviteModalOpen(false)}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-label="Convidar membro"
                            onClick={(e) => e.stopPropagation()}
                            className="bg-white p-6 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto border border-slate-200 shadow-2xl"
                        >
                            <h2 className="text-xl font-bold mb-4 text-slate-800">Adicionar pessoa</h2>
                            <form onSubmit={handleInvite}>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                                    <label className={`flex items-start gap-2 rounded-lg border p-3 cursor-pointer ${inviteMode === "senha" ? "border-blue-400 bg-blue-50" : "border-slate-200"}`}>
                                        <input type="radio" className="mt-0.5" checked={inviteMode === "senha"} onChange={() => setInviteMode("senha")} />
                                        <span className="text-sm"><b>Criar acesso com senha</b><span className="block text-xs text-slate-500">O CRM gera a senha e você manda pelo WhatsApp.</span></span>
                                    </label>
                                    <label className={`flex items-start gap-2 rounded-lg border p-3 cursor-pointer ${inviteMode === "email" ? "border-blue-400 bg-blue-50" : "border-slate-200"}`}>
                                        <input type="radio" className="mt-0.5" checked={inviteMode === "email"} onChange={() => setInviteMode("email")} />
                                        <span className="text-sm"><b>Mandar convite por e-mail</b><span className="block text-xs text-slate-500">Só funciona com o e-mail de envio configurado no servidor.</span></span>
                                    </label>
                                </div>
                                {inviteMode === "senha" && (
                                    <div className="mb-4">
                                        <label htmlFor="invite-name" className="block text-sm text-slate-700 mb-1">Nome</label>
                                        <input
                                            id="invite-name"
                                            value={inviteName}
                                            onChange={(e) => setInviteName(e.target.value)}
                                            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-3 text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                                            placeholder="Nome da pessoa"
                                            required
                                        />
                                    </div>
                                )}
                                <div className="mb-4">
                                    <label htmlFor="invite-email" className="block text-sm text-slate-700 mb-1">E-mail</label>
                                    <input
                                        id="invite-email"
                                        type="email"
                                        autoFocus
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-3 text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                                        placeholder="exemplo@email.com"
                                        required
                                    />
                                </div>
                                <div className="mb-5 rounded-xl border border-slate-200 p-4">
                                    <p className="text-sm font-semibold text-slate-800 mb-0.5">O que essa pessoa vai ver</p>
                                    <p className="text-xs text-slate-500 mb-4">Já entra com essas permissões. Dá pra mudar depois em Permissões.</p>
                                    <PermissionsPicker value={inviteAccess} onChange={setInviteAccess} areaOpts={areaOpts} pipeOpts={pipeOpts} />
                                </div>
                                <div className="flex justify-end gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setIsInviteModalOpen(false)}
                                        className="px-4 py-2 text-slate-600 hover:text-slate-800 transition-colors"
                                    >
                                        Cancelar
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={inviteLoading}
                                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50 flex items-center gap-2"
                                    >
                                        {inviteLoading ? (inviteMode === "senha" ? "Criando..." : "Enviando...") : (inviteMode === "senha" ? "Criar acesso" : "Enviar convite")}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )
            }
            {cred && <CredentialsModal cred={cred} onClose={() => setCred(null)} />}
            {permMember && (
                <PermissionsModal
                    member={permMember}
                    areaOpts={areaOpts}
                    pipeOpts={pipeOpts}
                    onClose={() => setPermMember(null)}
                    onSaved={fetchData}
                />
            )}
        </div >
    );
}
