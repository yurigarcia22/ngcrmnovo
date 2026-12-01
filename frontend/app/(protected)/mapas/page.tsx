'use client';

// Lista dos Mapas de Oportunidades pedidos no CRM.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Map as IconeMapa } from 'lucide-react';
import { listMapaPedidos } from '@/app/actions-mapa';

const STATUS: Record<string, { rotulo: string; cls: string }> = {
    na_fila: { rotulo: 'Na fila', cls: 'bg-slate-100 text-slate-700' },
    processando: { rotulo: 'Gerando', cls: 'bg-blue-50 text-blue-700' },
    pronto: { rotulo: 'Pronto', cls: 'bg-emerald-50 text-emerald-700' },
    bloqueado: { rotulo: 'Bloqueado', cls: 'bg-amber-50 text-amber-800' },
    erro: { rotulo: 'Erro', cls: 'bg-rose-50 text-rose-700' },
    cancelado: { rotulo: 'Cancelado', cls: 'bg-slate-100 text-slate-500' },
};

export default function MapasPage() {
    const [lista, setLista] = useState<any[] | null>(null);
    const [erro, setErro] = useState('');

    useEffect(() => {
        const carregar = async () => {
            const r = await listMapaPedidos();
            if (r.success) setLista(r.data || []);
            else setErro(r.error || 'Não consegui carregar.');
        };
        carregar();
        const t = setInterval(carregar, 5000);
        return () => clearInterval(t);
    }, []);

    return (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900"><IconeMapa className="w-5 h-5 text-blue-600" /> Mapas de Oportunidades</h1>
            <p className="text-sm text-slate-600 mt-1">Peça pelo botão &quot;Gerar Mapa&quot; dentro do lead do Cold Call.</p>
            {erro && <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{erro}</p>}
            {!lista && !erro && <div className="flex justify-center py-20 text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /></div>}
            {lista && lista.length === 0 && <p className="mt-8 text-sm text-slate-600">Nenhum Mapa pedido ainda.</p>}
            {lista && lista.length > 0 && (
                <ul className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                    {lista.map((p) => {
                        const st = STATUS[p.status] || STATUS.na_fila;
                        return (
                            <li key={p.id}>
                                <Link href={`/mapas/${p.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-slate-50">
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate font-semibold text-slate-900">{p.empresa || p.lead}</div>
                                        <div className="text-xs text-slate-500">{new Date(p.criado_em).toLocaleString('pt-BR')}{p.etapa ? ` · ${p.etapa}` : ''}</div>
                                    </div>
                                    {p.pontuacao != null && <span className="text-sm font-bold tabular-nums text-slate-800">{p.pontuacao}/100</span>}
                                    {p.status === 'processando' && <span className="text-sm tabular-nums text-blue-700">{p.progresso}%</span>}
                                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>{st.rotulo}</span>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
