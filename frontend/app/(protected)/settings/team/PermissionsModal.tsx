"use client";

// Permissoes de uma pessoa: FUNIS que ela ve e AREAS que ela ve.
// Funil escolhido = so a area Leads (as outras mostram dados de todos os funis).
// O seletor (PermissionsPicker) e usado aqui e na janela de convite.

import { useEffect, useState } from "react";
import { X, Lock, ShieldCheck, Loader2, Filter, LayoutGrid } from "lucide-react";
import { toast } from "@/lib/toast";
import { setMemberAccess } from "./actions";

export type AreaOpt = { key: string; label: string; hint: string };
export type PipeOpt = { id: number; name: string };
export type PickerState = { pipeMode: "todos" | "alguns"; pipes: number[]; areas: string[] };
export type AccessInput = { areas: string[] | null; pipelines: number[] | null };

export function accessSummary(member: any, areaOpts: AreaOpt[], pipeOpts: PipeOpt[]): { text: string; restricted: boolean } {
    const pipes: number[] | null = Array.isArray(member.allowed_pipeline_ids) && member.allowed_pipeline_ids.length ? member.allowed_pipeline_ids.map(Number) : null;
    const areas: string[] | null = Array.isArray(member.allowed_areas) && member.allowed_areas.length ? member.allowed_areas : null;
    if (pipes) {
        const nomes = pipes.map((id) => pipeOpts.find((p) => p.id === id)?.name ?? `funil ${id}`).join(", ");
        return { text: `Só Leads · ${nomes}`, restricted: true };
    }
    if (areas) {
        const nomes = areas.map((k) => areaOpts.find((a) => a.key === k)?.label ?? k).join(", ");
        return { text: nomes, restricted: true };
    }
    return { text: "Acesso total", restricted: false };
}

/** Estado inicial do seletor a partir do que a pessoa ja tem (ou acesso total). */
export function pickerFromMember(member: any | null, areaOpts: AreaOpt[]): PickerState {
    const pipes: number[] = Array.isArray(member?.allowed_pipeline_ids) ? member.allowed_pipeline_ids.map(Number) : [];
    const areas: string[] | null = Array.isArray(member?.allowed_areas) && member.allowed_areas.length ? member.allowed_areas : null;
    return { pipeMode: pipes.length ? "alguns" : "todos", pipes, areas: areas ?? areaOpts.map((a) => a.key) };
}

/** Confere o seletor e devolve o que vai pro servidor (ou a mensagem de erro). */
export function pickerToAccess(st: PickerState, areaOpts: AreaOpt[]): { ok: true; access: AccessInput } | { ok: false; error: string } {
    if (st.pipeMode === "alguns" && st.pipes.length === 0) return { ok: false, error: "Escolha pelo menos um funil" };
    if (st.pipeMode === "alguns") return { ok: true, access: { pipelines: st.pipes, areas: ["leads"] } };
    if (st.areas.length === 0) return { ok: false, error: "Escolha pelo menos uma área" };
    const all = areaOpts.every((a) => st.areas.includes(a.key));
    return { ok: true, access: { pipelines: null, areas: all ? null : st.areas } };
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Seletor de funis e areas (controlado). */
export function PermissionsPicker({ value, onChange, areaOpts, pipeOpts }: {
    value: PickerState;
    onChange: (v: PickerState) => void;
    areaOpts: AreaOpt[];
    pipeOpts: PipeOpt[];
}) {
    const lockedToLeads = value.pipeMode === "alguns";
    const set = (patch: Partial<PickerState>) => onChange({ ...value, ...patch });

    return (
        <div className="space-y-6">
            <section>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-2"><Filter size={14} /> Funis que vê</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                    <label className={`flex items-start gap-2 rounded-lg border p-3 cursor-pointer ${value.pipeMode === "todos" ? "border-blue-400 bg-blue-50" : "border-slate-200"}`}>
                        <input type="radio" className="mt-0.5" checked={value.pipeMode === "todos"} onChange={() => set({ pipeMode: "todos" })} />
                        <span className="text-sm"><b>Todos os funis</b><span className="block text-xs text-slate-500">Vê os cards de todos os funis da empresa.</span></span>
                    </label>
                    <label className={`flex items-start gap-2 rounded-lg border p-3 cursor-pointer ${value.pipeMode === "alguns" ? "border-amber-400 bg-amber-50" : "border-slate-200"}`}>
                        <input type="radio" className="mt-0.5" checked={value.pipeMode === "alguns"} onChange={() => set({ pipeMode: "alguns" })} />
                        <span className="text-sm"><b>Só estes funis</b><span className="block text-xs text-slate-500">Pra parceiro ou cliente: não vê nenhum card de outro funil.</span></span>
                    </label>
                </div>
                {value.pipeMode === "alguns" && (
                    <div className="flex flex-wrap gap-2">
                        {pipeOpts.map((p) => (
                            <label key={p.id} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm cursor-pointer ${value.pipes.includes(p.id) ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-200 text-slate-700"}`}>
                                <input type="checkbox" checked={value.pipes.includes(p.id)} onChange={() => set({ pipes: toggle(value.pipes, p.id) })} />
                                {p.name}
                            </label>
                        ))}
                    </div>
                )}
            </section>

            <section>
                <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><LayoutGrid size={14} /> Áreas que vê</h3>
                    {!lockedToLeads && (
                        <div className="flex gap-2 text-xs">
                            <button type="button" className="text-blue-600 hover:underline" onClick={() => set({ areas: areaOpts.map((a) => a.key) })}>Marcar todas</button>
                            <button type="button" className="text-slate-500 hover:underline" onClick={() => set({ areas: [] })}>Limpar</button>
                        </div>
                    )}
                </div>
                {lockedToLeads && (
                    <p className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                        <Lock size={14} className="shrink-0 mt-0.5" />
                        Com funis escolhidos a pessoa fica só com Leads. Cold Call, Disparos, Conversas, Dashboard, Meu Dia e Inteligência mostram dados de todos os funis, então ficam bloqueados.
                    </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {areaOpts.map((a) => {
                        const checked = lockedToLeads ? a.key === "leads" : value.areas.includes(a.key);
                        return (
                            <label key={a.key} className={`flex items-start gap-2 rounded-lg border p-2.5 ${lockedToLeads ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${checked ? "border-blue-300 bg-blue-50/60" : "border-slate-200"}`}>
                                <input type="checkbox" className="mt-0.5" disabled={lockedToLeads} checked={checked} onChange={() => set({ areas: toggle(value.areas, a.key) })} />
                                <span className="text-sm text-slate-800">{a.label}{a.hint && <span className="block text-xs text-slate-500">{a.hint}</span>}</span>
                            </label>
                        );
                    })}
                </div>
            </section>
        </div>
    );
}

export function PermissionsModal({ member, areaOpts, pipeOpts, onClose, onSaved }: {
    member: any;
    areaOpts: AreaOpt[];
    pipeOpts: PipeOpt[];
    onClose: () => void;
    onSaved: () => void;
}) {
    const [state, setState] = useState<PickerState>(() => pickerFromMember(member, areaOpts));
    const [saving, setSaving] = useState(false);
    const nome = member.full_name || member.email || "esta pessoa";

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [onClose]);

    async function save() {
        const r = pickerToAccess(state, areaOpts);
        if (!r.ok) { toast.error(r.error); return; }
        setSaving(true);
        const res = await setMemberAccess(member.id, r.access);
        setSaving(false);
        if (res.success) {
            toast.success(`Permissões de ${nome} salvas. Ela precisa entrar de novo.`);
            onSaved();
            onClose();
        } else {
            toast.error("Erro ao salvar permissões", res.error);
        }
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="perm-title"
                className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-xl"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
                    <div>
                        <h2 id="perm-title" className="text-lg font-bold text-slate-900 flex items-center gap-2">
                            <ShieldCheck size={18} className="text-blue-600" /> Permissões de {nome}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">O que essa pessoa vê no CRM. A empresa continua com todos os módulos dela.</p>
                    </div>
                    <button onClick={onClose} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Fechar">
                        <X size={18} />
                    </button>
                </div>

                <div className="px-6 py-5 space-y-6">
                    <PermissionsPicker value={state} onChange={setState} areaOpts={areaOpts} pipeOpts={pipeOpts} />
                    <p className="text-xs text-slate-500">
                        A trava vale no menu, nas páginas, no servidor e no banco de dados. Ao salvar, a pessoa é desconectada e entra de novo já com as permissões novas.
                    </p>
                </div>

                <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
                    <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Cancelar</button>
                    <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60">
                        {saving && <Loader2 size={14} className="animate-spin" />} Salvar permissões
                    </button>
                </div>
            </div>
        </div>
    );
}
