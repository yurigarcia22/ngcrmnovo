"use client";

// Decisor, intermediario e nome curto da empresa no lead normal (custom_values),
// os mesmos campos do Cold Call. Alimentam as variaveis do template de e-mail.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, Loader2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { updateDeal } from "@/app/actions";
import { nomeCurtoEmpresa } from "@/lib/email-contato";
import { EmailComposer } from "@/components/email/EmailComposer";

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function DealEmailContact({ deal }: { deal: any }) {
    const router = useRouter();
    const cv = deal.custom_values || {};
    const [base, setBase] = useState<any>(cv);
    const [decisor, setDecisor] = useState<string>(cv.responsible_name || "");
    const [decisorEmail, setDecisorEmail] = useState<string>(cv.responsible_email || "");
    const [intermediario, setIntermediario] = useState<string>(cv.intermediario_nome || "");
    const [nomeCurto, setNomeCurto] = useState<string>(cv.nome_curto || "");
    const [saving, setSaving] = useState(false);
    const [composerOpen, setComposerOpen] = useState(false);

    useEffect(() => {
        const v = deal.custom_values || {};
        setBase(v);
        setDecisor(v.responsible_name || "");
        setDecisorEmail(v.responsible_email || "");
        setIntermediario(v.intermediario_nome || "");
        setNomeCurto(v.nome_curto || "");
    }, [deal.id, deal.custom_values]);

    const sugestao = nomeCurtoEmpresa(deal.title);
    const emailContato = deal.contacts?.email || "";
    const mudou =
        decisor.trim() !== (base.responsible_name || "") ||
        decisorEmail.trim() !== (base.responsible_email || "") ||
        intermediario.trim() !== (base.intermediario_nome || "") ||
        nomeCurto.trim() !== (base.nome_curto || "");

    async function salvar(silencioso = false): Promise<boolean> {
        const email = decisorEmail.trim();
        if (email && !EMAIL_OK.test(email)) {
            toast.error("E-mail do decisor inválido");
            return false;
        }
        if (!mudou) return true;
        setSaving(true);
        const novo = {
            ...base,
            responsible_name: decisor.trim(),
            responsible_email: email,
            intermediario_nome: intermediario.trim(),
            nome_curto: nomeCurto.trim(),
        };
        const res: any = await updateDeal(deal.id, { custom_values: novo });
        setSaving(false);
        if (!res?.success) {
            toast.error("Erro ao salvar contato", { description: res?.error });
            return false;
        }
        setBase(novo);
        if (!silencioso) toast.success("Contato salvo!");
        router.refresh();
        return true;
    }

    // Abre o e-mail aqui mesmo, por cima do lead, com template e dados ja preenchidos.
    async function mandarEmail() {
        if (!(await salvar(true))) return;
        setComposerOpen(true);
    }

    const input = "w-full text-xs p-1.5 border border-slate-200 rounded bg-white text-slate-800 placeholder:text-slate-500 focus:outline-none focus:border-blue-400";

    return (
        <div className="space-y-2">
            <span className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                <UserCheck size={14} className="text-slate-500" /> Decisor e intermediário
            </span>
            <div className="space-y-1.5">
                <input className={input} aria-label="Nome do decisor" placeholder="Nome do decisor" value={decisor} onChange={e => setDecisor(e.target.value)} />
                <input className={input} type="email" aria-label="E-mail do decisor" placeholder="E-mail do decisor (vazio = e-mail do contato)" value={decisorEmail} onChange={e => setDecisorEmail(e.target.value)} />
                <input className={input} aria-label="Intermediário" placeholder="Intermediário (quem atendeu)" value={intermediario} onChange={e => setIntermediario(e.target.value)} />
                <input className={input} aria-label="Nome da empresa no e-mail" placeholder={sugestao || "Nome da empresa no e-mail"} value={nomeCurto} onChange={e => setNomeCurto(e.target.value)} />
                <p className="text-[11px] text-slate-500">Nome da empresa no e-mail. Vazio = <b className="text-slate-700">{sugestao || "título do lead"}</b></p>
            </div>
            <div className="flex gap-2">
                <button
                    onClick={() => salvar()}
                    disabled={saving || !mudou}
                    className="flex-1 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white px-2 py-1.5 rounded disabled:opacity-40"
                >
                    {saving ? <Loader2 size={12} className="inline animate-spin" /> : "Salvar"}
                </button>
                <button
                    onClick={mandarEmail}
                    disabled={saving}
                    className="flex-1 inline-flex items-center justify-center gap-1 text-xs font-bold border border-blue-200 text-blue-700 hover:bg-blue-50 px-2 py-1.5 rounded disabled:opacity-40"
                >
                    <Mail size={12} /> Mandar e-mail
                </button>
            </div>
            <EmailComposer
                isOpen={composerOpen}
                onClose={() => setComposerOpen(false)}
                dealId={deal.id}
                defaultTo={decisorEmail.trim() || emailContato}
                onSent={() => router.refresh()}
            />
        </div>
    );
}
