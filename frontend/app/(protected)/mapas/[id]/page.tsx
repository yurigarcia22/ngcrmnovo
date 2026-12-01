'use client';

// Acompanhamento de um Mapa de Oportunidades pedido no CRM: barra de progresso ao vivo,
// NG Quality Score, PDF pra revisar e o botao de mandar o e-mail com o Mapa anexado.

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, ExternalLink, Loader2, Mail, Monitor, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { excluirMapa, getMapaPedido, pedirMapa, usarMapaNoLead } from '@/app/actions-mapa';
import { EmailComposer } from '@/components/email/EmailComposer';
import { useConfirm } from '@/components/ui/confirm-dialog';

const ETAPAS = [
    { ate: 5, nome: 'Lendo o lead no CRM' },
    { ate: 55, nome: 'Pesquisa: escritório, mercado, concorrentes e empresas novas' },
    { ate: 58, nome: 'Validação automática dos dados' },
    { ate: 89, nome: 'Auditoria (NG Quality Score)' },
    { ate: 95, nome: 'Montagem do PDF' },
    { ate: 100, nome: 'Guardar no lead' },
];

const CRITERIOS: [string, string, number][] = [
    ['confiabilidade_factual', 'Confiabilidade factual', 25],
    ['personalizacao_estrategica', 'Personalização estratégica', 20],
    ['qualidade_evidencias', 'Qualidade das evidências', 15],
    ['relevancia_comercial', 'Relevância comercial', 15],
    ['qualidade_copy', 'Qualidade da copy', 10],
    ['consistencia_estrategica', 'Consistência estratégica', 10],
    ['compatibilidade_tecnica', 'Compatibilidade técnica', 5],
];

const STATUS_AUD: Record<string, { rotulo: string; cls: string }> = {
    aprovado: { rotulo: 'Aprovado', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    aprovado_com_sugestoes: { rotulo: 'Aprovado com sugestões', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    requer_revisao: { rotulo: 'Requer revisão', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    reprovado: { rotulo: 'Reprovado', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

const FINAIS = ['pronto', 'bloqueado', 'erro', 'cancelado'];

function minutos(seg?: number) {
    if (!seg) return '';
    return seg < 60 ? `${seg} s` : `${(seg / 60).toFixed(1).replace('.', ',')} min`;
}

export default function MapaPedidoPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const confirm = useConfirm();
    const [info, setInfo] = useState<any>(null);
    const [erro, setErro] = useState('');
    const [composer, setComposer] = useState(false);
    const [ocupado, setOcupado] = useState(false);
    const [agora, setAgora] = useState(Date.now());
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    const carregar = async () => {
        const r = await getMapaPedido(id);
        if (!r.success) { setErro(r.error || 'Não consegui ler o pedido.'); return; }
        setErro('');
        setInfo(r.data);
        if (FINAIS.includes(r.data!.pedido.status) && timer.current) {
            clearInterval(timer.current);
            timer.current = null;
        }
    };

    useEffect(() => {
        carregar();
        timer.current = setInterval(carregar, 3000);
        const relogio = setInterval(() => setAgora(Date.now()), 1000);
        return () => { if (timer.current) clearInterval(timer.current); clearInterval(relogio); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    if (erro) {
        return (
            <div className="max-w-3xl mx-auto p-6">
                <Link href="/mapas" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900"><ArrowLeft className="w-4 h-4" /> Mapas</Link>
                <p className="mt-6 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{erro}</p>
            </div>
        );
    }
    if (!info) {
        return <div className="flex items-center justify-center py-32 text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /></div>;
    }

    const { pedido, lead, gerador, posicao, pdfUrl, email } = info;
    const r = pedido.resultado || {};
    const pct = pedido.status === 'pronto' ? 100 : pedido.progresso || 0;
    const final = FINAIS.includes(pedido.status);
    const inicio = new Date(pedido.iniciado_em || pedido.criado_em).getTime();
    const fim = pedido.concluido_em ? new Date(pedido.concluido_em).getTime() : agora;
    const decorrido = Math.max(0, Math.round((fim - inicio) / 1000));
    const aud = STATUS_AUD[r.status] || null;
    const noLead = !!(lead?.mapaNoLead && r.mapa_crm?.path && lead.mapaNoLead === r.mapa_crm.path);

    const mandarEmail = async () => {
        if (!lead) return;
        if (!noLead) {
            const ok = await confirm({
                title: 'Usar este Mapa no e-mail?',
                description: `A auditoria deu ${r.pontuacao ?? '?'}/100 (${aud?.rotulo || r.status}). Revise o PDF antes. Se estiver bom, ele passa a ser o Mapa deste lead.`,
                confirmText: 'Usar e abrir o e-mail',
            });
            if (!ok) return;
            setOcupado(true);
            const u = await usarMapaNoLead(pedido.id);
            setOcupado(false);
            if (!u.success) { toast.error(u.error || 'Não consegui pôr o Mapa no lead.'); return; }
            await carregar();
        }
        setComposer(true);
    };

    const excluir = async () => {
        const ok = await confirm({
            title: 'Excluir este Mapa?',
            description: noLead
                ? 'O PDF sai do CRM e deixa de ir anexado no e-mail deste lead. O lead continua no Cold Call.'
                : 'O PDF sai do CRM. O lead continua no Cold Call.',
            tone: 'danger',
            confirmText: 'Excluir Mapa',
        });
        if (!ok) return;
        setOcupado(true);
        const r = await excluirMapa(pedido.id);
        setOcupado(false);
        if (!r.success) { toast.error(r.error || 'Não consegui excluir o Mapa.'); return; }
        toast.success('Mapa excluído.');
        router.push('/mapas');
    };

    const gerarDeNovo = async () => {
        if (!lead) return;
        setOcupado(true);
        const n = await pedirMapa(lead.id);
        setOcupado(false);
        if (!n.success || !n.id) { toast.error(n.error || 'Não consegui pedir o Mapa.'); return; }
        router.push(`/mapas/${n.id}`);
    };

    return (
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <Link href="/mapas" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900"><ArrowLeft className="w-4 h-4" /> Mapas</Link>
                    <h1 className="mt-1 text-xl font-bold text-slate-900 truncate">Mapa de Oportunidades · {r.empresa || lead?.nome || 'lead'}</h1>
                    <p className="text-sm text-slate-600">{r.cidade ? `${r.cidade}/${r.uf} · ` : ''}pedido em {new Date(pedido.criado_em).toLocaleString('pt-BR')}</p>
                </div>
                {final && (
                    <div className="flex flex-wrap gap-2">
                        <button onClick={excluir} disabled={ocupado} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50">
                            <Trash2 className="w-4 h-4" /> Excluir
                        </button>
                        <button onClick={gerarDeNovo} disabled={ocupado} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                            <RefreshCw className="w-4 h-4" /> Gerar de novo
                        </button>
                        {pedido.status === 'pronto' && (
                            <button onClick={mandarEmail} disabled={ocupado} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#1c2a5c] text-sm font-bold text-white hover:brightness-110 disabled:opacity-50">
                                <Mail className="w-4 h-4" /> {email ? 'Mandar de novo' : 'Mandar e-mail com o Mapa'}
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Progresso */}
            <section className="rounded-xl border border-slate-200 bg-white p-5" aria-label="Progresso do Mapa">
                <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                        <div className="text-4xl font-black text-slate-900 tabular-nums">{pct}%</div>
                        <p className="text-sm text-slate-600 mt-1">{pedido.etapa || (pedido.status === 'na_fila' ? 'Na fila' : '')}</p>
                    </div>
                    <div className="text-right text-xs text-slate-500">
                        <div>{pedido.status === 'na_fila' ? (posicao && posicao > 1 ? `${posicao}º na fila` : 'Próximo da fila') : `Tempo: ${minutos(decorrido)}`}</div>
                        <div className={`mt-1 inline-flex items-center gap-1 ${gerador.online ? 'text-emerald-700' : 'text-amber-700'}`}>
                            <Monitor className="w-3.5 h-3.5" /> Gerador no seu PC: {gerador.online ? 'ligado' : 'desligado'}
                        </div>
                    </div>
                </div>
                <div className="mt-3 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <div className={`h-full rounded-full transition-all duration-700 ${pedido.status === 'erro' ? 'bg-rose-500' : pedido.status === 'bloqueado' ? 'bg-amber-500' : 'bg-[#e4604e]'}`} style={{ width: `${pct}%` }} />
                </div>
                {!gerador.online && !final && (
                    <p className="mt-3 flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        <AlertTriangle className="w-4 h-4 shrink-0" /> O gerador roda no seu computador, pela sua assinatura do Claude. Ele liga sozinho quando o PC inicia; com o PC desligado, o pedido espera na fila.
                    </p>
                )}
                <ol className="mt-4 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                    {ETAPAS.map((e, i) => {
                        const antes = i === 0 ? 0 : ETAPAS[i - 1].ate;
                        // Ultima etapa: Mapa abaixo de 80 fica esperando a revisao, nao vai pro lead sozinho.
                        const esperando = i === ETAPAS.length - 1 && pedido.status === 'pronto' && !noLead;
                        const feito = !esperando && (pedido.status === 'pronto' || pct >= e.ate);
                        const ativo = !final && pct > antes && pct < e.ate;
                        return (
                            <li key={e.nome} className={`flex items-center gap-2 text-sm ${esperando ? 'text-amber-800' : feito ? 'text-slate-800' : ativo ? 'text-blue-700 font-semibold' : 'text-slate-400'}`}>
                                {esperando ? <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" /> : feito ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : ativo ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Circle className="w-4 h-4 shrink-0" />}
                                <span>{esperando ? 'Guardar no lead: esperando sua revisão' : e.nome}</span>
                            </li>
                        );
                    })}
                </ol>
            </section>

            {pedido.status === 'erro' && (
                <section className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
                    <h2 className="flex items-center gap-2 font-bold"><XCircle className="w-5 h-5" /> {pedido.etapa || 'Deu erro'}</h2>
                    <p className="mt-2 break-words">{pedido.erro}</p>
                    <p className="mt-2 text-rose-700">Clique em &quot;Gerar de novo&quot;. Se repetir, me mande o print.</p>
                </section>
            )}

            {(pedido.status === 'pronto' || pedido.status === 'bloqueado') && (
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
                    <div className="space-y-5 min-w-0">
                        {/* NG Quality Score */}
                        <section className="rounded-xl border border-slate-200 bg-white p-5">
                            <div className="flex items-center justify-between gap-2">
                                <h2 className="font-bold text-slate-900">NG Quality Score</h2>
                                {aud && <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${aud.cls}`}>{aud.rotulo}</span>}
                            </div>
                            <div className="mt-2 text-4xl font-black text-slate-900 tabular-nums">{r.pontuacao ?? '?'}<span className="text-lg text-slate-400 font-bold">/100</span></div>
                            {r.criterios && (
                                <ul className="mt-4 space-y-2.5">
                                    {CRITERIOS.map(([k, nome, teto]) => {
                                        const v = r.criterios[k] ?? 0;
                                        return (
                                            <li key={k}>
                                                <div className="flex justify-between text-xs text-slate-600"><span>{nome}</span><span className="font-semibold tabular-nums text-slate-800">{v}/{teto}</span></div>
                                                <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-[#e4604e]" style={{ width: `${(v / teto) * 100}%` }} /></div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                            <p className="mt-4 text-xs text-slate-500">
                                {minutos(r.totais?.segundos)} no total · {r.buscas ?? 0} buscas · {r.paginas ?? 0} páginas{r.revisoes ? ` · ${r.revisoes} revisão(ões) de texto` : ''}
                            </p>
                            {noLead && pedido.status === 'pronto' && (
                                <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-700"><CheckCircle2 className="w-4 h-4" /> Já está no lead: o &quot;Mandar e-mail&quot; do lead anexa este PDF.</p>
                            )}
                            {email && (
                                <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                                    <div className="font-semibold text-slate-900">E-mail com o Mapa</div>
                                    <ul className="mt-1.5 space-y-1">
                                        <li className="flex items-center gap-1.5"><Mail className="w-3.5 h-3.5 text-slate-500" /> Enviado em {new Date(email.enviadoEm).toLocaleString('pt-BR')} para {email.para}</li>
                                        <li className="flex items-center gap-1.5"><CheckCircle2 className={`w-3.5 h-3.5 ${email.abertoEm ? 'text-violet-600' : 'text-slate-300'}`} /> {email.abertoEm ? `Aberto em ${new Date(email.abertoEm).toLocaleString('pt-BR')}` : 'Ainda não abriu'}</li>
                                        <li className="flex items-center gap-1.5"><CheckCircle2 className={`w-3.5 h-3.5 ${email.respondidoEm ? 'text-emerald-600' : 'text-slate-300'}`} /> {email.respondidoEm ? `Respondido em ${new Date(email.respondidoEm).toLocaleString('pt-BR')}` : 'Ainda não respondeu'}</li>
                                    </ul>
                                </div>
                            )}
                        </section>

                        {(r.criticos?.length > 0) && (
                            <section className="rounded-xl border border-rose-200 bg-rose-50 p-5">
                                <h2 className="flex items-center gap-2 font-bold text-rose-800"><AlertTriangle className="w-5 h-5" /> Falhas críticas</h2>
                                <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-rose-800">{r.criticos.map((c: string) => <li key={c}>{c}</li>)}</ul>
                            </section>
                        )}

                        {r.sugestoes?.length > 0 && (
                            <section className="rounded-xl border border-slate-200 bg-white p-5">
                                <h2 className="font-bold text-slate-900">Sugestões do auditor</h2>
                                <ul className="mt-2 space-y-2 text-sm text-slate-700">
                                    {r.sugestoes.map((s: any, i: number) => (
                                        <li key={i}><span className="font-semibold text-slate-900">{s.campo}:</span> {s.sugestao}</li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        {r.lacunas?.length > 0 && (
                            <section className="rounded-xl border border-slate-200 bg-white p-5">
                                <h2 className="font-bold text-slate-900">O que não deu pra confirmar</h2>
                                <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-slate-700">{r.lacunas.map((l: string) => <li key={l}>{l}</li>)}</ul>
                            </section>
                        )}

                        {(r.concorrentes?.length > 0 || r.segmentos?.length > 0) && (
                            <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
                                {r.concorrentes?.length > 0 && <p><span className="font-semibold text-slate-900">Concorrentes:</span> {r.concorrentes.join(', ')}</p>}
                                {r.segmentos?.length > 0 && <p className="mt-1"><span className="font-semibold text-slate-900">Segmentos:</span> {r.segmentos.join(', ')}</p>}
                            </section>
                        )}
                    </div>

                    {/* PDF */}
                    <section className="rounded-xl border border-slate-200 bg-white p-3 min-w-0 lg:sticky lg:top-4 self-start">
                        {pdfUrl ? (
                            <>
                                <div className="flex items-center justify-between px-2 pb-2">
                                    <h2 className="font-bold text-slate-900 text-sm">PDF pra revisar</h2>
                                    <a href={pdfUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
                                        Abrir em tela cheia <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                </div>
                                <iframe title="Mapa de Oportunidades em PDF" src={pdfUrl} className="w-full h-[70vh] min-h-[420px] rounded-md border border-slate-100" />
                            </>
                        ) : (
                            <p className="p-6 text-sm text-slate-600">O PDF não foi gerado: a auditoria achou falha crítica. Corrija o que está na lista e gere de novo.</p>
                        )}
                    </section>
                </div>
            )}

            {lead && <EmailComposer isOpen={composer} onClose={() => setComposer(false)} coldLeadId={lead.id} onSent={() => { setComposer(false); carregar(); }} />}
        </div>
    );
}
