'use client';

// Painel da pagina de e-mails: enviados, abertos e respondidos no periodo.
// Abertura e aproximada (pixel): Gmail e Apple Mail podem abrir a imagem sozinhos e
// quem bloqueia imagem nunca conta. So entram na taxa os e-mails enviados com o pixel.

import { useEffect, useState } from 'react';
import { Send, Eye, Reply, AlertTriangle } from 'lucide-react';
import { getEmailStats } from '@/app/actions-email';

const PERIODOS = [7, 30, 90];

function pct(parte: number, total: number) {
    return total ? `${Math.round((parte / total) * 100)}%` : '–';
}

export function EmailStats({ atualizar = 0 }: { atualizar?: number }) {
    const [dias, setDias] = useState(30);
    const [d, setD] = useState<any>(null);

    useEffect(() => {
        let vivo = true;
        getEmailStats(dias).then(r => { if (vivo && r.success) setD(r.data); });
        return () => { vivo = false; };
    }, [dias, atualizar]);

    const cartoes = [
        { rotulo: 'Enviados', valor: d?.enviados, extra: d?.falhas ? `${d.falhas} falharam` : '', icone: Send, cor: 'text-blue-600 bg-blue-50' },
        { rotulo: 'Abertos', valor: d?.abertos, extra: d ? `${pct(d.abertos, d.rastreaveis)} dos rastreados` : '', icone: Eye, cor: 'text-violet-600 bg-violet-50' },
        { rotulo: 'Respondidos', valor: d?.respondidos, extra: d ? `${pct(d.respondidos, d.enviados)} dos enviados` : '', icone: Reply, cor: 'text-emerald-600 bg-emerald-50' },
    ];

    return (
        <section aria-label="Painel de e-mails" className="mb-4 shrink-0 rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-bold text-slate-800">Desempenho dos envios</h2>
                <div className="flex items-center rounded-lg border border-slate-200 overflow-hidden" role="group" aria-label="Período">
                    {PERIODOS.map(p => (
                        <button key={p} onClick={() => setDias(p)} aria-pressed={dias === p}
                            className={`px-2.5 py-1 text-xs font-bold ${dias === p ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
                            {p} dias
                        </button>
                    ))}
                </div>
            </div>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                {cartoes.map(c => (
                    <div key={c.rotulo} className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2.5">
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${c.cor}`}><c.icone className="w-4 h-4" /></span>
                        <div className="min-w-0">
                            <div className="text-xs text-slate-600">{c.rotulo}</div>
                            <div className="text-xl font-black tabular-nums text-slate-900 leading-tight">{d ? c.valor : '…'}</div>
                            {c.extra && <div className="text-[11px] text-slate-500 truncate">{c.extra}</div>}
                        </div>
                    </div>
                ))}
            </div>
            {d?.porTemplate?.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                        <thead>
                            <tr className="text-left text-slate-500">
                                <th className="px-2 py-1 font-semibold">Template</th>
                                <th className="px-2 py-1 font-semibold text-right">Enviados</th>
                                <th className="px-2 py-1 font-semibold text-right">Abertos</th>
                                <th className="px-2 py-1 font-semibold text-right">Respondidos</th>
                            </tr>
                        </thead>
                        <tbody>
                            {d.porTemplate.map((t: any) => (
                                <tr key={t.nome} className="border-t border-slate-100 text-slate-700">
                                    <td className="px-2 py-1 font-semibold text-slate-800">{t.nome}</td>
                                    <td className="px-2 py-1 text-right tabular-nums">{t.enviados}</td>
                                    <td className="px-2 py-1 text-right tabular-nums">{t.abertos} <span className="text-slate-400">({pct(t.abertos, t.rastreaveis)})</span></td>
                                    <td className="px-2 py-1 text-right tabular-nums">{t.respondidos} <span className="text-slate-400">({pct(t.respondidos, t.enviados)})</span></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {d && d.enviados > d.rastreaveis && (
                <p className="mt-2 flex items-center gap-1 px-1 text-[11px] text-slate-500">
                    <AlertTriangle className="w-3 h-3 shrink-0" /> Abertura só conta nos e-mails enviados a partir de 30/11/2026 e é aproximada.
                </p>
            )}
        </section>
    );
}
