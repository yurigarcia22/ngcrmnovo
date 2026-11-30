"use client";

// Mostra o acesso criado (ou a senha nova) UMA vez, com a mensagem pronta pro WhatsApp.
// A senha nao fica guardada em lugar nenhum alem do login: se fechar, so gerando outra.

import { useState } from "react";
import { KeyRound, Copy, Check, AlertTriangle } from "lucide-react";
import { toast } from "@/lib/toast";

const CRM_URL = "https://crm.grupong.online";

export type Credentials = { email: string; senha: string; nome?: string; novaSenha?: boolean };

export function credentialsMessage(c: Credentials) {
    const primeiroNome = (c.nome || "").split(" ")[0];
    return [
        `${primeiroNome ? `Oi, ${primeiroNome}! ` : ""}${c.novaSenha ? "Sua senha nova do CRM:" : "Seu acesso ao CRM:"}`,
        `Link: ${CRM_URL}`,
        `E-mail: ${c.email}`,
        `Senha: ${c.senha}`,
    ].join("\n");
}

export function CredentialsModal({ cred, onClose }: { cred: Credentials; onClose: () => void }) {
    const [copiado, setCopiado] = useState<"msg" | "senha" | null>(null);

    async function copiar(texto: string, qual: "msg" | "senha") {
        try {
            await navigator.clipboard.writeText(texto);
        } catch {
            const ta = document.createElement("textarea");
            ta.value = texto;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
        }
        setCopiado(qual);
        toast.success(qual === "msg" ? "Mensagem copiada. É só colar no WhatsApp." : "Senha copiada.");
        setTimeout(() => setCopiado(null), 2000);
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="cred-title" className="w-full max-w-md rounded-2xl bg-white shadow-xl">
                <div className="px-6 pt-5 pb-4 border-b border-slate-200">
                    <h2 id="cred-title" className="text-lg font-bold text-slate-900 flex items-center gap-2">
                        <KeyRound size={18} className="text-emerald-600" />
                        {cred.novaSenha ? "Senha nova gerada" : "Acesso criado"}
                    </h2>
                    {cred.nome && <p className="text-xs text-slate-500 mt-0.5">{cred.nome}</p>}
                </div>

                <div className="px-6 py-5 space-y-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm">
                        <div className="flex justify-between gap-3"><span className="text-slate-500">Link</span><span className="font-medium text-slate-800">{CRM_URL.replace("https://", "")}</span></div>
                        <div className="flex justify-between gap-3"><span className="text-slate-500">E-mail</span><span className="font-medium text-slate-800 break-all text-right">{cred.email}</span></div>
                        <div className="flex justify-between items-center gap-3">
                            <span className="text-slate-500">Senha</span>
                            <span className="flex items-center gap-2">
                                <code className="font-mono text-base font-bold text-slate-900 tracking-wide">{cred.senha}</code>
                                <button type="button" onClick={() => copiar(cred.senha, "senha")} className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200" aria-label="Copiar senha">
                                    {copiado === "senha" ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                                </button>
                            </span>
                        </div>
                    </div>

                    <p className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        Copie agora: a senha não fica salva. Se perder, é só gerar outra no ícone de chave da pessoa, na Equipe.
                        {cred.novaSenha && " A pessoa foi desconectada e entra com a senha nova."}
                    </p>
                </div>

                <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
                    <button type="button" onClick={() => copiar(credentialsMessage(cred), "msg")} className="px-4 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-semibold inline-flex items-center gap-2 hover:bg-emerald-100">
                        {copiado === "msg" ? <Check size={14} /> : <Copy size={14} />} Copiar mensagem pro WhatsApp
                    </button>
                    <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold">Concluir</button>
                </div>
            </div>
        </div>
    );
}
