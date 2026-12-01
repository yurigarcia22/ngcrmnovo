'use client';

// Painel dos Mapas de Oportunidades: a esteira do estudo (do pedido ao e-mail respondido),
// o que esta pronto pra enviar, o que precisa do Yuri, a evolucao e a tabela completa.
// Cores do Grupo NG (azul-marinho e coral, as mesmas do PDF) sobre as superficies do CRM.

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
    AlertTriangle, CheckCircle2, ChevronRight, Clock, Eye, FileCheck2, FileText, Inbox, Loader2,
    Mail, MailCheck, Plus, Reply, Search, Send, Trash2, XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { buscarLeadsMapa, excluirMapa, getPainelMapas, pedirMapa, usarMapaNoLead } from '@/app/actions-mapa';
import { EmailComposer } from '@/components/email/EmailComposer';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useConfirm } from '@/components/ui/confirm-dialog';

const NAVY = '#1c2a5c';
const CORAL = '#e4604e';
const CORAL_WASH = '#fdebe7';

type Linha = {
    id: string; leadId: string; empresa: string; cidade: string | null; decisor: string | null;
    status: string; progresso: number; etapa: string | null; pontuacao: number | null; statusAuditoria: string | null;
    noLead: boolean; temPdf: boolean; atual: boolean; segundos: number | null; custoLista: number | null;
    criadoEm: string; concluidoEm: string | null;
    email: { enviadoEm: string; abertoEm: string | null; respondidoEm: string | null } | null;
};

const PERIODOS: [number, string][] = [[30, '30 dias'], [90, '90 dias'], [365, '12 meses']];

const ESTEIRA: { k: string; rotulo: string; Icone: any; ajuda: string }[] = [
    { k: 'pedidos', rotulo: 'Pedidos', Icone: FileText, ajuda: 'Mapas pedidos no período' },
    { k: 'prontos', rotulo: 'Prontos', Icone: FileCheck2, ajuda: 'Pesquisados, auditados e com PDF' },
    { k: 'noLead', rotulo: 'No lead', Icone: CheckCircle2, ajuda: 'Aprovados e anexados ao lead' },
    { k: 'enviados', rotulo: 'Enviados', Icone: Send, ajuda: 'E-mail com o Mapa enviado' },
    { k: 'abertos', rotulo: 'Abertos', Icone: Eye, ajuda: 'O decisor abriu o e-mail (aproximado)' },
    { k: 'respondidos', rotulo: 'Respondidos', Icone: Reply, ajuda: 'O decisor respondeu o e-mail' },
];

const dataCurta = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const pct = (x: number | null | undefined) => (x == null ? 'Sem dados' : `${Math.round(x * 100)}%`);

function situacao(l: Linha) {
    if (l.status === 'na_fila') return { rotulo: 'Na fila', Icone: Clock, cls: 'bg-slate-100 text-slate-700' };
    if (l.status === 'processando') return { rotulo: `Gerando ${l.progresso}%`, Icone: Loader2, cls: 'bg-blue-50 text-blue-700', gira: true };
    if (l.status === 'pronto' && l.noLead) return { rotulo: 'Pronto', Icone: CheckCircle2, cls: 'bg-emerald-50 text-emerald-700' };
    if (l.status === 'pronto') return { rotulo: 'Revisar', Icone: AlertTriangle, cls: 'bg-amber-50 text-amber-800' };
    if (l.status === 'bloqueado') return { rotulo: 'Bloqueado', Icone: XCircle, cls: 'bg-rose-50 text-rose-700' };
    return { rotulo: 'Erro', Icone: XCircle, cls: 'bg-rose-50 text-rose-700' };
}

function Chip({ l }: { l: Linha }) {
    const s = situacao(l);
    return (
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${s.cls}`}>
            <s.Icone className={`w-3.5 h-3.5 ${s.gira ? 'animate-spin' : ''}`} aria-hidden="true" /> {s.rotulo}
        </span>
    );
}

function ChipEmail({ l }: { l: Linha }) {
    if (!l.email) return <span className="text-xs text-slate-400">Não enviado</span>;
    const e = l.email;
    const s = e.respondidoEm
        ? { rotulo: 'Respondido', Icone: Reply, cls: 'bg-emerald-50 text-emerald-700', quando: e.respondidoEm }
        : e.abertoEm ? { rotulo: 'Aberto', Icone: Eye, cls: 'bg-violet-50 text-violet-700', quando: e.abertoEm }
            : { rotulo: 'Enviado', Icone: Send, cls: 'bg-slate-100 text-slate-700', quando: e.enviadoEm };
    return (
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${s.cls}`} title={`${s.rotulo} em ${dataCurta(s.quando)}`}>
            <s.Icone className="w-3.5 h-3.5" aria-hidden="true" /> {s.rotulo}
        </span>
    );
}

function Nota({ v }: { v: number | null }) {
    if (v == null) return <span className="text-xs text-slate-400">Sem nota</span>;
    const cor = v >= 80 ? 'bg-emerald-500' : v >= 60 ? 'bg-amber-500' : 'bg-rose-500';
    return (
        <span className="inline-flex items-center gap-2" aria-label={`Nota ${v} de 100`}>
            <span className="text-sm font-bold text-[#1c2a5c] tabular-nums w-7 text-right">{v}</span>
            <span className="h-1.5 w-14 rounded-full bg-slate-100 overflow-hidden"><span className={`block h-full rounded-full ${cor}`} style={{ width: `${v}%` }} /></span>
        </span>
    );
}

/* ---------------------------------------------------------------- grafico (uma serie, area) */
function GraficoEvolucao({ serie }: { serie: { dia: string; total: number; noDia: number }[] }) {
    const caixa = useRef<HTMLDivElement>(null);
    const [larg, setLarg] = useState(600);
    const [foco, setFoco] = useState<number | null>(null);
    useEffect(() => {
        if (!caixa.current) return;
        const ro = new ResizeObserver(([e]) => setLarg(Math.max(280, Math.round(e.contentRect.width))));
        ro.observe(caixa.current);
        return () => ro.disconnect();
    }, []);
    const alt = 200, esq = 36, dir = 44, topo = 14, base = 26;
    const max = Math.max(4, ...serie.map(s => s.total));
    const passo = Math.ceil(max / 4);
    const teto = passo * 4;
    const x = (i: number) => esq + (serie.length <= 1 ? 0 : (i / (serie.length - 1)) * (larg - esq - dir));
    const y = (v: number) => topo + (1 - v / teto) * (alt - topo - base);
    const linha = serie.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.total).toFixed(1)}`).join(' ');
    const area = `${linha} L${x(serie.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
    const ult = serie.length - 1;
    const dd = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
    const marcas = [0, Math.floor(ult / 2), ult];

    const mover = (ev: React.PointerEvent<SVGSVGElement>) => {
        const r = ev.currentTarget.getBoundingClientRect();
        const rel = Math.min(Math.max(ev.clientX - r.left - esq, 0), larg - esq - dir);
        setFoco(Math.round((rel / (larg - esq - dir)) * ult));
    };
    const f = foco != null ? serie[foco] : null;

    return (
        <div ref={caixa} className="relative">
            <svg width={larg} height={alt} role="img" aria-label={`Mapas concluídos acumulados: ${serie[ult]?.total ?? 0} no período`}
                onPointerMove={mover} onPointerLeave={() => setFoco(null)} className="block touch-none">
                {[0, 1, 2, 3, 4].map(k => (
                    <g key={k}>
                        <line x1={esq} x2={larg - dir} y1={y(passo * k)} y2={y(passo * k)} stroke="#eef0f4" strokeWidth={1} />
                        <text x={esq - 8} y={y(passo * k) + 4} textAnchor="end" fontSize={11} fill="#64748b" style={{ fontVariantNumeric: 'tabular-nums' }}>{passo * k}</text>
                    </g>
                ))}
                {marcas.map(i => (
                    <text key={i} x={x(i)} y={alt - 6} textAnchor={i === 0 ? 'start' : i === ult ? 'end' : 'middle'} fontSize={11} fill="#64748b">{dd(serie[i].dia)}</text>
                ))}
                <path d={area} fill={CORAL} opacity={0.1} />
                <path d={linha} fill="none" stroke={CORAL} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                <circle cx={x(ult)} cy={y(serie[ult].total)} r={4.5} fill={CORAL} stroke="#fff" strokeWidth={2} />
                <text x={x(ult) + 8} y={y(serie[ult].total) + 4} fontSize={12} fontWeight={700} fill={NAVY}>{serie[ult].total}</text>
                {f && (
                    <g>
                        <line x1={x(foco!)} x2={x(foco!)} y1={topo} y2={y(0)} stroke="#cbd5e1" strokeWidth={1} />
                        <circle cx={x(foco!)} cy={y(f.total)} r={5} fill={CORAL} stroke="#fff" strokeWidth={2} />
                    </g>
                )}
            </svg>
            {f && (
                <div className="pointer-events-none absolute top-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm"
                    style={{ left: Math.min(Math.max(x(foco!) - 70, 0), larg - 150), width: 150 }}>
                    <div className="font-semibold text-slate-900">{dd(f.dia)}</div>
                    <div className="text-slate-700">{f.total} concluídos no total</div>
                    <div className="text-slate-500">{f.noDia ? `${f.noDia} neste dia` : 'nenhum neste dia'}</div>
                </div>
            )}
            <table className="sr-only">
                <caption>Mapas concluídos acumulados por dia</caption>
                <thead><tr><th>Dia</th><th>No dia</th><th>Acumulado</th></tr></thead>
                <tbody>{serie.filter(s => s.noDia).map(s => <tr key={s.dia}><td>{dd(s.dia)}</td><td>{s.noDia}</td><td>{s.total}</td></tr>)}</tbody>
            </table>
        </div>
    );
}

/* ---------------------------------------------------------------- novo Mapa (busca de lead) */
function NovoMapa({ aberto, fechar, pronto }: { aberto: boolean; fechar: () => void; pronto: () => void }) {
    const [q, setQ] = useState('');
    const [res, setRes] = useState<any[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    useEffect(() => { if (!aberto) { setQ(''); setRes([]); } }, [aberto]);
    useEffect(() => {
        if (q.trim().length < 2) { setRes([]); return; }
        const t = setTimeout(() => buscarLeadsMapa(q).then(r => r.success && setRes(r.data || [])), 300);
        return () => clearTimeout(t);
    }, [q]);
    const gerar = async (id: string) => {
        setBusy(id);
        const r: any = await pedirMapa(id);
        setBusy(null);
        if (!r?.success) { toast.error(r?.error || 'Não consegui pedir o Mapa.'); return; }
        toast.success(r.existente ? 'Esse lead já tem um Mapa sendo gerado.' : 'Mapa pedido. Acompanhe na esteira.');
        fechar(); pronto();
    };
    return (
        <Dialog open={aberto} onOpenChange={o => !o && fechar()}>
            <DialogContent className="max-w-lg">
                <DialogTitle className="text-[#1c2a5c]">Novo Mapa</DialogTitle>
                <p className="text-sm text-slate-600 -mt-2">Escolha o escritório do Cold Call. A pesquisa roda no seu PC, pela sua assinatura do Claude.</p>
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input autoFocus value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar escritório no Cold Call"
                        placeholder="Nome do escritório" className="w-full h-10 rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#e4604e]" />
                </div>
                <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {res.map(l => (
                        <li key={l.id} className="flex items-center gap-3 py-2.5">
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-semibold text-slate-900">{l.nome}</div>
                                <div className="text-xs text-slate-500">{[l.cidade, l.decisor && `decisor ${l.decisor}`].filter(Boolean).join(', ') || 'sem cidade no CRM'}</div>
                            </div>
                            <button onClick={() => gerar(l.id)} disabled={!!busy || !l.cidade} title={l.cidade ? '' : 'Preencha a cidade do lead antes'}
                                className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-bold text-white bg-[#e4604e] hover:bg-[#cf4f3e] disabled:opacity-40">
                                {busy === l.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Gerar
                            </button>
                        </li>
                    ))}
                    {q.trim().length >= 2 && res.length === 0 && <li className="py-6 text-center text-sm text-slate-500">Nenhum lead do Cold Call com esse nome.</li>}
                </ul>
            </DialogContent>
        </Dialog>
    );
}

/* ---------------------------------------------------------------- pagina */
export default function PainelMapasPage() {
    const confirm = useConfirm();
    const [dias, setDias] = useState(30);
    const [busca, setBusca] = useState('');
    const [d, setD] = useState<any>(null);
    const [erro, setErro] = useState('');
    const [novo, setNovo] = useState(false);
    const [composerLead, setComposerLead] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState<string | null>(null);

    const carregar = async () => {
        const r = await getPainelMapas(dias);
        if (r.success) { setD(r.data); setErro(''); } else setErro(r.error || 'Não consegui carregar os Mapas.');
    };
    useEffect(() => { carregar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dias]);
    const temAtivo = (d?.agora?.length || 0) > 0;
    useEffect(() => {
        const t = setInterval(carregar, temAtivo ? 5000 : 30000);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [temAtivo, dias]);

    const filtra = (ls: Linha[]) => {
        const q = busca.trim().toLowerCase();
        return q ? ls.filter(l => `${l.empresa} ${l.cidade || ''}`.toLowerCase().includes(q)) : ls;
    };
    const linhas: Linha[] = useMemo(() => filtra(d?.linhas || []), [d, busca]); // eslint-disable-line react-hooks/exhaustive-deps

    const mandarEmail = async (l: Linha) => {
        if (!l.noLead) {
            const ok = await confirm({
                title: 'Usar este Mapa no e-mail?',
                description: `A auditoria deu ${l.pontuacao ?? '?'}/100. Abra o PDF e revise antes. Se estiver bom, ele passa a ser o Mapa deste lead e vai anexado no e-mail.`,
                confirmText: 'Usar e abrir o e-mail',
            });
            if (!ok) return;
            setOcupado(l.id);
            const u = await usarMapaNoLead(l.id);
            setOcupado(null);
            if (!u.success) { toast.error(u.error || 'Não consegui pôr o Mapa no lead.'); return; }
        }
        setComposerLead(l.leadId);
    };

    const excluir = async (l: Linha) => {
        const ok = await confirm({
            title: `Excluir o Mapa da ${l.empresa}?`,
            description: l.noLead
                ? 'O PDF sai do CRM e deixa de ir anexado no e-mail deste lead. O lead continua no Cold Call.'
                : 'O PDF sai do CRM. O lead continua no Cold Call.',
            tone: 'danger',
            confirmText: 'Excluir Mapa',
        });
        if (!ok) return;
        setOcupado(l.id);
        const r = await excluirMapa(l.id);
        setOcupado(null);
        if (!r.success) { toast.error(r.error || 'Não consegui excluir o Mapa.'); return; }
        toast.success('Mapa excluído.');
        carregar();
    };

    if (erro && !d) {
        return <div className="max-w-6xl mx-auto p-6"><p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{erro}</p></div>;
    }

    const esteira = d?.esteira || {};
    const paraEnviar: Linha[] = filtra(d?.paraEnviar || []);
    const atencao: Linha[] = filtra(d?.atencao || []);
    const agora: Linha[] = d?.agora || [];
    const dz = d?.desempenho || {};

    return (
        <div className={`max-w-[1280px] mx-auto px-4 sm:px-6 py-6 space-y-5 transition-opacity ${d ? '' : 'opacity-60'}`}>
            {/* Cabecalho e filtros (valem pra pagina inteira) */}
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold" style={{ color: NAVY }}>Mapas de Oportunidades</h1>
                    <p className="text-sm text-slate-600 mt-1">Do pedido ao e-mail respondido, cada estudo que o Grupo NG manda pros escritórios.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                        <input value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar escritório"
                            placeholder="Buscar escritório" className="h-10 w-56 rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#e4604e]" />
                    </div>
                    <div role="group" aria-label="Período" className="flex h-10 items-center rounded-lg border border-slate-200 bg-white p-1">
                        {PERIODOS.map(([v, r]) => (
                            <button key={v} onClick={() => setDias(v)} aria-pressed={dias === v}
                                className={`h-8 px-3 rounded-md text-xs font-bold transition-colors ${dias === v ? 'text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                                style={dias === v ? { background: NAVY } : undefined}>{r}</button>
                        ))}
                    </div>
                    <button onClick={() => setNovo(true)} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-bold text-white shadow-sm hover:brightness-95" style={{ background: CORAL }}>
                        <Plus className="w-4 h-4" /> Novo Mapa
                    </button>
                </div>
            </header>

            {/* Esteira: o caminho do Mapa ate a resposta */}
            <section aria-label="Esteira dos Mapas" className="rounded-2xl border border-slate-200 bg-white">
                <ol className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                    {ESTEIRA.map((e, i) => {
                        const v = esteira[e.k] ?? 0;
                        const anterior = i ? esteira[ESTEIRA[i - 1].k] ?? 0 : null;
                        const conv = anterior ? Math.round((v / anterior) * 100) : null;
                        const legenda = i === 0 ? `nos últimos ${PERIODOS.find(p => p[0] === dias)?.[1]}`
                            : conv == null ? `nenhum em ${ESTEIRA[i - 1].rotulo.toLowerCase()} ainda` : `${conv}% da etapa anterior`;
                        const larg = esteira.pedidos ? (v / esteira.pedidos) * 100 : 0;
                        return (
                            <li key={e.k} className={`relative px-5 py-4 ${i ? 'lg:border-l border-slate-100' : ''}`} title={e.ajuda}>
                                {i > 0 && (
                                    <span aria-hidden="true" className="hidden lg:flex absolute -left-3 top-1/2 -translate-y-1/2 h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white">
                                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                                    </span>
                                )}
                                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-600">
                                    <e.Icone className="w-4 h-4" style={{ color: CORAL }} aria-hidden="true" /> {e.rotulo}
                                </div>
                                <div className="mt-1 text-4xl font-bold" style={{ color: NAVY }}>{d ? v : '…'}</div>
                                <div className="mt-2 h-1.5 rounded-full" style={{ background: CORAL_WASH }}>
                                    <div className="h-full rounded-full transition-all duration-500" style={{ width: `${larg}%`, background: CORAL }} />
                                </div>
                                <div className="mt-1.5 text-xs text-slate-500">{legenda}</div>
                            </li>
                        );
                    })}
                </ol>
                {agora.length > 0 && (
                    <div className="border-t border-slate-100 px-5 py-3">
                        <div className="text-xs font-semibold text-slate-600 mb-2">Gerando agora, no seu PC</div>
                        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {agora.map(l => (
                                <li key={l.id}>
                                    <Link href={`/mapas/${l.id}`} className="block rounded-xl bg-slate-50 px-3 py-2.5 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e4604e]">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-sm font-semibold text-slate-900">{l.empresa}</span>
                                            <span className="text-sm font-bold" style={{ color: NAVY }}>{l.status === 'na_fila' ? 'na fila' : `${l.progresso}%`}</span>
                                        </div>
                                        <div className="mt-1.5 h-1.5 rounded-full bg-white overflow-hidden">
                                            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${l.progresso}%`, background: CORAL }} />
                                        </div>
                                        <div className="mt-1 truncate text-xs text-slate-500">{l.etapa || 'Esperando o gerador'}</div>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </section>

            {/* O que fazer agora */}
            <div className="grid gap-5 lg:grid-cols-3">
                <section aria-labelledby="enviar" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white">
                    <div className="flex items-center justify-between px-5 pt-4 pb-2">
                        <h2 id="enviar" className="flex items-center gap-2 font-bold" style={{ color: NAVY }}><MailCheck className="w-5 h-5" style={{ color: CORAL }} /> Prontos pra enviar</h2>
                        <span className="text-xs text-slate-500">{paraEnviar.length} {paraEnviar.length === 1 ? 'Mapa' : 'Mapas'}</span>
                    </div>
                    {paraEnviar.length === 0 ? (
                        <p className="px-5 pb-5 text-sm text-slate-500">Nenhum Mapa esperando envio. Gere um pelo botão do lead ou em Novo Mapa.</p>
                    ) : (
                        <ul className="divide-y divide-slate-100">
                            {paraEnviar.map(l => (
                                <li key={l.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate font-semibold text-slate-900">{l.empresa}</div>
                                        <div className="text-xs text-slate-500">{[l.cidade, l.decisor && `para ${l.decisor}`, `pronto em ${dataCurta(l.concluidoEm)}`].filter(Boolean).join(', ')}</div>
                                    </div>
                                    <Nota v={l.pontuacao} />
                                    <Link href={`/mapas/${l.id}`} className="h-9 inline-flex items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Ver PDF</Link>
                                    <button onClick={() => mandarEmail(l)} className="h-9 inline-flex items-center gap-1.5 rounded-lg px-4 text-sm font-bold text-white hover:brightness-110" style={{ background: NAVY }}>
                                        <Mail className="w-4 h-4" /> Mandar e-mail
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                <section aria-labelledby="atencao" className="rounded-2xl border border-slate-200 bg-white">
                    <div className="flex items-center justify-between px-5 pt-4 pb-2">
                        <h2 id="atencao" className="flex items-center gap-2 font-bold" style={{ color: NAVY }}><AlertTriangle className="w-5 h-5 text-amber-600" /> Precisa de você</h2>
                        <span className="text-xs text-slate-500">{atencao.length}</span>
                    </div>
                    {atencao.length === 0 ? (
                        <p className="px-5 pb-5 text-sm text-slate-500">Nada pendente.</p>
                    ) : (
                        <ul className="divide-y divide-slate-100">
                            {atencao.map(l => {
                                const motivo = l.status === 'pronto' ? `Nota ${l.pontuacao ?? '?'}: revise o PDF antes de usar`
                                    : l.status === 'bloqueado' ? 'Bloqueado: a auditoria achou falha crítica' : 'Travou no meio: gere de novo';
                                return (
                                    <li key={l.id}>
                                        <Link href={`/mapas/${l.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                                            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${l.status === 'pronto' ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'}`}>
                                                {l.status === 'pronto' ? <AlertTriangle className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-semibold text-slate-900">{l.empresa}</span>
                                                <span className="block truncate text-xs text-slate-500">{motivo}</span>
                                            </span>
                                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            </div>

            {/* Evolucao e desempenho */}
            <div className="grid gap-5 lg:grid-cols-3">
                <section aria-labelledby="evolucao" className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 min-w-0">
                    <h2 id="evolucao" className="font-bold" style={{ color: NAVY }}>Mapas concluídos</h2>
                    <p className="text-xs text-slate-500 mb-3">Total acumulado no período. Passe o mouse pra ver cada dia.</p>
                    {d?.serie?.length ? <GraficoEvolucao serie={d.serie} /> : <div className="h-[200px]" />}
                </section>
                <section aria-labelledby="desempenho" className="rounded-2xl border border-slate-200 bg-white p-5">
                    <h2 id="desempenho" className="font-bold" style={{ color: NAVY }}>Desempenho</h2>
                    <dl className="mt-3 space-y-4">
                        <div>
                            <dt className="text-xs text-slate-500">Nota média do auditor</dt>
                            <dd className="text-3xl font-bold" style={{ color: NAVY }}>{dz.notaMedia == null ? 'Sem dados' : <>{Math.round(dz.notaMedia)}<span className="text-base text-slate-400 font-semibold">/100</span></>}</dd>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div><dt className="text-xs text-slate-500">Abertura</dt><dd className="text-xl font-bold text-slate-900">{pct(dz.taxaAbertura)}</dd></div>
                            <div><dt className="text-xs text-slate-500">Resposta</dt><dd className="text-xl font-bold text-slate-900">{pct(dz.taxaResposta)}</dd></div>
                            <div><dt className="text-xs text-slate-500">Tempo por Mapa</dt><dd className="text-xl font-bold text-slate-900">{dz.minutosMedio == null ? 'Sem dados' : `${dz.minutosMedio.toFixed(1).replace('.', ',')} min`}</dd></div>
                            <div><dt className="text-xs text-slate-500">Preço de lista</dt><dd className="text-xl font-bold text-slate-900">{dz.custoListaMedio == null ? 'Sem dados' : `US$ ${dz.custoListaMedio.toFixed(2).replace('.', ',')}`}</dd></div>
                        </div>
                        <p className="text-[11px] leading-snug text-slate-500">O preço de lista é só referência: os Mapas rodam pela sua assinatura do Claude, sem cobrança por uso. A abertura é aproximada.</p>
                    </dl>
                </section>
            </div>

            {/* Todos os Mapas */}
            <section aria-labelledby="todos" className="rounded-2xl border border-slate-200 bg-white">
                <div className="flex items-center justify-between px-5 pt-4 pb-3">
                    <h2 id="todos" className="flex items-center gap-2 font-bold" style={{ color: NAVY }}><Inbox className="w-5 h-5" style={{ color: CORAL }} /> Todos os Mapas</h2>
                    <span className="text-xs text-slate-500">{linhas.length}</span>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-y border-slate-100 bg-slate-50/70 text-left text-xs text-slate-500">
                                <th className="px-5 py-2 font-semibold">Escritório</th>
                                <th className="px-3 py-2 font-semibold">Situação</th>
                                <th className="px-3 py-2 font-semibold">Nota</th>
                                <th className="px-3 py-2 font-semibold">E-mail</th>
                                <th className="px-3 py-2 font-semibold">Pedido em</th>
                                <th className="px-5 py-2 font-semibold text-right">Ações</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {linhas.map(l => (
                                <tr key={l.id} className={l.atual ? '' : 'opacity-60'}>
                                    <td className="px-5 py-3 max-w-[280px]">
                                        <div className="truncate font-semibold text-slate-900">{l.empresa}</div>
                                        <div className="truncate text-xs text-slate-500">{l.cidade || 'sem cidade'}{l.atual ? '' : ', versão anterior'}</div>
                                    </td>
                                    <td className="px-3 py-3"><Chip l={l} /></td>
                                    <td className="px-3 py-3"><Nota v={l.pontuacao} /></td>
                                    <td className="px-3 py-3"><ChipEmail l={l} /></td>
                                    <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">{dataCurta(l.criadoEm)}</td>
                                    <td className="px-5 py-3">
                                        <div className="flex justify-end gap-2">
                                            <Link href={`/mapas/${l.id}`} className="h-8 inline-flex items-center rounded-md border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">Abrir</Link>
                                            {l.status === 'pronto' && l.atual && (
                                                <button onClick={() => mandarEmail(l)} disabled={ocupado === l.id}
                                                    className="h-8 inline-flex items-center gap-1 rounded-md px-3 text-xs font-bold text-white hover:brightness-110 disabled:opacity-50" style={{ background: NAVY }}>
                                                    <Mail className="w-3.5 h-3.5" /> {l.email ? 'Mandar de novo' : 'Mandar e-mail'}
                                                </button>
                                            )}
                                            {l.status !== 'processando' && (
                                                <button onClick={() => excluir(l)} disabled={ocupado === l.id} aria-label={`Excluir o Mapa da ${l.empresa}`} title="Excluir Mapa"
                                                    className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50">
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                            {linhas.length === 0 && (
                                <tr><td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500">
                                    {busca ? 'Nenhum Mapa com esse nome no período.' : 'Nenhum Mapa no período. Peça o primeiro em Novo Mapa.'}
                                </td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </section>

            <NovoMapa aberto={novo} fechar={() => setNovo(false)} pronto={carregar} />
            {composerLead && (
                <EmailComposer isOpen={!!composerLead} onClose={() => setComposerLead(null)} coldLeadId={composerLead}
                    onSent={() => { setComposerLead(null); carregar(); }} />
            )}
        </div>
    );
}
