"use client";
import { useState, useEffect, useRef, useMemo, memo } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button, Input, Textarea, Badge } from "@/components/ui/simple-ui";
import { ColdLead } from "@/types/cold-lead";
import { toast } from "sonner";
import { dial } from "@/lib/dialer";
import { useRouter } from "next/navigation";
import { Phone, CheckCircle, Calendar, X, Clock, Target, Trash2, Pencil, MapPin, Globe, MessageCircle, GitPullRequest, Check, Send, AlertTriangle, Mail, Sparkles, Loader2 } from "lucide-react";
import { nomeCurtoEmpresa } from "@/lib/email-contato";
import { EmailComposer } from "@/components/email/EmailComposer";
import { mapaPermitido, pedirMapa, getMapaDoLead } from "@/app/actions-mapa";
import { addColdLeadNote, getColdLeadNotes, createTask, updateColdLeadNote, createColdCallFollowup, getColdCallFollowups, updateColdCallFollowup, startConversationForPhone } from "@/app/actions";
import { registerColdLeadStage } from "@/app/(protected)/cold-call/actions";
import { formatPhoneBR } from "@/lib/br-time";
import { useConfirm } from "@/components/ui/confirm-dialog";

// Notas "Interação Registrada: <chave>" viram um chip bonito no historico,
// com label humana, emoji e cor por tipo de resultado.
const INTERACTION_META: Record<string, { label: string; emoji: string; cls: string }> = {
    ligacao_feita: { label: "Ligação feita", emoji: "📞", cls: "bg-amber-50 text-amber-700 border-amber-200" },
    contato_realizado: { label: "Contato feito", emoji: "💬", cls: "bg-blue-50 text-blue-700 border-blue-200" },
    contato_decisor: { label: "Falou com o decisor", emoji: "👤", cls: "bg-purple-50 text-purple-700 border-purple-200" },
    reuniao_marcada: { label: "Reunião marcada", emoji: "📅", cls: "bg-cyan-50 text-cyan-700 border-cyan-200" },
    convertido: { label: "Convertido", emoji: "🏆", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    descartado: { label: "Descartado", emoji: "🚫", cls: "bg-rose-50 text-rose-700 border-rose-200" },
    sem_interesse: { label: "Sem interesse", emoji: "🚫", cls: "bg-rose-50 text-rose-700 border-rose-200" },
    numero_inexistente: { label: "Número inexistente", emoji: "⚠️", cls: "bg-slate-100 text-slate-500 border-slate-200" },
};
function parseInteraction(content: string): { label: string; emoji: string; cls: string } | null {
    const m = /^Interação Registrada:\s*(.+)$/.exec(content || "");
    if (!m) return null;
    const key = m[1].trim();
    return INTERACTION_META[key] || { label: key.replace(/_/g, " "), emoji: "•", cls: "bg-slate-100 text-slate-600 border-slate-200" };
}

interface ColdLeadModalProps {
    lead: ColdLead;
    isOpen: boolean;
    onClose: () => void;
    teamMembers: any[];
    pipelines: any[];
    coldStages?: any[];
    onNext?: () => void;
    hasNext?: boolean;
    onActionComplete: (updatedLead: ColdLead) => void;
    onLeadUpdate?: (updatedLead: ColdLead) => void;
}

// Botao "Gerar Mapa": so pra quem esta em mapa_permitidos (roda na assinatura do Claude do Yuri).
let mapaPermitidoCache: boolean | null = null;

function ColdLeadModalComponent({ lead, isOpen, onClose, teamMembers, pipelines, coldStages, onNext, hasNext, onActionComplete, onLeadUpdate }: ColdLeadModalProps) {
    const router = useRouter();
    const confirm = useConfirm();
    const [currentNote, setCurrentNote] = useState("");
    const [notesHistory, setNotesHistory] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [isMeetingMode, setIsMeetingMode] = useState(false);
    const [meetingDate, setMeetingDate] = useState("");

    // Pipelines for meeting (received as prop, fetched once by parent)
    const [selectedPipeline, setSelectedPipeline] = useState("");
    const [stages, setStages] = useState<any[]>([]);
    const [selectedStage, setSelectedStage] = useState("");

    // Edit Mode State
    const [isEditing, setIsEditing] = useState(false);
    const [localEmail, setLocalEmail] = useState(lead.email || "");

    // Decisor (nome + telefone direto pra WhatsApp), guardado em custom_fields.
    const [decisorNome, setDecisorNome] = useState<string>(((lead.custom_fields as any)?.decisor_nome) || "");
    const [decisorTelefone, setDecisorTelefone] = useState<string>(((lead.custom_fields as any)?.decisor_telefone) || "");
    // Pro e-mail de prospeccao: e-mail do decisor, quem atendeu e o nome curto da empresa.
    const [decisorEmail, setDecisorEmail] = useState<string>(((lead.custom_fields as any)?.decisor_email) || "");
    const [intermediario, setIntermediario] = useState<string>(((lead.custom_fields as any)?.intermediario_nome) || "");
    const [nomeCurto, setNomeCurto] = useState<string>(((lead.custom_fields as any)?.nome_curto) || "");
    const [savingDecisor, setSavingDecisor] = useState(false);
    const [composerOpen, setComposerOpen] = useState(false);
    const [podeMapa, setPodeMapa] = useState<boolean>(mapaPermitidoCache ?? false);
    const [pedindoMapa, setPedindoMapa] = useState(false);
    // Ultimo Mapa deste lead: o progresso aparece aqui mesmo, sem abrir outra pagina.
    const [mapaPed, setMapaPed] = useState<any>(null);
    const mapaAtivo = !!mapaPed && ["na_fila", "processando"].includes(mapaPed.status);
    useEffect(() => {
        if (!isOpen || !podeMapa) return;
        let vivo = true;
        const ler = () => getMapaDoLead(lead.id).then(r => { if (vivo && r?.success) setMapaPed(r.data); }).catch(() => {});
        ler();
        return () => { vivo = false; };
    }, [isOpen, podeMapa, lead.id]);
    useEffect(() => {
        if (!isOpen || !mapaAtivo) return;
        const t = setInterval(() => {
            getMapaDoLead(lead.id).then(r => { if (r?.success) setMapaPed(r.data); }).catch(() => {});
        }, 4000);
        return () => clearInterval(t);
    }, [isOpen, mapaAtivo, lead.id]);
    useEffect(() => {
        if (mapaPermitidoCache !== null) return;
        mapaPermitido().then(r => { mapaPermitidoCache = !!r?.permitido; setPodeMapa(mapaPermitidoCache); }).catch(() => {});
    }, []);
    useEffect(() => { setComposerOpen(false); }, [lead.id]);
    const [openingChat, setOpeningChat] = useState(false);

    // Abre a conversa do CRM (cria se nao existir) pro telefone informado.
    async function openCrmChat(phoneToOpen: string, nameHint?: string) {
        if (openingChat) return;
        const digits = String(phoneToOpen || "").replace(/\D/g, "");
        if (digits.length < 10) { toast.error("Telefone inválido"); return; }
        setOpeningChat(true);
        try {
            const res = await startConversationForPhone(phoneToOpen, nameHint);
            if (res.success && res.dealId) {
                router.push(`/chat?dealId=${res.dealId}`);
            } else {
                toast.error(res.error || "Erro ao abrir conversa");
            }
        } finally {
            setOpeningChat(false);
        }
    }
    const [editForm, setEditForm] = useState({
        nome: lead.nome || "",
        nicho: lead.nicho || "",
        telefone: lead.telefone || "",
        responsavel_id: lead.responsavel_id || "",
        site_url: lead.site_url || "",
        instagram_url: lead.instagram_url || "",
        google_meu_negocio_url: lead.google_meu_negocio_url || "",
        email: lead.email || ""
    });

    // Follow-up State
    const [isFollowupMode, setIsFollowupMode] = useState(false);
    const [fupPeriodo, setFupPeriodo] = useState('manha');
    const [fupData, setFupData] = useState('');
    const [fupTipoAcao, setFupTipoAcao] = useState('ligacao');
    const [fupPrioridade, setFupPrioridade] = useState('media');
    const [leadFollowups, setLeadFollowups] = useState<any[]>([]);

    const fetchLeadFollowups = async () => {
        const res = await getColdCallFollowups({ leadId: lead.id });
        if (res.success && res.data) {
            setLeadFollowups(res.data.filter((f: any) => f.status === 'pendente' || f.status === 'atrasado'));
        }
    };



    // Notes Edit State
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const [editContent, setEditContent] = useState("");

    function startEditing(note: any) {
        setEditingNoteId(note.id);
        setEditContent(note.content);
    }

    function cancelEditing() {
        setEditingNoteId(null);
        setEditContent("");
    }

    async function handleUpdateNote(id: string) {
        if (!editContent.trim()) return;
        setLoading(true);
        const res = await updateColdLeadNote(id, editContent);
        if (res.success) {
            toast.success("Nota atualizada");
            fetchNotes();
            setEditingNoteId(null);
        } else {
            toast.error("Erro ao atualizar nota");
        }
        setLoading(false);
    }

    const notesEndRef = useRef<HTMLDivElement>(null);

    // Observacao digitada e nao enviada nunca se perde: ao fechar o lead ou trocar
    // pro proximo, o que ficou na caixa e salvo sozinho no historico do lead certo.
    const draftRef = useRef<{ leadId: string; text: string }>({ leadId: lead.id, text: "" });
    useEffect(() => { draftRef.current.text = currentNote; }, [currentNote]);
    useEffect(() => {
        if (!isOpen) return;
        const leadId = lead.id;
        draftRef.current = { leadId, text: "" };
        return () => {
            const text = draftRef.current.leadId === leadId ? draftRef.current.text.trim() : "";
            draftRef.current = { leadId: "", text: "" };
            if (!text) return;
            addColdLeadNote(leadId, text).then((r) => {
                if (r.success) toast.success("Observação que estava na caixa foi salva no lead");
                else toast.error("Não consegui salvar a observação que estava na caixa", { description: r.error });
            });
        };
    }, [isOpen, lead.id]);

    // A caixa so limpa quando abre o modal ou troca de lead. Antes limpava tambem
    // quando o lead era atualizado (ex.: clicar numa Acao Rapida) e o texto sumia.
    useEffect(() => {
        if (isOpen) setCurrentNote("");
    }, [isOpen, lead.id]);

    useEffect(() => {
        if (isOpen) {
            setIsMeetingMode(false);
            setMeetingDate("");
            setIsEditing(false);
            setLocalEmail(lead.email || "");
            setDecisorNome(((lead.custom_fields as any)?.decisor_nome) || "");
            setDecisorTelefone(((lead.custom_fields as any)?.decisor_telefone) || "");
            setDecisorEmail(((lead.custom_fields as any)?.decisor_email) || "");
            setIntermediario(((lead.custom_fields as any)?.intermediario_nome) || "");
            setNomeCurto(((lead.custom_fields as any)?.nome_curto) || "");
            setEditForm({
                nome: lead.nome || "",
                nicho: lead.nicho || "",
                telefone: formatPhoneBR(lead.telefone) || "",
                responsavel_id: lead.responsavel_id || "",
                site_url: lead.site_url || "",
                instagram_url: lead.instagram_url || "",
                google_meu_negocio_url: lead.google_meu_negocio_url || "",
                email: lead.email || ""
            });
            // Run notes + lead followups in parallel (pipelines now comes from parent prop)
            Promise.all([fetchNotes(), fetchLeadFollowups()]);
        }
    }, [isOpen, lead]);

    // Converter cold lead vai sempre pra um funil de VENDAS (kind='deals'),
    // nunca cold_call/webinar. Esconde os funis que nao sao de venda.
    const salesPipelines = useMemo(
        () => pipelines.filter((p: any) => (p.kind ?? "deals") === "deals"),
        [pipelines],
    );

    // Acoes rapidas = etapas do funil de cold-call marcadas como is_quick_action
    // (configuravel em Configuracoes > Funis). Ordenadas por position.
    const quickStages = useMemo(
        () => (coldStages ?? [])
            .filter((s: any) => s.is_quick_action)
            .sort((a: any, b: any) => (a.position ?? 0) - (b.position ?? 0)),
        [coldStages],
    );

    // Clicar numa etapa move o lead, conta cadencia e registra a interacao.
    // Mantem o modal no lead atual (sem fechar/pular).
    const handleStageAction = async (stage: any) => {
        setLoading(true);
        try {
            // Se tem observacao digitada, salva antes da acao (fica no historico
            // logo acima do chip da interacao).
            const note = currentNote.trim();
            if (note) {
                const nr = await addColdLeadNote(lead.id, note);
                if (!nr.success) throw new Error(`Não salvei a observação: ${nr.error}`);
                draftRef.current.text = "";
                setCurrentNote("");
            }
            const res: any = await registerColdLeadStage(lead.id, stage.id);
            if (!res.success) throw new Error(res.error || "Falha ao registrar");
            // moved=false: a etapa-alvo estava atras da atual, entao so registrou a
            // interacao (nao regride o lead). Feedback coerente com o que aconteceu.
            toast.success(res.moved === false ? `Interação registrada · ${stage.name}` : `Movido para ${stage.name}`);
            for (const w of res.warnings ?? []) toast.warning(w);
            fetchNotes();
            if (res.data) (onLeadUpdate ?? onActionComplete)(res.data as ColdLead);

            // Discagem automatica ligada: ao registrar a acao, ja pula pro proximo
            // lead (que dispara a proxima ligacao). Pequeno delay pra ver o feedback.
            const autoDial = typeof window !== "undefined" && window.localStorage.getItem("autoDialEnabled") === "true";
            if (autoDial && hasNext && onNext) {
                setTimeout(() => onNext(), 600);
            }
        } catch (e: any) {
            toast.error("Erro ao registrar ação", { description: e?.message || String(e) });
        } finally {
            setLoading(false);
        }
    };

    // Default: o funil marcado como padrao (is_default). Antes pegava pipelines[0],
    // que caia no Funil Webinar e mostrava etapas erradas.
    useEffect(() => {
        if (salesPipelines.length > 0 && !selectedPipeline) {
            const def = salesPipelines.find((p: any) => p.is_default) ?? salesPipelines[0];
            setSelectedPipeline(def.id);
            setStages(def.stages || []);
            if (def.stages?.length > 0) {
                setSelectedStage(def.stages[0].id);
            }
        }
    }, [salesPipelines, selectedPipeline]);

    useEffect(() => {
        scrollToBottom();
    }, [notesHistory]);

    const scrollToBottom = () => {
        notesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    };

    async function fetchNotes() {
        const res = await getColdLeadNotes(lead.id);
        if (res.success) {
            setNotesHistory(res.data || []);
        }
    }

    const handlePipelineChange = (pid: string) => {
        setSelectedPipeline(pid);
        const pipe = pipelines.find(p => String(p.id) === String(pid));
        if (pipe) {
            setStages(pipe.stages || []);
            if (pipe.stages?.length > 0) {
                setSelectedStage(pipe.stages[0].id);
            } else {
                setSelectedStage("");
            }
        } else {
            setStages([]);
            setSelectedStage("");
        }
    }

    const handleResult = async (result: string) => {
        setLoading(true);
        try {
            const payload: any = {
                resultado: result,
                notas: currentNote, // Optional: send current typed note if exists
            };

            if (result === 'reuniao_marcada') {
                if (!isMeetingMode) {
                    setIsMeetingMode(true);
                    setLoading(false);
                    return;
                }
                // Validar dados da reunião
                if (!meetingDate) {
                    toast.error("Selecione a data da reunião");
                    setLoading(false);
                    return;
                }
                payload.proxima_ligacao = new Date(meetingDate).toISOString();
                payload.pipeline_id = selectedPipeline;
                payload.stage_id = selectedStage;
            }

            const res = await fetch(`/api/cold-leads/${lead.id}/call`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) throw new Error("Erro ao salvar resultado");

            const updatedLead = await res.json();
            toast.success(updatedLead?.moved === false ? "Interação registrada (o lead continua na etapa atual)" : "Resultado registrado!");
            for (const w of updatedLead?.warnings ?? []) toast.warning(w);
            setIsMeetingMode(false);
            if (currentNote.trim()) {
                draftRef.current.text = ""; // ja foi junto (notas) pro historico
                setCurrentNote("");
            }
            fetchNotes();

            // Atualiza o lead em tela e MANTEM o modal no lead atual.
            // Nao auto-avanca nem fecha (era isso que fazia o lead "sumir").
            // Para ir ao proximo, o usuario usa o botao "Proximo >" do cabecalho.
            (onLeadUpdate ?? onActionComplete)(updatedLead);

        } catch (error: any) {
            toast.error("Erro ao processar ação", { description: error?.message || String(error) });
        } finally {
            setLoading(false);
        }
    };

    const handleSaveFollowup = async () => {
        if (!fupData) {
            toast.error("Selecione a data do follow-up");
            return;
        }
        setLoading(true);
        try {
            console.log('[FollowUp] Saving:', { cold_lead_id: lead.id, data_agendada: fupData, periodo: fupPeriodo, tipo_acao: fupTipoAcao, prioridade: fupPrioridade });
            const res = await createColdCallFollowup({
                cold_lead_id: lead.id,
                responsavel_id: lead.responsavel_id,
                data_agendada: fupData,
                periodo: fupPeriodo,
                tipo_acao: fupTipoAcao,
                prioridade: fupPrioridade,
                status: 'pendente'
            });

            console.log('[FollowUp] Server response:', res);

            if (res.success) {
                toast.success("Follow-up agendado com sucesso!");
                setIsFollowupMode(false);
                setFupData("");
                fetchLeadFollowups(); // Refresh after save
            } else {
                console.error('[FollowUp] Save error:', res.error);
                toast.error("Erro ao agendar follow-up: " + (res.error || "erro desconhecido"));
            }
        } catch (error) {
            console.error('[FollowUp] Exception:', error);
            toast.error("Erro no servidor");
        } finally {
            setLoading(false);
        }
    };

    const handleConfirmConversion = async () => {
        // Keeps old meeting scheduling logic if needed, but we replace the UI mostly.
        // Keeping it for the 'Reunião Marcada' flow.
        if (!meetingDate) {
            toast.error("Selecione uma data para a reunião.");
            return;
        }
        setLoading(true);
        try {
            const payload: any = {
                resultado: 'reuniao_marcada',
                proxima_ligacao: new Date(meetingDate).toISOString(),
                notas: currentNote || "Reunião marcada",
                pipeline_id: selectedPipeline,
                stage_id: selectedStage
            };
            const res = await fetch(`/api/cold-leads/${lead.id}/call`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error("Erro");

            const upd = await res.json();
            toast.success(upd?.converted_deal_id ? "Reunião agendada e lead convertido em venda!" : "Reunião agendada!");
            for (const w of upd?.warnings ?? []) toast.warning(w);
            setIsMeetingMode(false);
            draftRef.current.text = ""; // ja foi junto (notas) pro historico
            setCurrentNote("");
            (onLeadUpdate ?? onActionComplete)(upd);
            setTimeout(() => onClose(), 500);

        } catch (e) {
            toast.error("Erro ao agendar reunião.");
        } finally {
            setLoading(false);
        }
    };

    const handleSaveEdit = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/cold-leads/${lead.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editForm)
            });
            if (!res.ok) throw new Error("Falha ao salvar");
            const updated = await res.json();
            (onLeadUpdate ?? onActionComplete)(updated); // atualiza em tela, sem navegar
            setIsEditing(false);
            toast.success("Lead atualizado!");
        } catch (e) {
            toast.error("Erro ao salvar alterações");
        } finally {
            setLoading(false);
        }
    };

    async function handleSaveDecisor(silencioso = false) {
        const email = decisorEmail.trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            toast.error("E-mail do decisor inválido");
            return false;
        }
        const cf: any = lead.custom_fields || {};
        const mudou =
            decisorNome.trim() !== (cf.decisor_nome || "") ||
            decisorTelefone.trim() !== (cf.decisor_telefone || "") ||
            email !== (cf.decisor_email || "") ||
            intermediario.trim() !== (cf.intermediario_nome || "") ||
            nomeCurto.trim() !== (cf.nome_curto || "");
        if (silencioso && !mudou) return true;
        setSavingDecisor(true);
        try {
            const merged = {
                ...(((lead.custom_fields as any)) || {}),
                decisor_nome: decisorNome.trim(),
                decisor_telefone: decisorTelefone.trim(),
                decisor_email: email,
                intermediario_nome: intermediario.trim(),
                nome_curto: nomeCurto.trim(),
            };
            const res = await fetch(`/api/cold-leads/${lead.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ custom_fields: merged }),
            });
            if (!res.ok) throw new Error("Falha ao salvar");
            const updated = await res.json();
            (onLeadUpdate ?? onActionComplete)(updated as ColdLead);
            if (!silencioso) toast.success("Contato salvo!");
            return true;
        } catch (e) {
            toast.error("Erro ao salvar contato");
            return false;
        } finally {
            setSavingDecisor(false);
        }
    }

    // Pede o Mapa de Oportunidades. O progresso aparece no topo do lead.
    async function handleGerarMapa() {
        setPedindoMapa(true);
        const r: any = await pedirMapa(lead.id);
        setPedindoMapa(false);
        if (!r?.success || !r.id) {
            toast.error(r?.error || "Não consegui pedir o Mapa");
            return;
        }
        toast.success(r.existente ? "Esse lead já tem um Mapa sendo gerado." : "Mapa na fila. O progresso aparece aqui no topo do lead.");
        setMapaPed({ id: r.id, status: "na_fila", progresso: 0, etapa: "Na fila", pontuacao: null, noLead: false });
    }

    // Abre o e-mail por cima do lead, ja com template e dados (decisor, intermediario, empresa).
    // Salva antes, pra nada digitado aqui ficar de fora do template.
    async function handleEmailDecisor() {
        const ok = await handleSaveDecisor(true);
        if (!ok) return;
        setComposerOpen(true);
    }

    const handleDelete = async () => {
        const ok = await confirm({
            title: "Excluir este lead permanentemente?",
            description: "Esta acao e irreversivel.",
            tone: "danger",
            confirmText: "Excluir",
        });
        if (!ok) return;
        setLoading(true);
        try {
            const res = await fetch(`/api/cold-leads/${lead.id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error("Falha ao excluir");
            toast.success("Lead excluído");
            onActionComplete({ ...lead, status: 'numero_inexistente' }); // remove localmente da lista
            onClose();
            router.refresh(); // sincroniza com o servidor sem recarregar a página inteira
        } catch (e) {
            toast.error("Erro ao excluir");
        } finally {
            setLoading(false);
        }
    }

    const handleSendNote = async () => {
        if (!currentNote.trim()) return;
        const noteToSend = currentNote;
        draftRef.current.text = "";
        setCurrentNote(""); // Optimistic clear

        // Add to list optimistically? Or wait? Wait is safer for ID. 
        // Let's rely on re-fetch or just push optimistic
        const tempNote = { id: "temp", content: noteToSend, created_at: new Date().toISOString(), profiles: { full_name: "Você" } };
        setNotesHistory(prev => [...prev, tempNote]);

        const res = await addColdLeadNote(lead.id, noteToSend);
        if (res.success) {
            fetchNotes(); // Sync real data
        } else {
            toast.error("Erro ao salvar nota");
            setNotesHistory(prev => prev.filter(n => n.id !== "temp"));
            setCurrentNote(noteToSend); // Restore
        }
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSendNote();
        }
    }

    // Date Shortcuts
    const setDateShortcut = (daysToAdd: number) => {
        const date = new Date();
        date.setDate(date.getDate() + daysToAdd);
        // Set to a reasonable time, e.g., next hour or same time?
        // Let's set to current hour + 1
        date.setHours(date.getHours() + 1, 0, 0, 0);

        // Format for datetime-local: YYYY-MM-DDTHH:mm
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');

        const dateString = `${year}-${month}-${day}T${hours}:${minutes}`;
        setMeetingDate(dateString);
    }

    const handleScheduleTask = async () => {
        if (!meetingDate) return;
        setLoading(true);
        try {
            // Convert local input time to UTC ISO string property
            const dateObj = new Date(meetingDate);
            const isoDate = dateObj.toISOString();

            const res = await createTask(null, `Follow-up: ${lead.nome}`, isoDate, lead.id);
            if (res.success) {
                toast.success("Tarefa agendada!");
                // Adiciona nota no histórico
                await addColdLeadNote(lead.id, `📅 Agendou follow-up para ${new Date(meetingDate).toLocaleString('pt-BR')}`);
                setMeetingDate("");
                fetchNotes(); // Atualiza notas
            } else {
                toast.error("Erro ao agendar tarefa");
            }
        } catch (error) {
            toast.error("Erro ao processar agendamento");
        } finally {
            setLoading(false);
        }
    }

    // Helper to open links
    const openLink = (url: string) => {
        if (!url) return;
        let target = url;
        if (!target.startsWith('http')) target = 'https://' + target;
        window.open(target, '_blank');
    };

    return (
        <>
            <EmailComposer
                isOpen={isOpen && composerOpen}
                onClose={() => setComposerOpen(false)}
                coldLeadId={lead.id}
                defaultTo={decisorEmail.trim() || localEmail}
            />
            <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
                <DialogContent className="max-w-5xl h-[90vh] p-0 overflow-hidden flex flex-col bg-white gap-0 border-none rounded-lg shadow-2xl [&>button]:hidden">

                    {/* LIGHT HEADER */}
                    <div className="bg-white text-gray-900 px-6 py-5 flex justify-between items-start shrink-0 border-b border-gray-200">
                        <div className="space-y-1 min-w-0 flex-1 pr-4">
                            <div className="flex items-center gap-3">
                                {isEditing ? (
                                    <Input
                                        value={editForm.nome}
                                        onChange={e => setEditForm({ ...editForm, nome: e.target.value })}
                                        className="font-bold text-xl bg-gray-50 border-gray-300 text-gray-900 w-[300px] h-8 py-0 px-2"
                                    />
                                ) : (
                                    <h2 className="text-xl font-bold text-gray-900">{lead.nome}</h2>
                                )}
                                <Badge variant="secondary" className="bg-gray-100 text-gray-600 hover:bg-gray-200 border-none text-xs rounded-sm px-2">
                                    {lead.nicho}
                                </Badge>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-slate-600">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 block"></span>
                                Em prospecção ativa
                            </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            {podeMapa && mapaAtivo && (
                                <button
                                    onClick={() => router.push(`/mapas/${mapaPed.id}`)}
                                    title={mapaPed.etapa || "Gerando o Mapa"}
                                    className="flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold whitespace-nowrap shrink-0 border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
                                >
                                    <Loader2 size={16} className="animate-spin" /> Gerando Mapa {mapaPed.progresso || 0}%
                                </button>
                            )}
                            {podeMapa && !mapaAtivo && mapaPed && ["pronto", "bloqueado", "erro"].includes(mapaPed.status) && (
                                <button
                                    onClick={() => router.push(`/mapas/${mapaPed.id}`)}
                                    title="Ver o PDF, a nota e as sugestões do auditor"
                                    className={`flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors ${mapaPed.status !== "pronto" ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100" : mapaPed.noLead ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"}`}
                                >
                                    {mapaPed.status === "pronto" ? <CheckCircle size={16} /> : <AlertTriangle size={16} />}
                                    {mapaPed.status === "pronto" ? `Mapa ${mapaPed.pontuacao ?? "?"}/100` : mapaPed.status === "bloqueado" ? "Mapa bloqueado" : "Mapa com erro"}
                                </button>
                            )}
                            {podeMapa && !mapaAtivo && (
                                <button
                                    onClick={handleGerarMapa}
                                    disabled={pedindoMapa}
                                    title="Pesquisa, audita e monta o PDF do Mapa de Oportunidades"
                                    className="flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold whitespace-nowrap shrink-0 border border-blue-200 bg-white text-blue-700 hover:bg-blue-50 transition-colors disabled:opacity-50"
                                >
                                    <Sparkles size={16} /> {pedindoMapa ? "Pedindo..." : mapaPed ? "Gerar de novo" : "Gerar Mapa"}
                                </button>
                            )}
                            <button
                                onClick={handleEmailDecisor}
                                disabled={savingDecisor}
                                className="flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold whitespace-nowrap shrink-0 bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
                            >
                                <Mail size={16} /> Mandar e-mail
                            </button>
                            {hasNext && (
                                <button
                                    onClick={onNext}
                                    className="flex items-center h-9 px-2 text-sm font-medium text-slate-600 hover:text-blue-600 transition-colors"
                                >
                                    Próximo <span className="ml-1 text-xs">›</span>
                                </button>
                            )}
                            <div className="w-px h-4 bg-slate-300 mx-2"></div>
                            <button
                                onClick={onClose}
                                aria-label="Fechar"
                                className="flex items-center justify-center h-9 w-9 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                            >
                                <X size={20} />
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 overflow-hidden grid grid-cols-12 h-full">

                        {/* LEFT SIDEBAR - INFO */}
                        <div className="col-span-4 bg-white p-6 border-r border-slate-100 flex flex-col gap-8 h-full overflow-y-auto">

                            {/* Responsible */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-700">Responsável</label>
                                <select
                                    aria-label="Responsável pelo lead"
                                    className="w-full bg-slate-50 border border-slate-200 rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-slate-200 cursor-pointer text-slate-800"
                                    value={lead.responsavel_id || ""}
                                    onChange={async (e) => {
                                        const newId = e.target.value;
                                        setLoading(true);
                                        try {
                                            const res = await fetch(`/api/cold-leads/${lead.id}`, {
                                                method: 'PATCH',
                                                headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify({ responsavel_id: newId })
                                            });
                                            if (!res.ok) throw new Error("Falha ao salvar");
                                            const updated = await res.json();
                                            (onLeadUpdate ?? onActionComplete)(updated);
                                            toast.success("Responsável atualizado!");
                                        } catch (err) {
                                            toast.error("Erro ao atualizar responsável");
                                        } finally {
                                            setLoading(false);
                                        }
                                    }}
                                >
                                    <option value="">Sem Responsável</option>
                                    {teamMembers.map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                                </select>
                            </div>

                            {/* Phone Box */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-700">Telefone</label>
                                <div className="bg-slate-50 border border-slate-100 rounded-lg p-4 relative group flex flex-col gap-3">
                                    {isEditing ? (
                                        <Input value={editForm.telefone} onChange={e => setEditForm({ ...editForm, telefone: e.target.value })} className="bg-white text-slate-900 w-full" />
                                    ) : (
                                        <div className="text-lg font-mono text-slate-800 font-medium break-all">
                                            {formatPhoneBR(lead.telefone)}
                                        </div>
                                    )}
                                    <div className="flex items-center gap-1">
                                        {!isEditing && (
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    dial(lead.telefone);
                                                }}
                                                className="h-9 w-9 flex items-center justify-center rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white transition-colors"
                                                title="Ligar (discador configurado)"
                                                aria-label="Ligar para o lead"
                                            >
                                                <Phone className="h-4 w-4" />
                                            </button>
                                        )}
                                        {!isEditing && lead.telefone && lead.telefone.replace(/\D/g, "").length >= 10 && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); openCrmChat(lead.telefone, lead.nome); }}
                                                disabled={openingChat}
                                                className="h-9 w-9 flex items-center justify-center rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white transition-colors disabled:opacity-50"
                                                title="Abrir conversa no WhatsApp do CRM"
                                                aria-label="Abrir conversa no WhatsApp do CRM"
                                            >
                                                <MessageCircle className="h-4 w-4" />
                                            </button>
                                        )}
                                        <button
                                            onClick={() => { navigator.clipboard.writeText(lead.telefone); toast.success("Copiado!"); }}
                                            className="h-9 w-9 flex items-center justify-center rounded-md text-slate-500 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                                            title="Copiar número"
                                            aria-label="Copiar número"
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Email Box */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-700">E-mail</label>
                                <div className="bg-slate-50 border border-slate-100 rounded-lg p-4 relative flex items-center justify-between min-h-[64px]">
                                    {isEditing ? (
                                        <Input type="email" placeholder="Sem e-mail" value={editForm.email || ''} onChange={e => setEditForm({...editForm, email: e.target.value})} className="bg-white text-slate-900 w-full mr-10" />
                                    ) : (
                                        <div className="flex-1 flex items-center gap-2 mr-2 min-w-0">
                                            {localEmail ? (
                                                <div className="text-sm font-medium text-slate-800 overflow-hidden text-ellipsis whitespace-nowrap">
                                                    {localEmail}
                                                </div>
                                            ) : (
                                                <div className="flex items-center gap-2 w-full max-w-[280px]">
                                                    <Input 
                                                        type="email" 
                                                        placeholder="Adicionar e-mail..." 
                                                        className="bg-white text-slate-900 w-full h-8 text-xs font-semibold focus:ring-blue-500"
                                                        value={editForm.email || ''}
                                                        onChange={e => setEditForm({...editForm, email: e.target.value})}
                                                    />
                                                    <Button 
                                                        size="sm" 
                                                        className="h-8 bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 font-bold shrink-0 shadow-sm"
                                                        onClick={async () => {
                                                            if (!editForm.email) return;
                                                            setLoading(true);
                                                            try {
                                                                const res = await fetch(`/api/cold-leads/${lead.id}`, {
                                                                    method: 'PATCH',
                                                                    headers: { 'Content-Type': 'application/json' },
                                                                    body: JSON.stringify({ email: editForm.email })
                                                                });
                                                                if (!res.ok) throw new Error("Falha ao salvar");
                                                                const updated = await res.json();

                                                                // Atualiza só o estado local — sem mutar a prop (lead.email = ...)
                                                                setLocalEmail(updated.email);

                                                                if (onLeadUpdate) {
                                                                    onLeadUpdate(updated);
                                                                } else {
                                                                    // Fallback if not provided, but parent might navigate
                                                                    onActionComplete(updated); 
                                                                }
                                                                
                                                                toast.success("E-mail adicionado!");
                                                            } catch (err) {
                                                                toast.error("Erro ao salvar e-mail");
                                                            } finally {
                                                                setLoading(false);
                                                            }
                                                        }}
                                                        disabled={loading || !editForm.email}
                                                    >
                                                        Salvar
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    <div className="flex items-center gap-1 shrink-0 ml-2">
                                        {!isEditing && localEmail && (
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleEmailDecisor();
                                                }}
                                                className="h-9 w-9 flex items-center justify-center rounded-md bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white transition-colors"
                                                title="Enviar E-mail"
                                                aria-label="Enviar e-mail"
                                            >
                                                <Mail className="h-4 w-4" />
                                            </button>
                                        )}
                                        {localEmail && !isEditing && (
                                            <button
                                              onClick={() => { navigator.clipboard.writeText(localEmail); toast.success("Copiado!"); }}
                                              className="h-9 w-9 flex items-center justify-center rounded-md text-slate-500 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                                              title="Copiar e-mail"
                                              aria-label="Copiar e-mail"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Decisor (nome + telefone direto pra WhatsApp) e dados pro e-mail */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-700">Decisor e intermediário</label>
                                <div className="bg-slate-50 border border-slate-100 rounded-lg p-3 space-y-2">
                                    <Input
                                        value={decisorNome}
                                        onChange={(e) => setDecisorNome(e.target.value)}
                                        placeholder="Nome do decisor"
                                        aria-label="Nome do decisor"
                                        className="bg-white text-slate-900 h-9 text-sm"
                                    />
                                    <Input
                                        type="email"
                                        value={decisorEmail}
                                        onChange={(e) => setDecisorEmail(e.target.value)}
                                        placeholder="E-mail do decisor (vazio = e-mail do escritório)"
                                        aria-label="E-mail do decisor"
                                        className="bg-white text-slate-900 h-9 text-sm"
                                    />
                                    <div className="flex items-center gap-2">
                                        <Input
                                            value={decisorTelefone}
                                            onChange={(e) => setDecisorTelefone(e.target.value)}
                                            placeholder="Telefone (WhatsApp)"
                                            className="bg-white text-slate-900 h-9 text-sm font-mono flex-1"
                                        />
                                        {decisorTelefone.replace(/\D/g, "").length >= 10 && (
                                            <button
                                                onClick={() => openCrmChat(decisorTelefone, decisorNome || lead.nome)}
                                                disabled={openingChat}
                                                className="w-9 h-9 flex items-center justify-center rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white transition-colors shrink-0 disabled:opacity-50"
                                                title="Abrir conversa no CRM"
                                            >
                                                <MessageCircle className="h-4 w-4" />
                                            </button>
                                        )}
                                    </div>
                                    <Input
                                        value={intermediario}
                                        onChange={(e) => setIntermediario(e.target.value)}
                                        placeholder="Intermediário (quem atendeu e passou o contato)"
                                        aria-label="Intermediário"
                                        className="bg-white text-slate-900 h-9 text-sm"
                                    />
                                    <div>
                                        <Input
                                            value={nomeCurto}
                                            onChange={(e) => setNomeCurto(e.target.value)}
                                            placeholder={nomeCurtoEmpresa(lead.nome) || "Nome da empresa no e-mail"}
                                            aria-label="Nome da empresa no e-mail"
                                            className="bg-white text-slate-900 h-9 text-sm"
                                        />
                                        <p className="mt-1 text-[11px] text-slate-500">
                                            Nome da empresa no e-mail. Vazio = <b className="text-slate-700">{nomeCurtoEmpresa(lead.nome) || "nome do lead"}</b>
                                        </p>
                                    </div>
                                    <div className="flex gap-2">
                                        <Button
                                            size="sm"
                                            onClick={() => handleSaveDecisor()}
                                            disabled={savingDecisor}
                                            className="flex-1 h-8 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                                        >
                                            {savingDecisor ? "Salvando..." : "Salvar"}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={handleEmailDecisor}
                                            disabled={savingDecisor}
                                            className="flex-1 h-8 text-xs font-bold border-blue-200 text-blue-700 hover:bg-blue-50"
                                        >
                                            <Mail className="h-3.5 w-3.5 mr-1" /> Mandar e-mail
                                        </Button>
                                    </div>
                                </div>
                            </div>

                            {/* Links */}
                            <div className="space-y-3">
                                <label className="text-xs font-semibold text-slate-700">Links</label>
                                <div className="space-y-2">
                                    <button
                                        type="button"
                                        className="w-full flex items-center gap-3 p-2.5 rounded-md hover:bg-blue-50 text-slate-700 hover:text-blue-600 cursor-pointer transition-colors border border-transparent hover:border-blue-100 group text-left"
                                        onClick={() => lead.google_meu_negocio_url && openLink(lead.google_meu_negocio_url)}
                                    >
                                        <div className="w-8 h-8 rounded bg-blue-100 text-blue-600 flex items-center justify-center group-hover:bg-blue-600 group-hover:text-white transition-colors">
                                            <MapPin size={16} />
                                        </div>
                                        <span className="text-sm font-medium">Google Meu Negócio</span>
                                    </button>

                                    <button
                                        type="button"
                                        className="w-full flex items-center gap-3 p-2.5 rounded-md hover:bg-emerald-50 text-slate-700 hover:text-emerald-600 cursor-pointer transition-colors border border-transparent hover:border-emerald-100 group text-left"
                                        onClick={() => lead.site_url && openLink(lead.site_url)}
                                    >
                                        <div className="w-8 h-8 rounded bg-emerald-100 text-emerald-600 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                            <Globe size={16} />
                                        </div>
                                        <span className="text-sm font-medium">Site Web</span>
                                    </button>

                                    {isEditing && (
                                        <div className="pt-2 flex flex-col gap-2">
                                            <Input placeholder="URL Google" value={editForm.google_meu_negocio_url} onChange={e => setEditForm({ ...editForm, google_meu_negocio_url: e.target.value })} className="h-8 text-xs text-slate-900 border-slate-300" />
                                            <Input placeholder="URL Site" value={editForm.site_url} onChange={e => setEditForm({ ...editForm, site_url: e.target.value })} className="h-8 text-xs text-slate-900 border-slate-300" />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Custom Fields Display */}
                            {lead.custom_fields && Object.keys(lead.custom_fields).length > 0 && (
                                <div className="space-y-3">
                                    <label className="text-xs font-semibold text-slate-700">Informações Adicionais</label>
                                    <div className="grid grid-cols-1 gap-2">
                                        {Object.entries(lead.custom_fields).map(([key, value]) => (
                                            <div key={key} className="bg-slate-50 p-2 rounded text-xs border border-slate-100">
                                                <span className="font-bold text-slate-500 block mb-0.5">
                                                    {key.replace('cf_', '').replace(/_/g, ' ')}
                                                </span>
                                                <span className="text-slate-700 break-all">{String(value)}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="mt-auto grid grid-cols-2 gap-4 pt-6 border-t border-slate-100">
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 block mb-1">Tentativas</label>
                                    <span className="text-2xl font-bold text-slate-700">{lead.tentativas || 0}</span>
                                </div>
                                <div className="text-right">
                                    <label className="text-xs font-semibold text-slate-700 block mb-1">Último Resultado</label>
                                    <span className="inline-block px-2 py-1 bg-slate-100 text-slate-600 text-xs rounded font-medium">
                                        {lead.ultimo_resultado?.replace('_', ' ') || '-'}
                                    </span>
                                </div>
                            </div>

                            {/* Action Buttons for Edit/Delete at bottom left */}
                            {!isEditing ? (
                                <div className="flex gap-2 mt-4">
                                    <Button variant="outline" size="sm" onClick={() => setIsEditing(true)} className="flex-1 text-slate-500 border-slate-200">
                                        <Pencil size={14} className="mr-2" /> Editar
                                    </Button>
                                    <Button variant="outline" size="sm" onClick={handleDelete} className="text-red-400 hover:text-red-500 border-red-100 hover:bg-red-50">
                                        <Trash2 size={16} />
                                    </Button>
                                </div>
                            ) : (
                                <div className="flex gap-2 mt-4">
                                    <Button variant="outline" size="sm" onClick={() => setIsEditing(false)} className="flex-1 text-slate-500">Cancelar</Button>
                                    <Button size="sm" onClick={handleSaveEdit} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white">Salvar</Button>
                                </div>
                            )}

                        </div>

                        {/* RIGHT CONTENT - ACTIONS */}
                        <div className="col-span-8 p-0 flex flex-col bg-slate-50 h-full overflow-hidden">

                            {/* 1. RESULTADO DA LIGAÇÃO E CONVERSÃO (Topo) */}
                            {isMeetingMode ? (
                                <div className="bg-emerald-50 p-6 border-b border-emerald-100 shadow-sm shrink-0 animate-in fade-in">
                                    <h3 className="text-emerald-800 font-bold mb-3 flex items-center gap-2">
                                        <Calendar size={18} /> Agendar Reunião e Converter
                                    </h3>
                                    <div className="grid grid-cols-2 gap-4 mb-4">
                                        <div>
                                            <label className="text-xs font-bold text-emerald-700 block mb-1">Selecionar Funil</label>
                                            <select
                                                className="w-full bg-white border border-emerald-200 rounded px-3 py-2 text-sm text-slate-800 focus:ring-emerald-500"
                                                value={selectedPipeline}
                                                onChange={e => handlePipelineChange(e.target.value)}
                                            >
                                                {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-emerald-700 block mb-1">Etapa Inicial</label>
                                            <select
                                                className="w-full bg-white border border-emerald-200 rounded px-3 py-2 text-sm text-slate-800 focus:ring-emerald-500"
                                                value={selectedStage}
                                                onChange={e => setSelectedStage(e.target.value)}
                                            >
                                                {stages.map(s => <option key={s.id} value={s.id}>{s.name || s.title}</option>)}
                                            </select>
                                        </div>
                                        <div className="col-span-2 space-y-2 relative">
                                            <label className="text-xs font-bold text-emerald-700 block mb-1">Data da Reunião</label>
                                            <div className="flex gap-2">
                                                <Button variant="outline" size="sm" onClick={() => setDateShortcut(0)} className="text-xs bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-100">Hoje</Button>
                                                <Button variant="outline" size="sm" onClick={() => setDateShortcut(1)} className="text-xs bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-100">Amanhã</Button>
                                                <Input
                                                    type="datetime-local"
                                                    value={meetingDate}
                                                    onChange={e => setMeetingDate(e.target.value)}
                                                    className="flex-1 text-xs border-emerald-200"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex justify-end gap-2">
                                        <Button variant="ghost" className="text-emerald-700 hover:bg-emerald-100" onClick={() => setIsMeetingMode(false)}>Cancelar</Button>
                                        <Button className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handleConfirmConversion} disabled={loading || !meetingDate}>Confirmar Conversão</Button>
                                    </div>
                                </div>
                            ) : (
                                <div className="bg-white p-6 border-b border-slate-100 shadow-sm shrink-0">
                                            <label className="text-sm font-bold text-slate-800 mb-3 flex justify-between items-center">
                                                Ação Rápida
                                                <span className="text-[11px] font-normal text-slate-500">
                                                    Cadência: {lead.tentativas || 0}
                                                </span>
                                            </label>
                                            <div className="space-y-2 mt-2">
                                                {quickStages.length > 0 ? (
                                                    <div className="grid grid-cols-2 gap-2">
                                                        {quickStages.map((s: any) => {
                                                            const isCurrent = Number((lead as any).stage_id) === Number(s.id);
                                                            const nm = (s.name || "").toLowerCase();
                                                            const isInvalid = s.is_lost && (nm.includes("inexist") || nm.includes("invalid") || nm.includes("sem whatsapp"));
                                                            // Cor por tipo de resultado: ganho=verde, descarte=vermelho,
                                                            // numero invalido=cinza, etapas de cadencia=neutro c/ cor da etapa.
                                                            const tone = s.is_won ? "won" : isInvalid ? "invalid" : s.is_lost ? "lost" : "neutral";
                                                            const toneCls = tone === "won"
                                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                                : tone === "lost"
                                                                    ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                                                    : tone === "invalid"
                                                                        ? "border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100"
                                                                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
                                                            return (
                                                                <button
                                                                    key={s.id}
                                                                    onClick={() => handleStageAction(s)}
                                                                    disabled={loading}
                                                                    title={isCurrent ? "Etapa atual (registra nova tentativa)" : `Mover para ${s.name}`}
                                                                    className={`flex items-center gap-2 h-11 px-3 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 ${toneCls} ${isCurrent ? "ring-2 ring-offset-1 ring-slate-300" : ""}`}
                                                                >
                                                                    {tone === "won" ? (
                                                                        <CheckCircle size={15} className="shrink-0" />
                                                                    ) : tone === "lost" ? (
                                                                        <X size={15} className="shrink-0" />
                                                                    ) : tone === "invalid" ? (
                                                                        <AlertTriangle size={14} className="shrink-0" />
                                                                    ) : (
                                                                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color || "#94a3b8" }} />
                                                                    )}
                                                                    <span className="truncate text-left flex-1">{s.name}</span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                ) : (
                                                    <div className="text-xs text-slate-600 bg-slate-50 border border-dashed border-slate-200 rounded-md p-3">
                                                        Nenhuma etapa marcada como ação rápida. Configure em{" "}
                                                        <a href="/settings/pipelines?kind=cold_call" className="text-indigo-600 hover:underline">Configurações &gt; Funis</a>.
                                                    </div>
                                                )}

                                                <Button
                                                    onClick={() => setIsMeetingMode(true)}
                                                    className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-200"
                                                    disabled={loading}
                                                >
                                                    <Calendar size={14} className="mr-2 shrink-0" /> Agendar reunião + converter
                                                </Button>
                                            </div>
                                </div>
                            )}

                            {/* 2. AGENDAR FOLLOW UP (Meio) */}
                            <div className="p-6 shrink-0 bg-slate-50 border-b border-slate-100">
                                <div className="flex items-center justify-between mb-3">
                                    <label className="text-sm font-bold text-slate-800 flex items-center gap-2">
                                        <Clock size={16} className="text-blue-500" /> Próximo Passos (Follow-up)
                                    </label>
                                    {!isFollowupMode && (
                                        <Button size="sm" variant="outline" onClick={() => setIsFollowupMode(true)} className="h-8 text-xs border-blue-200 text-blue-600 hover:bg-blue-50">
                                            + Agendar Follow-up
                                        </Button>
                                    )}
                                </div>

                                {isFollowupMode ? (
                                    <div className="bg-white p-4 rounded-lg border border-blue-100 shadow-sm animate-in fade-in space-y-4">
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-slate-700">Data</label>
                                                <Input type="date" value={fupData} onChange={e => setFupData(e.target.value)} className="h-9 text-xs" />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-slate-700">Período</label>
                                                <select className="w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-xs" value={fupPeriodo} onChange={e => setFupPeriodo(e.target.value)}>
                                                    <option value="manha">Manhã (08h - 12h)</option>
                                                    <option value="tarde">Tarde (13h - 18h)</option>
                                                    <option value="noite">Noite (Após 18h)</option>
                                                    <option value="qualquer">Qualquer horário</option>
                                                </select>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-slate-700">Ação</label>
                                                <select className="w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-xs" value={fupTipoAcao} onChange={e => setFupTipoAcao(e.target.value)}>
                                                    <option value="ligacao">Ligar Novamente</option>
                                                    <option value="whatsapp">Enviar WhatsApp</option>
                                                    <option value="email">Enviar E-mail</option>
                                                    <option value="retorno_prometido">Retorno Prometido (Eles ligam)</option>
                                                    <option value="nova_tentativa">Nova Tentativa (Geral)</option>
                                                </select>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-slate-700">Prioridade</label>
                                                <select className="w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-xs" value={fupPrioridade} onChange={e => setFupPrioridade(e.target.value)}>
                                                    <option value="baixa">Baixa</option>
                                                    <option value="media">Média</option>
                                                    <option value="alta">Alta</option>
                                                    <option value="urgente">Urgente 🔥</option>
                                                </select>
                                            </div>
                                        </div>
                                        <div className="flex justify-end gap-2 pt-2 border-t border-slate-50">
                                            <Button variant="ghost" size="sm" onClick={() => setIsFollowupMode(false)} className="text-slate-500 h-8 text-xs">Cancelar</Button>
                                            <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white h-8 text-xs" onClick={handleSaveFollowup} disabled={loading || !fupData}>
                                                Salvar Follow-up
                                            </Button>
                                        </div>
                                    </div>
                                ) : leadFollowups.length > 0 ? (
                                    <div className="space-y-2">
                                        {leadFollowups.map((fup: any) => (
                                            <div key={fup.id} className={`flex items-center justify-between p-3 rounded-lg border text-xs ${fup.status === 'atrasado' ? 'bg-red-50 border-red-200' : 'bg-blue-50 border-blue-200'
                                                }`}>
                                                <div className="flex flex-col gap-0.5">
                                                    <span className="font-bold text-slate-800">
                                                        📅 {new Date(fup.data_agendada + 'T00:00:00').toLocaleDateString('pt-BR')} — {fup.periodo === 'manha' ? '☀️ Manhã' : fup.periodo === 'tarde' ? '🌅 Tarde' : fup.periodo}
                                                    </span>
                                                    <span className="text-slate-600 capitalize">{fup.tipo_acao.replace('_', ' ')} • <span className={fup.prioridade === 'urgente' || fup.prioridade === 'alta' ? 'text-rose-700 font-bold' : ''}>{fup.prioridade}</span></span>
                                                </div>
                                                <button
                                                    onClick={async () => {
                                                        // Otimista: tira da lista na hora.
                                                        setLeadFollowups(prev => prev.filter((x: any) => x.id !== fup.id));
                                                        const res = await updateColdCallFollowup(fup.id, { status: 'concluido' });
                                                        if (res.success) {
                                                            toast.success('Follow-up concluído!');
                                                            fetchLeadFollowups();
                                                        } else {
                                                            toast.error(res.error || 'Erro ao concluir follow-up.');
                                                            fetchLeadFollowups(); // volta o item se falhou
                                                        }
                                                    }}
                                                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition-colors font-bold text-[11px] border border-emerald-200"
                                                >
                                                    <CheckCircle className="w-3 h-3" />
                                                    Concluir
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="bg-amber-50 rounded-lg border border-dashed border-amber-200 p-4 text-center">
                                        <AlertTriangle size={16} className="text-amber-500 mx-auto mb-1" />
                                        <p className="text-xs text-amber-700">Nenhum follow-up futuro agendado.</p>
                                    </div>
                                )}
                            </div>

                            {/* 3. NOTES (Bottom - Chat Style) */}
                            <div className="flex-1 flex flex-col min-h-0 bg-slate-50">
                                <div className="p-4 flex-1 overflow-y-auto space-y-3 custom-scrollbar">
                                    <div className="text-center text-xs text-slate-500 py-2">Início do histórico</div>
                                    {notesHistory.map((note) => {
                                        // Evento de interacao (ligacao_feita etc) -> chip centralizado bonito.
                                        const evt = editingNoteId !== note.id ? parseInteraction(note.content) : null;
                                        if (evt) {
                                            return (
                                                <div key={note.id} className="flex justify-center">
                                                    <div className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-full border ${evt.cls}`}>
                                                        <span>{evt.emoji}</span>
                                                        {evt.label}
                                                        <span className="opacity-50 font-normal ml-1">
                                                            {new Date(note.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        }
                                        return (
                                        <div key={note.id} className="group relative flex flex-col gap-1 items-start max-w-[90%]">
                                            {editingNoteId === note.id ? (
                                                <div className="w-full bg-white p-2 rounded-lg border border-blue-200 shadow-sm">
                                                    <Textarea
                                                        value={editContent}
                                                        onChange={e => setEditContent(e.target.value)}
                                                        className="min-h-[60px] text-sm mb-2"
                                                    />
                                                    <div className="flex justify-end gap-2">
                                                        <Button size="sm" variant="ghost" onClick={cancelEditing}>Cancelar</Button>
                                                        <Button size="sm" onClick={() => handleUpdateNote(note.id)}>Salvar</Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <>
                                                    <div className="bg-white p-3 rounded-lg rounded-tl-none shadow-sm border border-slate-100 text-sm text-slate-700 pr-8 relative">
                                                        {note.content}
                                                        <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 bg-white/80 rounded px-1">
                                                            <button onClick={() => startEditing(note)} aria-label="Editar nota" className="text-slate-500 hover:text-blue-500 p-1">
                                                                <Pencil size={12} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                    <span className="text-[10px] text-slate-500 pl-1">
                                                        {note.profiles?.full_name || "Usuário"} • {new Date(note.created_at).toLocaleString('pt-BR')}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                        );
                                    })}
                                    <div ref={notesEndRef} />
                                </div>

                                <div className="p-4 bg-white border-t border-slate-200">
                                    <div className="relative">
                                        <Textarea
                                            className="w-full resize-none border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-lg pr-12 pl-4 py-3 text-sm min-h-[50px] max-h-[100px]"
                                            placeholder="Digite uma observação e pressione Enter..."
                                            value={currentNote}
                                            onChange={e => setCurrentNote(e.target.value)}
                                            onKeyDown={handleKeyDown}
                                        />
                                        <button
                                            onClick={handleSendNote}
                                            aria-label="Enviar observação"
                                            className="absolute right-2 bottom-2 flex items-center justify-center h-9 w-9 text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-full transition-colors disabled:opacity-40"
                                            disabled={!currentNote.trim()}
                                        >
                                            <Send size={16} />
                                        </button>
                                    </div>
                                    <div className="flex justify-between items-center mt-2">
                                        <p className="text-[10px] text-slate-500">Pressione Enter para enviar</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* MEETING SCHEDULING MODE - OVERLAY MODAL */}
            <Dialog open={isMeetingMode} onOpenChange={setIsMeetingMode}>
                <DialogContent className="max-w-md p-0 overflow-hidden border-none shadow-2xl bg-white rounded-xl">
                    {/* Header */}
                    <div className="bg-emerald-600 p-6 text-white relative">
                        <div className="absolute top-4 right-4">
                            <button onClick={() => setIsMeetingMode(false)} className="text-emerald-200 hover:text-white">
                                <X size={20} />
                            </button>
                        </div>
                        <div className="flex items-center gap-2 mb-1 text-emerald-100 text-sm font-medium">
                            <Calendar size={16} /> Agendamento
                        </div>
                        <h2 className="text-2xl font-bold mb-1">Criar Oportunidade</h2>
                        <p className="text-emerald-100 text-sm opacity-90">Selecione o destino deste lead no funil.</p>
                    </div>

                    {/* Body */}
                    <div className="p-6 space-y-6">
                        <div className="space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-semibold text-slate-700">Funil de Vendas</label>
                                <div className="relative">
                                    <div className="absolute left-3 top-2.5 text-slate-400"><GitPullRequest size={16} /></div>
                                    <select
                                        className="w-full bg-white border border-slate-200 rounded-lg pl-10 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-100 transition-all text-slate-700 appearance-none cursor-pointer"
                                        value={selectedPipeline}
                                        onChange={e => handlePipelineChange(e.target.value)}
                                    >
                                        {salesPipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                    </select>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-semibold text-slate-700">Etapa do Funil</label>
                                <div className="relative">
                                    <div className="absolute left-3 top-2.5 text-slate-400"><Target size={16} /></div>
                                    <select
                                        className="w-full bg-white border border-slate-200 rounded-lg pl-10 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-100 transition-all text-slate-700 appearance-none cursor-pointer"
                                        value={selectedStage}
                                        onChange={e => setSelectedStage(e.target.value)}
                                    >
                                        {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-semibold text-slate-700">Data da Reunião</label>
                                <div className="relative">
                                    <div className="absolute left-3 top-2.5 text-slate-400"><Clock size={16} /></div>
                                    <Input
                                        type="datetime-local"
                                        value={meetingDate}
                                        onChange={e => setMeetingDate(e.target.value)}
                                        className="w-full bg-white border border-slate-200 rounded-lg pl-10 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-100 transition-all text-slate-700 h-auto"
                                    />
                                </div>
                            </div>

                            {/* Google Calendar Link Button */}
                            {meetingDate && (
                                <a
                                    href={`https://calendar.google.com/calendar/render?action=TEMPLATE&text=Reunião com ${lead.nome}&details=Discussão sobre proposta comercial - Tel: ${lead.telefone}&dates=${new Date(meetingDate).toISOString().replace(/-|:|\.\d\d\d/g, "")}/${new Date(new Date(meetingDate).getTime() + 3600000).toISOString().replace(/-|:|\.\d\d\d/g, "")}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-emerald-100 bg-white text-emerald-600 hover:bg-emerald-50 text-xs font-bold transition-colors w-full"
                                >
                                    <Calendar size={14} />
                                    Abrir no Google Agenda
                                </a>
                            )}
                        </div>

                        {/* Info Box */}
                        <div className="bg-emerald-50 rounded-xl p-4 flex gap-4 border border-emerald-100">
                            <div className="mt-1 w-8 h-8 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0">
                                <Check size={16} />
                            </div>
                            <div>
                                <h4 className="text-sm font-bold text-emerald-900 mb-1">O que acontece agora?</h4>
                                <p className="text-xs text-emerald-700 leading-relaxed">
                                    O lead será movido para o Kanban na etapa selecionada e um evento de "Reunião Marcada" será registrado.
                                </p>
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-end gap-3 pt-2">
                            <Button variant="ghost" onClick={() => setIsMeetingMode(false)} className="text-slate-500 hover:text-slate-700">Cancelar</Button>
                            <Button
                                onClick={() => handleResult('reuniao_marcada')}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg shadow-lg shadow-emerald-200"
                                disabled={loading}
                            >
                                <Check size={16} className="mr-2" /> Confirmar Agendamento
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}

export const ColdLeadModal = memo(ColdLeadModalComponent);
