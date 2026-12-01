'use client';

import { useState, useEffect, useRef } from 'react';
import { Loader2, ArrowUpRight, ArrowDownLeft, Clock, Search, Mail, Plus, RefreshCw, Trash2, Download, MailOpen } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { getEmailSent, getEmailInbox, getEmailAccounts, deleteEmailMessage, markEmailRead, getEmailUnreadCount, getEmailBody } from '@/app/actions-email';
import { EmailComposer } from '@/components/email/EmailComposer';
import { EmailStats } from '@/components/email/EmailStats';
import { emailBodyDoc, emailDate } from '@/lib/email-body-doc';
import { EmailSubNav } from './accounts/page';

type Tab = 'all' | 'unread' | 'inbox' | 'sent';
const TABS: { key: Tab; label: string }[] = [
    { key: 'all', label: 'Todos' },
    { key: 'unread', label: 'Não lidos' },
    { key: 'inbox', label: 'Recebidos' },
    { key: 'sent', label: 'Enviados' },
];
// Busca e-mails novos sozinho enquanto a tela esta aberta.
const AUTO_SYNC_MS = 2 * 60 * 1000;

// Sincroniza pela rota, que nao entra na fila das server actions.
async function sincronizar(accountId?: string): Promise<any> {
    try {
        const r = await fetch('/api/emails/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId }) });
        return await r.json();
    } catch (e: any) {
        return { success: false, error: e?.message || 'Falha de conexão.' };
    }
}

const isUnread = (msg: any) => msg?.direction === 'inbound' && !msg?.read_at;

export default function EmailInboxPage() {
    const confirm = useConfirm();
    const [inboxMessages, setInboxMessages] = useState<any[]>([]);
    const [unreadMessages, setUnreadMessages] = useState<any[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [sentMessages, setSentMessages] = useState<any[]>([]);
    const [accounts, setAccounts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [selectedMessage, setSelectedMessage] = useState<any>(null);
    const [showComposer, setShowComposer] = useState(false);
    const [composerDefaultTo, setComposerDefaultTo] = useState('');
    const [composerLead, setComposerLead] = useState<{ coldLeadId?: string; dealId?: string }>({});
    const [search, setSearch] = useState('');
    const [filterAccount, setFilterAccount] = useState('');
    const [viewTab, setViewTab] = useState<Tab>('all');
    const syncingRef = useRef(false);
    const fetchRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {});

    const fetchData = async (quiet = false) => {
        if (!quiet) setLoading(true);
        const account_id = filterAccount || undefined;
        const [inboxRes, unreadRes, countRes, sentRes, accRes] = await Promise.all([
            getEmailInbox({ search, account_id }),
            getEmailInbox({ search, account_id, unread: true }),
            getEmailUnreadCount(account_id),
            getEmailSent({ search, account_id }),
            getEmailAccounts(),
        ]);
        if (inboxRes.success && inboxRes.data) setInboxMessages(inboxRes.data);
        if (unreadRes.success && unreadRes.data) setUnreadMessages(unreadRes.data);
        if (countRes.success) setUnreadCount(countRes.count);
        if (sentRes.success && sentRes.data) setSentMessages(sentRes.data);
        if (accRes.success && accRes.data) setAccounts(accRes.data);
        if (!quiet) setLoading(false);
    };

    fetchRef.current = fetchData;
    useEffect(() => { fetchData(); }, [search, filterAccount]);

    // Sincroniza em silencio ao abrir a tela e a cada 2 minutos.
    useEffect(() => {
        const silentSync = async () => {
            if (syncingRef.current || document.hidden) return;
            syncingRef.current = true;
            try {
                const res = await sincronizar();
                if (res.success) {
                    if ((res.data?.totalNew || 0) > 0) toast.success(res.message);
                    fetchRef.current(true);
                }
            } catch { /* silencioso */ }
            syncingRef.current = false;
        };
        silentSync();
        const t = setInterval(silentSync, AUTO_SYNC_MS);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get('compose') === 'true') {
            const toStr = params.get('to');
            if (toStr) setComposerDefaultTo(decodeURIComponent(toStr));
            // Veio de um lead (Cold Call ou lead normal): o e-mail ja abre com os dados dele.
            setComposerLead({ coldLeadId: params.get('cold_lead') || undefined, dealId: params.get('deal') || undefined });
            setShowComposer(true);
            window.history.replaceState(null, '', '/emails');
        }
    }, []);

    const handleSync = async () => {
        if (syncingRef.current) return;
        syncingRef.current = true;
        setSyncing(true);
        toast.info('Sincronizando e-mails...');
        const res = await sincronizar(filterAccount || undefined);
        if (res.success) {
            toast.success(res.message || 'Sincronização concluída!');
            if (res.data?.errors?.length) {
                res.data.errors.forEach((err: string) => toast.warning(err));
            }
            fetchData();
        } else {
            toast.error(res.error || 'Erro na sincronização.');
        }
        setSyncing(false);
        syncingRef.current = false;
    };

    // Atualiza o "lido" na tela na hora, sem esperar o servidor.
    const applyRead = (id: string, read: boolean) => {
        const readAt = read ? new Date().toISOString() : null;
        const patch = (list: any[]) => list.map(m => (m.id === id ? { ...m, read_at: readAt } : m));
        setInboxMessages(patch);
        setSelectedMessage((cur: any) => (cur?.id === id ? { ...cur, read_at: readAt } : cur));
        setUnreadMessages(list => {
            if (read) return list.filter(m => m.id !== id);
            const msg = inboxMessages.find(m => m.id === id);
            return msg && !list.some(m => m.id === id) ? [{ ...msg, read_at: null }, ...list] : list;
        });
        setUnreadCount(c => Math.max(0, c + (read ? -1 : 1)));
    };

    const openMessage = async (msg: any) => {
        setSelectedMessage(msg);
        getEmailBody(msg.id).then(r => {
            if (r.success && r.data) setSelectedMessage((cur: any) => (cur?.id === msg.id ? { ...cur, ...r.data, _corpo: true } : cur));
            else setSelectedMessage((cur: any) => (cur?.id === msg.id ? { ...cur, _corpo: true } : cur));
        });
        if (isUnread(msg)) {
            applyRead(msg.id, true);
            const res = await markEmailRead(msg.id, true);
            if (!res.success) { applyRead(msg.id, false); toast.error(res.error || 'Erro ao marcar como lido.'); }
        }
    };

    const markUnread = async (msg: any) => {
        applyRead(msg.id, false);
        setSelectedMessage(null);
        const res = await markEmailRead(msg.id, false);
        if (!res.success) { applyRead(msg.id, true); toast.error(res.error || 'Erro ao marcar como não lido.'); }
    };

    const handleDelete = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        const ok = await confirm({
            title: "Excluir e-mail?",
            description: "Esta acao e irreversivel.",
            tone: "danger",
            confirmText: "Excluir",
        });
        if (!ok) return;
        const res = await deleteEmailMessage(id);
        if (res.success) {
            toast.success('E-mail excluído.');
            if (selectedMessage?.id === id) setSelectedMessage(null);
            fetchData();
        } else {
            toast.error(res.error || 'Erro ao excluir.');
        }
    };

    const statusConfig: Record<string, { label: string; color: string }> = {
        sent: { label: 'Enviado', color: 'bg-emerald-100 text-emerald-700' },
        delivered: { label: 'Entregue', color: 'bg-blue-100 text-blue-700' },
        failed: { label: 'Falhou', color: 'bg-red-100 text-red-700' },
        sending: { label: 'Enviando', color: 'bg-amber-100 text-amber-700' },
        queued: { label: 'Na Fila', color: 'bg-slate-100 text-slate-600' },
        received: { label: 'Recebido', color: 'bg-indigo-100 text-indigo-700' },
        draft: { label: 'Rascunho', color: 'bg-slate-100 text-slate-500' },
        synced: { label: 'Sincronizado', color: 'bg-cyan-100 text-cyan-700' },
    };

    // Lista da aba, da mais nova pra mais antiga pela data real do e-mail.
    let displayMessages: any[] = [];
    if (viewTab === 'all') displayMessages = [...inboxMessages, ...sentMessages];
    else if (viewTab === 'unread') displayMessages = [...unreadMessages];
    else if (viewTab === 'inbox') displayMessages = [...inboxMessages];
    else displayMessages = [...sentMessages];

    displayMessages.sort((a, b) => new Date(emailDate(b)).getTime() - new Date(emailDate(a)).getTime());

    const emptyText = viewTab === 'unread' ? 'Nenhum e-mail não lido.' : 'Nenhum e-mail encontrado.';

    return (
        <div className="flex flex-col h-screen bg-slate-50">
            <EmailSubNav />

            <div className="flex-1 flex flex-col min-h-0 px-4 md:px-8 py-6 max-w-[1440px] mx-auto w-full">
                {/* Header */}
                <div className="flex items-center justify-between mb-6 shrink-0">
                    <div>
                        <h1 className="text-2xl font-bold text-slate-800">E-mails</h1>
                        <p className="text-sm text-slate-500 mt-1">Todos os e-mails enviados e recebidos.</p>
                    </div>
                    <div className="flex items-center gap-3">
                        <button
                            onClick={handleSync}
                            disabled={syncing}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50"
                        >
                            {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                            {syncing ? 'Sincronizando...' : 'Sincronizar'}
                        </button>
                        <button onClick={() => fetchData()} aria-label="Atualizar lista" className="flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors">
                            <RefreshCw className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => setShowComposer(true)}
                            className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-md shadow-blue-200 transition-all"
                        >
                            <Plus className="w-4 h-4" /> Novo E-mail
                        </button>
                    </div>
                </div>

                <EmailStats atualizar={sentMessages.length} />

                {/* Filters + Tab */}
                <div className="flex flex-wrap items-center gap-3 mb-4 shrink-0">
                    <div className="flex items-center bg-white border border-slate-200 rounded-lg overflow-hidden">
                        {TABS.map(tab => (
                            <button
                                key={tab.key}
                                onClick={() => setViewTab(tab.key)}
                                aria-pressed={viewTab === tab.key}
                                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold transition-colors ${viewTab === tab.key ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
                            >
                                {tab.label}
                                {tab.key === 'unread' && unreadCount > 0 && (
                                    <span className={`min-w-[18px] px-1.5 rounded-full text-[10px] leading-[18px] text-center ${viewTab === 'unread' ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'}`}>
                                        {unreadCount > 99 ? '99+' : unreadCount}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                    <div className="relative flex-1 max-w-sm">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                        <input
                            type="text"
                            aria-label="Buscar e-mails"
                            className="w-full h-10 rounded-lg border border-slate-200 bg-white pl-10 pr-4 text-sm placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            placeholder="Buscar por assunto ou remetente..."
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                        />
                    </div>
                    {accounts.length > 1 && (
                        <select
                            aria-label="Filtrar por conta"
                            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700"
                            value={filterAccount}
                            onChange={e => setFilterAccount(e.target.value)}
                        >
                            <option value="">Todas as contas</option>
                            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                    )}
                </div>

                {/* Content */}
                <div className="flex-1 flex flex-col md:flex-row min-h-0 gap-4">
                    {/* Message List */}
                    <div className={`${selectedMessage ? 'md:w-[36%] lg:w-[32%] md:shrink-0 hidden md:flex' : 'w-full flex'} flex-col min-h-0 bg-white rounded-xl border border-slate-200 overflow-hidden transition-all`}>
                        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                            {loading ? (
                                <div className="flex items-center justify-center py-20">
                                    <Loader2 className="w-6 h-6 animate-spin text-slate-300" />
                                </div>
                            ) : displayMessages.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-20 text-center">
                                    <Mail className="w-12 h-12 text-slate-300 mb-3" />
                                    <p className="text-sm text-slate-600">{emptyText}</p>
                                    {viewTab !== 'unread' && (
                                        <div className="flex items-center gap-3 mt-4">
                                            <button onClick={handleSync} className="text-sm text-blue-600 font-semibold hover:text-blue-800">
                                                Sincronizar caixa de entrada →
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                displayMessages.map(msg => {
                                    const unread = isUnread(msg);
                                    const selected = selectedMessage?.id === msg.id;
                                    return (
                                        <div
                                            key={msg.id}
                                            className={`group relative flex items-start gap-3 transition-colors ${selected ? 'bg-blue-50' : unread ? 'bg-sky-50/50 hover:bg-slate-50' : 'hover:bg-slate-50'}`}
                                        >
                                            {unread && <span className="absolute left-1.5 top-1/2 -translate-y-1/2 h-2 w-2 rounded-full bg-blue-600" aria-hidden="true" />}
                                            <button
                                                type="button"
                                                onClick={() => openMessage(msg)}
                                                aria-current={selected ? 'true' : undefined}
                                                aria-label={unread ? `Não lido: ${msg.subject || 'sem assunto'}` : undefined}
                                                className="flex-1 min-w-0 text-left px-4 py-3 pr-10"
                                            >
                                                <div className="flex items-center justify-between mb-1">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        {msg.direction === 'outbound' ? (
                                                            <ArrowUpRight className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                                        ) : (
                                                            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                                        )}
                                                        <span className={`text-sm truncate ${unread || selected ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'}`}>
                                                            {msg.direction === 'outbound'
                                                                ? (Array.isArray(msg.to_emails) ? msg.to_emails.join(', ') : msg.to_emails)
                                                                : (msg.from_name || msg.from_email)
                                                            }
                                                        </span>
                                                    </div>
                                                    <span className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full font-bold ${statusConfig[msg.status]?.color || 'bg-slate-100 text-slate-600'}`}>
                                                        {statusConfig[msg.status]?.label || msg.status}
                                                    </span>
                                                    {msg.direction === 'outbound' && (msg.replied_at || msg.opened_at) && (
                                                        <span className={`shrink-0 ml-1 text-[10px] px-2 py-0.5 rounded-full font-bold ${msg.replied_at ? 'bg-emerald-100 text-emerald-700' : 'bg-violet-100 text-violet-700'}`}
                                                            title={msg.replied_at ? 'Respondido' : `Aberto ${msg.aberturas || 1}x`}>
                                                            {msg.replied_at ? 'Respondido' : 'Aberto'}
                                                        </span>
                                                    )}
                                                </div>
                                                <p className={`text-sm truncate ${unread ? 'text-slate-900 font-bold' : 'text-slate-700 font-medium'}`}>{msg.subject || '(Sem assunto)'}</p>
                                                <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500">
                                                    <Clock className="w-3 h-3" />
                                                    {new Date(emailDate(msg)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                                    {msg.email_accounts && (
                                                        <span className="ml-auto text-[10px] text-slate-500">via {msg.email_accounts.name}</span>
                                                    )}
                                                </div>
                                            </button>
                                            <button
                                                onClick={(e) => handleDelete(e, msg.id)}
                                                aria-label="Excluir e-mail"
                                                className="absolute right-2 top-2 p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100 focus:opacity-100 shrink-0"
                                                title="Excluir e-mail"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    {/* Detail Panel */}
                    {selectedMessage && (
                        <div className="w-full md:flex-1 md:min-w-0 bg-white rounded-xl border border-slate-200 flex flex-col min-h-0 overflow-hidden animate-in slide-in-from-right-4 duration-200 ease-out">
                            <div className="px-6 py-4 border-b border-slate-100 shrink-0">
                                <div className="flex items-start justify-between gap-3 mb-2">
                                    <h2 className="text-lg font-bold text-slate-800 min-w-0 break-words">{selectedMessage.subject || '(Sem assunto)'}</h2>
                                    <div className="flex items-center gap-1 shrink-0">
                                        {selectedMessage.direction === 'inbound' && (
                                            <button
                                                onClick={() => markUnread(selectedMessage)}
                                                aria-label="Marcar como não lido"
                                                className="flex items-center justify-center h-9 w-9 rounded-md text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                                title="Marcar como não lido"
                                            >
                                                <MailOpen className="w-4 h-4" />
                                            </button>
                                        )}
                                        <button
                                            onClick={(e) => handleDelete(e, selectedMessage.id)}
                                            aria-label="Excluir e-mail"
                                            className="flex items-center justify-center h-9 w-9 rounded-md text-slate-500 hover:text-red-500 hover:bg-red-50 transition-colors"
                                            title="Excluir"
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                        <button onClick={() => setSelectedMessage(null)} className="text-xs text-slate-600 hover:text-slate-800 font-semibold px-2 py-1">
                                            Fechar ×
                                        </button>
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                    <span><strong className="text-slate-700">De:</strong> {selectedMessage.from_name || selectedMessage.from_email}{selectedMessage.from_name && selectedMessage.from_email && selectedMessage.from_name !== selectedMessage.from_email ? ` <${selectedMessage.from_email}>` : ''}</span>
                                    <span><strong className="text-slate-700">Para:</strong> {Array.isArray(selectedMessage.to_emails) ? selectedMessage.to_emails.join(', ') : selectedMessage.to_emails}</span>
                                    <span>{new Date(emailDate(selectedMessage)).toLocaleString('pt-BR')}</span>
                                </div>
                            </div>
                            <div className="flex-1 min-h-0">
                                {selectedMessage._corpo ? (
                                    <iframe
                                        key={selectedMessage.id}
                                        title="Conteúdo do e-mail"
                                        sandbox=""
                                        srcDoc={emailBodyDoc(selectedMessage)}
                                        className="w-full h-full border-0 block"
                                    />
                                ) : (
                                    <div className="flex items-center justify-center gap-2 h-full text-sm text-slate-500">
                                        <Loader2 className="w-4 h-4 animate-spin" /> Carregando o e-mail...
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <EmailComposer
                isOpen={showComposer}
                onClose={() => { setShowComposer(false); setComposerDefaultTo(''); setComposerLead({}); }}
                onSent={() => fetchData()}
                defaultTo={composerDefaultTo}
                coldLeadId={composerLead.coldLeadId}
                dealId={composerLead.dealId}
            />
        </div>
    );
}
