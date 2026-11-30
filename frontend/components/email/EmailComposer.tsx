'use client';

import { useState, useEffect, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X, Send, Paperclip, ChevronDown, ChevronUp, FileText, Loader2, Building2, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { sendEmail, getEmailAccounts, getEmailTemplates, getEmailComposeContext } from '@/app/actions-email';
import { extractVariables } from '@/lib/email-template-renderer';
import type { TemplateContext } from '@/lib/email-template-renderer';

interface EmailComposerProps {
    isOpen: boolean;
    onClose: () => void;
    onSent?: () => void;
    // Pre-fill context
    defaultTo?: string;
    defaultSubject?: string;
    leadId?: string;
    contactId?: string;
    opportunityId?: string;
    templateContext?: TemplateContext;
    /** Lead de origem: preenche destinatario e variaveis do template. */
    coldLeadId?: string;
    dealId?: string;
}

type Anexo = { filename: string; contentType: string; size: number; base64: string };

const MAX_ANEXOS_BYTES = 20 * 1024 * 1024;
// Ultimo template escolhido a partir de um lead: abre ja aplicado na proxima vez.
const LS_ULTIMO_TEMPLATE = 'crm-email-ultimo-template';
const FALA_DE_ANEXO = /\banexo\b|\banexad[oa]\b|\bPDF\b/i;
// Variavel sem valor vira [[nome]] no texto, pra ninguem mandar "Olá, , tudo bem?".
const FALTA = /\[\[(\w+)\]\]/g;

const VAR_LABEL: Record<string, string> = {
    decisor: 'decisor',
    intermediario: 'intermediário',
    empresa: 'empresa',
    quando_conversamos: 'quando conversamos',
    nome: 'nome',
    primeiro_nome: 'primeiro nome',
};

function preencher(texto: string, ctx: TemplateContext) {
    return texto.replace(/\{\{(\w+)\}\}/g, (_m, v) => {
        const val = ctx[v];
        return val !== undefined && val !== '' ? val : `[[${v}]]`;
    });
}

function escolherTemplate(lista: any[]) {
    let ultimo = '';
    try { ultimo = localStorage.getItem(LS_ULTIMO_TEMPLATE) || ''; } catch { /* sem localStorage */ }
    return lista.find(t => t.id === ultimo) || lista.find(t => /^e-?mail 01/i.test(t.name || '')) || null;
}

// "E-mail 01 · A" e "E-mail 01 · B" sao variacoes do mesmo e-mail: viram botoes lado a lado.
function prefixoVariacao(nome: string) {
    const i = nome.lastIndexOf(' · ');
    return i > 0 ? nome.slice(0, i) : '';
}

function tamanho(b: number) {
    return b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

function lerBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
    });
}

export function EmailComposer({
    isOpen,
    onClose,
    onSent,
    defaultTo,
    defaultSubject,
    leadId,
    contactId,
    opportunityId,
    templateContext,
    coldLeadId,
    dealId,
}: EmailComposerProps) {
    const [accounts, setAccounts] = useState<any[]>([]);
    const [templates, setTemplates] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [sending, setSending] = useState(false);
    const [showCcBcc, setShowCcBcc] = useState(false);
    const [showTemplates, setShowTemplates] = useState(false);
    const [ctx, setCtx] = useState<TemplateContext>({});
    const [leadInfo, setLeadInfo] = useState<{ empresaCompleta: string; leadId?: string; opportunityId?: string; contactId?: string } | null>(null);
    const [anexos, setAnexos] = useState<Anexo[]>([]);
    const [semAnexoOk, setSemAnexoOk] = useState(false);
    // Mapa de Oportunidades guardado no lead: entra anexado sozinho (o servidor baixa do Storage).
    const [mapaLead, setMapaLead] = useState<{ path: string; arquivo: string; tamanho: number } | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const [form, setForm] = useState({
        account_id: '',
        to: defaultTo || '',
        cc: '',
        bcc: '',
        subject: defaultSubject || '',
        body_html: '',
        template_id: '',
    });

    useEffect(() => {
        if (isOpen) {
            setAnexos([]);
            setSemAnexoOk(false);
            setMapaLead(null);
            setLeadInfo(null);
            setCtx(templateContext || {});
            setForm(prev => ({
                ...prev,
                to: defaultTo || '',
                subject: defaultSubject || '',
                body_html: '',
                template_id: '',
            }));
            loadData();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, coldLeadId, dealId]);

    const loadData = async () => {
        setLoading(true);
        const [accRes, tplRes, ctxRes] = await Promise.all([
            getEmailAccounts(),
            getEmailTemplates(),
            coldLeadId || dealId ? getEmailComposeContext({ coldLeadId, dealId }) : Promise.resolve(null),
        ]);
        if (accRes.success && accRes.data) {
            setAccounts(accRes.data);
            const defaultAcc = accRes.data.find((a: any) => a.is_default) || accRes.data[0];
            if (defaultAcc) setForm(prev => ({ ...prev, account_id: defaultAcc.id }));
        }
        const lista: any[] = tplRes.success && tplRes.data ? tplRes.data : [];
        setTemplates(lista);
        let contexto: TemplateContext = templateContext || {};
        if (ctxRes) {
            if (ctxRes.success && ctxRes.data) {
                const d = ctxRes.data;
                contexto = { ...contexto, ...d.context };
                setCtx(contexto);
                setLeadInfo({ empresaCompleta: d.empresaCompleta, leadId: d.leadId, opportunityId: d.opportunityId, contactId: d.contactId });
                if (d.to) setForm(prev => ({ ...prev, to: prev.to || d.to }));
                setMapaLead(d.mapa || null);
                // Veio de um lead: a caixa abre com o e-mail pronto.
                const tpl = escolherTemplate(lista);
                if (tpl) aplicar(tpl, contexto, true);
            } else {
                toast.error(ctxRes.error || 'Não consegui ler os dados do lead.');
            }
        }
        setLoading(false);
    };

    const aplicar = (template: any, c: TemplateContext, automatico = false) => {
        const subject = preencher(template.subject || '', c);
        const bodyHtml = preencher(template.body_html || '', c);
        setForm(prev => ({ ...prev, subject, body_html: bodyHtml, template_id: template.id }));
        setShowTemplates(false);
        setSemAnexoOk(false);
        const faltando = Array.from(new Set(extractVariables(`${template.subject} ${template.body_html}`)
            .filter(v => c[v] === undefined || c[v] === '')));
        if (faltando.length) {
            toast.warning(`Falta preencher: ${faltando.map(v => VAR_LABEL[v] || v).join(', ')}`, {
                description: 'Troque o que está entre [[ ]] no texto ou preencha no lead.',
            });
        } else if (!automatico) {
            toast.success(`Template "${template.name}" aplicado!`);
        }
    };

    const applyTemplate = (template: any) => {
        aplicar(template, ctx);
        if (leadInfo) {
            try { localStorage.setItem(LS_ULTIMO_TEMPLATE, template.id); } catch { /* sem localStorage */ }
        }
    };

    const addFiles = async (files: FileList | null) => {
        if (!files?.length) return;
        const novos: Anexo[] = [];
        for (const f of Array.from(files)) {
            try {
                novos.push({ filename: f.name, contentType: f.type || 'application/octet-stream', size: f.size, base64: await lerBase64(f) });
            } catch {
                toast.error(`Não consegui ler ${f.name}`);
            }
        }
        setAnexos(prev => {
            const todos = [...prev, ...novos];
            const total = todos.reduce((n, a) => n + a.size, 0);
            if (total > MAX_ANEXOS_BYTES) {
                toast.error('Os anexos passam de 20 MB.');
                return prev;
            }
            return todos;
        });
        if (fileRef.current) fileRef.current.value = '';
    };

    const handleSend = async () => {
        if (!form.account_id) return toast.error('Selecione uma conta de e-mail.');
        if (!form.to.trim()) return toast.error('Informe o destinatário.');
        if (!form.subject.trim()) return toast.error('Informe o assunto.');
        if (!form.body_html.trim()) return toast.error('Escreva o corpo do e-mail.');
        const pendentes = Array.from(new Set([...`${form.subject} ${form.body_html}`.matchAll(FALTA)].map(m => m[1])));
        if (pendentes.length) {
            return toast.error(`Ainda falta preencher: ${pendentes.map(v => VAR_LABEL[v] || v).join(', ')}`);
        }
        if (FALA_DE_ANEXO.test(form.body_html) && anexos.length === 0 && !mapaLead && !semAnexoOk) {
            setSemAnexoOk(true);
            return toast.warning('O texto fala de anexo, mas nenhum arquivo foi anexado.', {
                description: 'Anexe o PDF ou clique em Enviar de novo pra mandar assim mesmo.',
            });
        }

        setSending(true);
        const toEmails = form.to.split(/[,;]/).map(e => e.trim()).filter(Boolean);
        const ccEmails = form.cc ? form.cc.split(/[,;]/).map(e => e.trim()).filter(Boolean) : [];
        const bccEmails = form.bcc ? form.bcc.split(/[,;]/).map(e => e.trim()).filter(Boolean) : [];

        const res = await sendEmail({
            account_id: form.account_id,
            to_emails: toEmails,
            cc_emails: ccEmails,
            bcc_emails: bccEmails,
            subject: form.subject,
            body_html: form.body_html,
            template_id: form.template_id || undefined,
            lead_id: leadId || leadInfo?.leadId,
            contact_id: contactId || leadInfo?.contactId,
            opportunity_id: opportunityId || leadInfo?.opportunityId,
            attachments: anexos.map(a => ({ filename: a.filename, contentType: a.contentType, base64: a.base64 })),
            mapa_path: mapaLead?.path,
        });

        setSending(false);

        if (res.success) {
            toast.success('E-mail enviado com sucesso!');
            setForm({ account_id: form.account_id, to: '', cc: '', bcc: '', subject: '', body_html: '', template_id: '' });
            setAnexos([]);
            onSent?.();
            onClose();
        } else {
            toast.error(res.error || 'Erro ao enviar e-mail.');
        }
    };

    if (!isOpen) return null;

    const conta = accounts.find(a => a.id === form.account_id);
    const atual = templates.find(t => t.id === form.template_id);
    const prefixo = atual ? prefixoVariacao(atual.name || '') : '';
    const variacoes = prefixo
        ? templates.filter(t => prefixoVariacao(t.name || '') === prefixo).sort((a, b) => String(a.name).localeCompare(String(b.name)))
        : [];
    const faltaAnexo = FALA_DE_ANEXO.test(form.body_html) && anexos.length === 0 && !mapaLead;

    const chips = [
        ctx.decisor && `Decisor: ${ctx.decisor}`,
        ctx.intermediario && `Intermediário: ${ctx.intermediario}`,
        ctx.quando_conversamos && `Conversamos ${ctx.quando_conversamos}`,
    ].filter(Boolean) as string[];

    return (
        <DialogPrimitive.Root open={isOpen} onOpenChange={o => { if (!o && !sending) onClose(); }}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-sm" />
            <DialogPrimitive.Content
                aria-describedby={undefined}
                onInteractOutside={e => e.preventDefault()}
                className="fixed z-[60] inset-x-0 bottom-0 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 bg-white rounded-t-xl sm:rounded-xl shadow-2xl w-full sm:w-[calc(100%-2rem)] max-w-3xl max-h-[92vh] flex flex-col focus:outline-none"
            >
                {/* Header */}
                <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-t-xl shrink-0">
                    <div className="flex items-center gap-2">
                        <Send className="w-4 h-4 text-white/80" />
                        <DialogPrimitive.Title className="text-sm font-bold text-white">Novo E-mail</DialogPrimitive.Title>
                    </div>
                    <button onClick={onClose} aria-label="Fechar" className="p-1 rounded-md text-white/70 hover:text-white hover:bg-white/20 transition-colors">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-20">
                        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
                    </div>
                ) : (
                    <>
                      <div className="flex-1 min-h-0 overflow-y-auto">
                        {/* Lead de origem */}
                        {leadInfo && (
                            <div className="mx-5 mt-3 rounded-lg border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs text-slate-700">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                                    <Building2 className="w-3.5 h-3.5 text-blue-600" />
                                    <span className="truncate" title={leadInfo.empresaCompleta}>{ctx.empresa || leadInfo.empresaCompleta}</span>
                                </div>
                                {chips.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                        {chips.map(c => <span key={c} className="px-2 py-0.5 rounded-full bg-white border border-blue-100">{c}</span>)}
                                    </div>
                                ) : (
                                    <p className="mt-1 text-amber-700">Sem decisor e intermediário no lead. Preencha lá pra o template sair completo.</p>
                                )}
                            </div>
                        )}

                        {/* Fields */}
                        <div className="px-5 pt-3 space-y-2.5 text-sm">
                            {/* Account selector */}
                            <div className="flex items-center gap-2 py-1">
                                <span className="text-xs font-bold text-slate-500 uppercase w-14">De:</span>
                                <select
                                    aria-label="Conta de envio"
                                    className="flex-1 h-8 rounded-md border-0 bg-slate-50 px-3 text-sm focus:ring-2 focus:ring-blue-500"
                                    value={form.account_id}
                                    onChange={e => setForm({ ...form, account_id: e.target.value })}
                                >
                                    {accounts.map(a => (
                                        <option key={a.id} value={a.id}>{a.name} ({a.email})</option>
                                    ))}
                                </select>
                            </div>

                            {/* To */}
                            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                                <span className="text-xs font-bold text-slate-500 uppercase w-14">Para:</span>
                                <input
                                    type="text"
                                    aria-label="Destinatário"
                                    className="flex-1 h-8 bg-transparent outline-none text-sm text-slate-800 placeholder:text-slate-400"
                                    value={form.to}
                                    onChange={e => setForm({ ...form, to: e.target.value })}
                                    placeholder="email@exemplo.com (separe múltiplos com vírgula)"
                                />
                                <button
                                    onClick={() => setShowCcBcc(!showCcBcc)}
                                    className="text-xs text-blue-600 hover:text-blue-800 font-semibold"
                                >
                                    {showCcBcc ? <ChevronUp className="w-4 h-4" /> : 'Cc/Bcc'}
                                </button>
                            </div>

                            {/* Cc/Bcc */}
                            {showCcBcc && (
                                <>
                                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                                        <span className="text-xs font-bold text-slate-500 uppercase w-14">Cc:</span>
                                        <input type="text" aria-label="Cópia" className="flex-1 h-8 bg-transparent outline-none text-sm" value={form.cc} onChange={e => setForm({ ...form, cc: e.target.value })} placeholder="Cópia (opcional)" />
                                    </div>
                                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                                        <span className="text-xs font-bold text-slate-500 uppercase w-14">Bcc:</span>
                                        <input type="text" aria-label="Cópia oculta" className="flex-1 h-8 bg-transparent outline-none text-sm" value={form.bcc} onChange={e => setForm({ ...form, bcc: e.target.value })} placeholder="Cópia oculta (opcional)" />
                                    </div>
                                </>
                            )}

                            {/* Subject */}
                            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                                <span className="text-xs font-bold text-slate-500 uppercase w-14">Assunto:</span>
                                <input
                                    type="text"
                                    aria-label="Assunto"
                                    className="flex-1 h-8 bg-transparent outline-none text-sm font-semibold text-slate-800 placeholder:text-slate-400 placeholder:font-normal"
                                    value={form.subject}
                                    onChange={e => setForm({ ...form, subject: e.target.value })}
                                    placeholder="Assunto do e-mail"
                                />
                            </div>
                        </div>

                        {/* Template bar */}
                        <div className="px-5 py-2 flex items-center gap-2">
                            <button
                                onClick={() => setShowTemplates(!showTemplates)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${showTemplates ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                            >
                                <FileText className="w-3.5 h-3.5" />
                                {atual && !variacoes.length ? <span className="max-w-[220px] truncate">{atual.name}</span> : 'Templates'}
                                <ChevronDown className={`w-3 h-3 transition-transform ${showTemplates ? 'rotate-180' : ''}`} />
                            </button>
                            {variacoes.length > 0 && (
                                <div className="flex items-center gap-1 min-w-0 overflow-x-auto" role="group" aria-label="Variações do e-mail">
                                    <span className="text-xs text-slate-500 shrink-0">{prefixo}:</span>
                                    {variacoes.map(t => {
                                        const nomeCurto = String(t.name).slice(prefixo.length + 3) || t.name;
                                        const ativo = t.id === form.template_id;
                                        return (
                                            <button
                                                key={t.id}
                                                onClick={() => applyTemplate(t)}
                                                aria-pressed={ativo}
                                                title={t.name}
                                                className={`shrink-0 min-w-[32px] px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${ativo ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                                            >
                                                {nomeCurto}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Templates dropdown */}
                        {showTemplates && (
                            <div className="mx-5 mb-2 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-100">
                                {templates.length === 0 ? (
                                    <div className="p-4 text-center text-xs text-slate-500">Nenhum template disponível.</div>
                                ) : (
                                    templates.map(t => (
                                        <button
                                            key={t.id}
                                            onClick={() => applyTemplate(t)}
                                            className="w-full flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-white transition-colors text-left"
                                        >
                                            <div className="min-w-0">
                                                <span className="text-sm font-semibold text-slate-800">{t.name}</span>
                                                <span className="block text-xs text-slate-500 truncate">{preencher(t.subject || '', ctx)}</span>
                                            </div>
                                            <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-bold">{t.category}</span>
                                        </button>
                                    ))
                                )}
                            </div>
                        )}

                        {/* Body */}
                        <div className="flex-1 px-5 pb-2 min-h-0">
                            <textarea
                                aria-label="Texto do e-mail"
                                className="w-full min-h-[240px] max-h-[420px] resize-y bg-white border border-slate-200 rounded-lg p-4 text-sm leading-relaxed text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 placeholder:text-slate-400"
                                value={form.body_html}
                                onChange={e => setForm({ ...form, body_html: e.target.value })}
                                placeholder="Escreva sua mensagem... (a assinatura entra sozinha no final)"
                            />
                            {/\[\[\w+\]\]/.test(`${form.subject} ${form.body_html}`) && (
                                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-amber-700">
                                    <AlertTriangle className="w-3.5 h-3.5" /> Troque o que está entre [[ ]] antes de enviar.
                                </p>
                            )}
                        </div>

                        {/* Assinatura da conta escolhida */}
                        {conta?.signature_html && (
                            <div className="px-5 pb-2">
                                <p className="text-[11px] font-semibold text-slate-500 mb-1">Assinatura (entra sozinha no final)</p>
                                <iframe
                                    title="Assinatura"
                                    // Sem allow-scripts: nada da assinatura roda. O same-origin so deixa medir a altura.
                                    sandbox="allow-same-origin"
                                    scrolling="no"
                                    onLoad={e => {
                                        const f = e.currentTarget;
                                        try {
                                            const corpo = f.contentDocument?.body;
                                            const h = corpo ? Math.ceil(corpo.getBoundingClientRect().bottom + 6) : 0;
                                            if (h > 20) f.style.height = `${Math.min(h, 260)}px`;
                                        } catch { /* fica na altura padrao */ }
                                    }}
                                    srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>html,body{overflow:hidden}body{margin:6px 8px;zoom:.6;font-family:Arial,sans-serif}img{max-width:100%;height:auto}</style></head><body>${conta.signature_html}</body></html>`}
                                    className="w-full h-[130px] rounded-md border border-slate-100 bg-white"
                                />
                            </div>
                        )}

                        {/* Anexos */}
                        {(anexos.length > 0 || mapaLead) && (
                            <div className="px-5 pb-2 flex flex-wrap gap-2">
                                {mapaLead && (
                                    <span className="inline-flex items-center gap-1.5 max-w-full rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-slate-700">
                                        <Paperclip className="w-3 h-3 shrink-0 text-blue-600" />
                                        <span className="truncate max-w-[260px]" title={mapaLead.arquivo}>{mapaLead.arquivo}</span>
                                        <span className="text-blue-700 shrink-0 font-semibold">Mapa do lead</span>
                                        {mapaLead.tamanho > 0 && <span className="text-slate-500 shrink-0">{tamanho(mapaLead.tamanho)}</span>}
                                        <button onClick={() => setMapaLead(null)} aria-label="Tirar o Mapa do e-mail" className="text-slate-400 hover:text-red-500">
                                            <X className="w-3 h-3" />
                                        </button>
                                    </span>
                                )}
                                {anexos.map((a, i) => (
                                    <span key={`${a.filename}-${i}`} className="inline-flex items-center gap-1.5 max-w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700">
                                        <Paperclip className="w-3 h-3 shrink-0 text-slate-500" />
                                        <span className="truncate max-w-[260px]" title={a.filename}>{a.filename}</span>
                                        <span className="text-slate-500 shrink-0">{tamanho(a.size)}</span>
                                        <button onClick={() => setAnexos(prev => prev.filter((_, j) => j !== i))} aria-label={`Tirar anexo ${a.filename}`} className="text-slate-400 hover:text-red-500">
                                            <X className="w-3 h-3" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                      </div>

                        {/* Footer */}
                        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-100 bg-slate-50 rounded-b-xl shrink-0">
                            <div className="flex items-center gap-2">
                                <input ref={fileRef} type="file" multiple className="hidden" onChange={e => addFiles(e.target.files)} />
                                <button
                                    onClick={() => fileRef.current?.click()}
                                    className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200 rounded-md transition-colors"
                                    title="Anexar arquivo"
                                >
                                    <Paperclip className="w-4 h-4" /> Anexar
                                </button>
                                {faltaAnexo && (
                                    <span className="flex items-center gap-1 text-xs text-amber-700">
                                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> O texto fala de anexo
                                    </span>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-200 transition-colors">
                                    Cancelar
                                </button>
                                <button
                                    onClick={handleSend}
                                    disabled={sending}
                                    className="flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-md shadow-blue-200 transition-all disabled:opacity-50"
                                >
                                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                                    {sending ? 'Enviando...' : 'Enviar'}
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
