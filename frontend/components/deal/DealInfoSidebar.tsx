"use client";

import { useRef, useEffect, useState } from "react";
import { User, Phone, Mail, Building, Tag, Check, X, Edit2, Plus, ShoppingCart, Trash2, Calendar, Clock, MessageCircle, PhoneCall, CalendarPlus, BellPlus, Bell } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { qk } from "@/lib/query-keys";
import { taskKind, TASK_KIND_LABEL } from "@/lib/task-kind";
import { updateDeal, updateContact, addTagToDeal, removeTagFromDeal, logSystemActivity, createContactForDeal, createCompanyForDeal, upsertDealItems, addDealContact, removeDealContact, updateDealContact, rescheduleTask, completeTask, addDealMember, removeDealMember, createTask, registerTouchpoint, unregisterTouchpoint } from "@/app/actions";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useVocab } from "@/components/providers/VocabProvider";
import ContactPets from "@/components/pets/ContactPets";
import DealEmailContact from "@/components/deal/DealEmailContact";

export default function DealInfoSidebar({ deal, teamMembers, pipelines, availableTags, products = [], dealItems = [], lossReasons = [], acquisitionChannels = [] }: any) {
    const router = useRouter();
    const confirm = useConfirm();
    const vocab = useVocab();
    const isVet = vocab.mode === "vet";
    const [contact, setContact] = useState(deal.contacts || null);
    const [company, setCompany] = useState(deal.companies || null);
    const [dealValue, setDealValue] = useState(deal.value);
    const [loadingField, setLoadingField] = useState<string | null>(null);

    // Canal de aquisicao
    const [channelId, setChannelId] = useState<string>(deal.acquisition_channel_id || "");
    const [editingChannel, setEditingChannel] = useState(false);

    // Editing States (Contact)
    const [editingValue, setEditingValue] = useState(false);
    const [editingName, setEditingName] = useState(false);
    const [editingPhone, setEditingPhone] = useState(false);
    const [editingEmail, setEditingEmail] = useState(false);

    // Add New Contact State
    const [isAddingContact, setIsAddingContact] = useState(false);
    const [newContactData, setNewContactData] = useState({ name: "", phone: "", email: "", position: "" });

    // Add New Company State
    const [isAddingCompany, setIsAddingCompany] = useState(false);
    const [newCompanyName, setNewCompanyName] = useState("");

    // Products State
    const [items, setItems] = useState<any[]>(dealItems || []);
    const [isAddingProduct, setIsAddingProduct] = useState(false);

    // Temp Values (For Editing)
    const [tempValue, setTempValue] = useState(deal.value);
    const [tempName, setTempName] = useState(deal.contacts?.name || "");
    const [tempPhone, setTempPhone] = useState(deal.contacts?.phone || "");
    const [tempEmail, setTempEmail] = useState(deal.contacts?.email || "");

    const [showTagInput, setShowTagInput] = useState(false);

    // --- ACTIONS ---

    async function handleSaveValue() {
        if (tempValue === dealValue) { setEditingValue(false); return; }
        setLoadingField('value');

        const oldVal = dealValue;
        setDealValue(tempValue); // Optimistic
        setEditingValue(false);

        const res = await updateDeal(deal.id, { value: tempValue });
        if (res.success) {
            await logSystemActivity(deal.id, `Alterou o valor de R$${oldVal} para R$${tempValue}`);
            router.refresh();
        } else {
            setDealValue(oldVal); // Revert
            toast.error("Erro ao atualizar valor");
        }
        setLoadingField(null);
    }

    async function handleSaveChannel(value: string) {
        const old = channelId;
        if (value === old) { setEditingChannel(false); return; }
        setLoadingField('channel');
        setChannelId(value); // Optimistic
        setEditingChannel(false);

        const res = await updateDeal(deal.id, { acquisition_channel_id: value || null });
        if (res.success) {
            const chName = acquisitionChannels.find((c: any) => c.id === value)?.name || "nenhum";
            await logSystemActivity(deal.id, `Alterou o canal de aquisição para "${chName}"`);
            router.refresh();
        } else {
            setChannelId(old); // Revert
            toast.error("Erro ao atualizar canal");
        }
        setLoadingField(null);
    }

    async function handleSaveContactField(field: 'name' | 'phone' | 'email', value: string, setEditing: (v: boolean) => void) {
        if (!contact) return;
        if (value === contact[field]) { setEditing(false); return; }
        setLoadingField(field);

        const oldVal = contact[field];
        setContact({ ...contact, [field]: value }); // Optimistic
        setEditing(false);

        const res = await updateContact(contact.id, { [field]: value });
        if (res.success) {
            await logSystemActivity(deal.id, `Alterou ${field === 'name' ? 'nome' : field === 'phone' ? 'telefone' : 'email'} do contato para "${value}"`);
            router.refresh();
        } else {
            setContact({ ...contact, [field]: oldVal }); // Revert
            toast.error(`Erro ao atualizar ${field}`);
        }
        setLoadingField(null);
    }

    async function handleCreateContact() {
        if (!newContactData.name) { toast.warning("Nome e obrigatorio"); return; }
        setLoadingField('create_contact');

        const res = await createContactForDeal(deal.id, newContactData);
        if (res.success) {
            await logSystemActivity(deal.id, `Criou e vinculou o contato "${newContactData.name}"`);
            setContact(res.data);
            setIsAddingContact(false);
            setTempName(res.data.name);
            setTempPhone(res.data.phone);
            setTempEmail(res.data.email);
            router.refresh();
        } else {
            toast.error("Erro ao criar contato", res.error);
        }
        setLoadingField(null);
    }

    async function handleCreateCompany() {
        if (!newCompanyName) { toast.warning("Nome da empresa e obrigatorio"); return; }
        setLoadingField('create_company');

        const res = await createCompanyForDeal(deal.id, newCompanyName);
        if (res.success) {
            await logSystemActivity(deal.id, `Criou e vinculou a empresa "${newCompanyName}"`);
            setCompany(res.data);
            setIsAddingCompany(false);
            router.refresh();
        } else {
            toast.error("Erro ao criar empresa", res.error);
        }
        setLoadingField(null);
    }


    // --- PRODUCTS LOGIC ---
    // Produto de valor personalizavel (ex.: assessoria) pede o valor na hora,
    // porque cada cliente paga um preco. Os outros entram com o preco do cadastro.
    const [customFor, setCustomFor] = useState<any>(null);
    const [customValue, setCustomValue] = useState("");
    const [editingItemId, setEditingItemId] = useState<string | null>(null);
    const [editingItemValue, setEditingItemValue] = useState("");
    const brl = (n: any) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    // Salva a lista inteira e faz o valor do negocio acompanhar a soma dos itens
    // (esse valor e o que vai pra Meta como venda quando o negocio fecha).
    async function saveItems(newItems: any[], log: string) {
        const prev = items;
        setItems(newItems); // Optimistic
        const res = await upsertDealItems(deal.id, newItems);
        if (!res.success) {
            toast.error("Erro ao salvar produtos");
            setItems(prev); // Rollback
            return;
        }
        await logSystemActivity(deal.id, log);
        const newValue = newItems.reduce((sum: number, item: any) => sum + (item.quantity * Number(item.unit_price)), 0);
        if (newValue !== Number(dealValue)) {
            setDealValue(newValue);
            setTempValue(newValue);
            await updateDeal(deal.id, { value: newValue });
            syncBoard((d) => ({ ...d, value: newValue }));
        }
        router.refresh();
    }

    async function handleAddProduct(productId: string) {
        const product = products.find((p: any) => p.id === productId);
        if (!product) return;
        if (product.custom_price) {
            const atual = items.find((i: any) => i.product_id === productId);
            setCustomFor(product);
            setCustomValue(atual ? String(atual.unit_price) : "");
            return;
        }

        const existingItem = items.find((i: any) => i.product_id === productId);
        const newItems = existingItem
            ? items.map((i: any) => i.product_id === productId ? { ...i, quantity: i.quantity + 1 } : i)
            : [...items, { product_id: productId, products: product, quantity: 1, unit_price: product.price }];
        setIsAddingProduct(false);
        await saveItems(newItems, `Adicionou produto: ${product.name}`);
    }

    async function confirmCustomProduct() {
        const product = customFor;
        const valor = parseFloat(customValue);
        if (!product) return;
        if (isNaN(valor) || valor <= 0) { toast.warning("Digite o valor fechado com esse cliente."); return; }
        // Personalizavel nao soma quantidade: o valor digitado JA e o valor do cliente
        const existe = items.some((i: any) => i.product_id === product.id);
        const newItems = existe
            ? items.map((i: any) => i.product_id === product.id ? { ...i, quantity: 1, unit_price: valor } : i)
            : [...items, { product_id: product.id, products: product, quantity: 1, unit_price: valor }];
        setCustomFor(null);
        setIsAddingProduct(false);
        await saveItems(newItems, `Adicionou produto: ${product.name} (${brl(valor)})`);
    }

    async function saveItemPrice(productId: string) {
        const valor = parseFloat(editingItemValue);
        if (isNaN(valor) || valor < 0) { toast.warning("Valor inválido."); return; }
        const item = items.find((i: any) => i.product_id === productId);
        setEditingItemId(null);
        if (!item || Number(item.unit_price) === valor) return;
        const newItems = items.map((i: any) => i.product_id === productId ? { ...i, unit_price: valor } : i);
        await saveItems(newItems, `Alterou o valor de ${item.products?.name ?? "produto"}: ${brl(item.unit_price)} para ${brl(valor)}`);
    }

    async function handleRemoveProduct(productId: string) {
        const newItems = items.filter((i: any) => i.product_id !== productId);
        await saveItems(newItems, `Removeu produto`);
    }


    async function handleTagAdd(tagId: string) {
        const tag = availableTags.find((t: any) => t.id === tagId);
        if (!tag) return;

        const res = await addTagToDeal(deal.id, tagId);
        if (res.success) {
            await logSystemActivity(deal.id, `Adicionou a etiqueta "${tag.name}"`);
            router.refresh();
            setShowTagInput(false);
        }
    }

    async function handleTagRemove(tagId: string, tagName: string) {
        const ok = await confirm({
            title: "Remover etiqueta?",
            tone: "danger",
            confirmText: "Remover",
        });
        if (!ok) return;
        const res = await removeTagFromDeal(deal.id, tagId);
        if (res.success) {
            await logSystemActivity(deal.id, `Removeu a etiqueta "${tagName}"`);
            router.refresh();
        }
    }

    // Owner State (Primary)
    const [editingOwner, setEditingOwner] = useState(false);
    const [selectedOwner, setSelectedOwner] = useState(deal.owner_id || "");

    // Members State (Secondary)
    const [members, setMembers] = useState(deal.deal_members || []);
    const [isAddingMember, setIsAddingMember] = useState(false);

    async function handleSaveOwner() {
        if (selectedOwner === deal.owner_id) { setEditingOwner(false); return; }
        setLoadingField('owner');

        const newOwnerName = teamMembers.find((m: any) => m.id === selectedOwner)?.full_name || "Sem dono";

        const res = await updateDeal(deal.id, { owner_id: selectedOwner || null });
        if (res.success) {
            await logSystemActivity(deal.id, `Alterou o responsável principal para "${newOwnerName}"`);
            deal.owner_id = selectedOwner; // Optimistic update
            router.refresh();
        } else {
            toast.error("Erro ao atualizar responsavel");
            setSelectedOwner(deal.owner_id); // Revert
        }
        setEditingOwner(false);
        setLoadingField(null);
    }

    async function handleAddMember(userId: string) {
        setIsAddingMember(false);
        // Optimistic check
        if (members.some((m: any) => m.user_id === userId) || deal.owner_id === userId) return;

        const res = await addDealMember(deal.id, userId);
        if (res.success) {
            const newMemberName = teamMembers.find((m: any) => m.id === userId)?.full_name || "Novo membro";
            setMembers([...members, res.data || { user_id: userId, profiles: teamMembers.find((m: any) => m.id === userId) }]);
            await logSystemActivity(deal.id, `Adicionou responsável: ${newMemberName}`);
            router.refresh();
        } else {
            toast.error("Erro ao adicionar membro", res.error);
        }
    }

    async function handleRemoveMember(memberId: string, memberName: string) {
        const ok = await confirm({
            title: `Remover ${memberName}?`,
            description: "O membro sera desvinculado deste negocio.",
            tone: "danger",
            confirmText: "Remover",
        });
        if (!ok) return;
        setMembers(members.filter((m: any) => m.id !== memberId));
        await removeDealMember(memberId);
        await logSystemActivity(deal.id, `Removeu responsável: ${memberName}`);
        router.refresh();
    }

    // --- MULTI CONTACTS & MEETING STATE ---
    const [contacts, setContacts] = useState(deal.deal_contacts || []);
    const [newContact, setNewContact] = useState({ name: "", phone: "" });
    const [savingContact, setSavingContact] = useState(false);
    const [editingContactId, setEditingContactId] = useState<string | null>(null);
    const [editContact, setEditContact] = useState({ name: "", phone: "" });
    const [editingLegacy, setEditingLegacy] = useState(false);
    const [editLegacy, setEditLegacy] = useState({ name: "", phone: "" });

    // Meeting
    const [nextTask, setNextTask] = useState<any>(null);
    const [isRescheduling, setIsRescheduling] = useState(false);
    const [newTaskDate, setNewTaskDate] = useState("");
    const [reschedulingTaskId, setReschedulingTaskId] = useState<string | null>(null);

    // Agendamento rapido (reuniao / follow-up) direto no painel
    const [schedType, setSchedType] = useState<null | 'reuniao' | 'followup'>(null);
    const [schedDate, setSchedDate] = useState("");
    const [schedSaving, setSchedSaving] = useState(false);

    // Cadencia (pontos de contato) no painel
    const [sideTouch, setSideTouch] = useState<{ count: number; at: string | null }>({
        count: deal.touchpoints ?? 0, at: deal.last_touch_at ?? null,
    });
    const [sideTouchSaving, setSideTouchSaving] = useState(false);

    // O quadro de leads guarda os cards em cache (React Query) e esta pagina
    // nao falava com ele: contato, reuniao e follow-up marcados aqui so
    // apareciam no quadro depois de um F5. Agora corrige o card no cache na
    // hora e marca o quadro para recarregar quando voltar pra ele.
    const queryClient = useQueryClient();
    function syncBoard(patch: (d: any) => any) {
        queryClient.setQueriesData({ queryKey: qk.deals.all }, (old: any) =>
            old?.deals ? { ...old, deals: old.deals.map((d: any) => d.id === deal.id ? patch(d) : d) } : old
        );
        queryClient.invalidateQueries({ queryKey: qk.deals.all });
    }
    function syncTasks(patch: (tasks: any[]) => any[]) {
        syncBoard((d) => ({ ...d, tasks: patch(d.tasks ?? []) }));
        queryClient.invalidateQueries({ queryKey: qk.tasks.all });
    }

    function openSched(type: 'reuniao' | 'followup') {
        // default: amanha 09:00
        const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
        const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        setSchedDate(iso);
        setSchedType(type);
    }

    async function handleSchedule() {
        if (!schedType || !schedDate) { toast.warning("Escolha a data."); return; }
        setSchedSaving(true);
        const desc = schedType === 'reuniao' ? 'Reunião com o cliente' : 'Follow-up com o cliente';
        const res: any = await createTask(deal.id, desc, new Date(schedDate).toISOString());
        if (res.success) {
            await logSystemActivity(deal.id, `Agendou ${schedType === 'reuniao' ? 'reunião' : 'follow-up'} para ${new Date(schedDate).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
            const novaTarefa = { id: res.taskId, description: desc, due_date: new Date(schedDate).toISOString(), is_completed: false };
            // Atualiza o bloco na hora se virou a proxima pendencia
            if (!nextTask || new Date(schedDate).getTime() < new Date(nextTask.due_date).getTime()) {
                setNextTask(novaTarefa);
            }
            syncTasks((tasks) => [...tasks, novaTarefa]);
            toast.success(schedType === 'reuniao' ? "Reunião marcada!" : "Follow-up agendado!");
            setSchedType(null);
            router.refresh();
        } else {
            toast.error("Erro ao agendar", res.error);
        }
        setSchedSaving(false);
    }

    async function handleSideTouchpoint() {
        if (sideTouchSaving) return;
        setSideTouchSaving(true);
        const prev = sideTouch;
        setSideTouch({ count: prev.count + 1, at: new Date().toISOString() }); // otimista
        const res: any = await registerTouchpoint(deal.id);
        if (res?.success === false) {
            setSideTouch(prev);
            toast.error("Erro ao registrar contato", res.error);
        } else if (typeof res?.touchpoints === 'number') {
            const at = res.last_touch_at ?? new Date().toISOString();
            setSideTouch({ count: res.touchpoints, at });
            syncBoard((d) => ({ ...d, touchpoints: res.touchpoints, last_touch_at: at }));
            router.refresh();
        }
        setSideTouchSaving(false);
    }

    // -1: corrige clique acidental no + do card (so existe aqui no painel).
    async function handleSideUntouch() {
        if (sideTouchSaving || sideTouch.count <= 0) return;
        setSideTouchSaving(true);
        const prev = sideTouch;
        setSideTouch({ count: prev.count - 1, at: prev.count - 1 === 0 ? null : prev.at }); // otimista
        const res: any = await unregisterTouchpoint(deal.id);
        if (res?.success === false) {
            setSideTouch(prev);
            toast.error("Erro ao remover contato", res.error);
        } else if (typeof res?.touchpoints === 'number') {
            setSideTouch((s) => ({ count: res.touchpoints, at: res.touchpoints === 0 ? null : s.at }));
            syncBoard((d) => ({ ...d, touchpoints: res.touchpoints, last_touch_at: res.touchpoints === 0 ? null : d.last_touch_at }));
            router.refresh();
        }
        setSideTouchSaving(false);
    }

    // Calc Next Task on Mount
    useEffect(() => {
        if (deal.tasks && deal.tasks.length > 0) {
            const incomplete = deal.tasks.filter((t: any) => !t.is_completed);

            // Sort by due_date
            incomplete.sort((a: any, b: any) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime());

            if (incomplete.length > 0) {
                setNextTask(incomplete[0]);
                // Init date picker value
                if (incomplete[0].due_date) {
                    const d = new Date(incomplete[0].due_date);
                    const iso = new Date(d.getTime() - (d.getTimezoneOffset() * 60000)).toISOString().slice(0, 16);
                    setNewTaskDate(iso);
                }
            }
        }
    }, [deal.tasks]);

    async function handleSaveContact() {
        if (!newContact.name.trim() || savingContact) return;
        // Evita duplicata: mesmo telefone (so digitos) ja vinculado ao negocio.
        const newDigits = newContact.phone.replace(/\D/g, "");
        if (newDigits && contacts.some((c: any) => (c.phone || "").replace(/\D/g, "") === newDigits)) {
            toast.warning("Esse telefone já está nos contatos deste negócio.");
            return;
        }
        setSavingContact(true);
        const res = await addDealContact(deal.id, { name: newContact.name.trim(), phone: newContact.phone.trim() });
        if (res.success) {
            setContacts([...contacts, res.data]);
            setNewContact({ name: "", phone: "" });
            setIsAddingContact(false);
            await logSystemActivity(deal.id, `Adicionou contato secundário: ${newContact.name.trim()}`);
            router.refresh();
        } else {
            toast.error("Erro ao adicionar contato", res.error);
        }
        setSavingContact(false);
    }

    function startEditContact(c: any) {
        setEditingContactId(c.id);
        setEditContact({ name: c.name || "", phone: c.phone || "" });
    }

    async function handleUpdateContact(id: string) {
        if (!editContact.name.trim()) return;
        // Optimistic
        setContacts(contacts.map((c: any) => c.id === id ? { ...c, name: editContact.name.trim(), phone: editContact.phone.trim() } : c));
        setEditingContactId(null);
        const res = await updateDealContact(id, { name: editContact.name.trim(), phone: editContact.phone.trim() });
        if (res.success) {
            await logSystemActivity(deal.id, `Editou o contato "${editContact.name.trim()}"`);
            router.refresh();
        } else {
            toast.error("Erro ao editar contato", res.error);
        }
    }

    // Edita o contato PRINCIPAL (contato "legado" do negocio, tabela contacts).
    async function handleUpdateLegacyContact() {
        if (!contact || !editLegacy.name.trim()) return;
        const oldContact = contact;
        setContact({ ...contact, name: editLegacy.name.trim(), phone: editLegacy.phone.trim() }); // Optimistic
        setEditingLegacy(false);
        const res = await updateContact(contact.id, { name: editLegacy.name.trim(), phone: editLegacy.phone.trim() });
        if (res.success) {
            await logSystemActivity(deal.id, `Editou o contato principal "${editLegacy.name.trim()}"`);
            router.refresh();
        } else {
            setContact(oldContact); // Revert
            toast.error("Erro ao editar contato principal", res.error);
        }
    }

    async function handleRemoveContact(id: string) {
        const ok = await confirm({
            title: "Remover este contato?",
            description: "O contato sera desvinculado deste negocio.",
            tone: "danger",
            confirmText: "Remover",
        });
        if (!ok) return;
        setContacts(contacts.filter((c: any) => c.id !== id));
        await removeDealContact(id);
        await logSystemActivity(deal.id, `Removeu um contato secundário`);
        router.refresh();
    }

    async function handleSetPrimaryContact(id: string) {
        // Optimistic
        const updated = contacts.map((c: any) => ({ ...c, is_primary: c.id === id }));
        setContacts(updated);

        await updateDealContact(id, { is_primary: true });
        await logSystemActivity(deal.id, `Definiu um novo contato principal`);
        router.refresh();
    }

    async function handleReschedule() {
        if (!nextTask || !newTaskDate) return;
        await rescheduleTask(nextTask.id, newTaskDate);
        const due = new Date(newTaskDate).toISOString();
        setNextTask({ ...nextTask, due_date: due }); // Optimistic
        setIsRescheduling(false);
        syncTasks((tasks) => tasks.map((t: any) => t.id === nextTask.id ? { ...t, due_date: due } : t));
        await logSystemActivity(deal.id, `Reagendou ${TASK_KIND_LABEL[taskKind(nextTask)].toLowerCase()} para ${new Date(newTaskDate).toLocaleString('pt-BR')}`);
        router.refresh();
    }

    async function handleCompleteTask() {
        if (!nextTask) return;
        const ok = await confirm({
            title: taskKind(nextTask) === 'reuniao' ? "Concluir esta reunião?" : taskKind(nextTask) === 'followup' ? "Concluir este follow-up?" : "Concluir esta tarefa?",
            tone: "default",
            confirmText: "Concluir",
        });
        if (!ok) return;

        await completeTask(nextTask.id);

        // Optimistic remove
        setNextTask(null);
        syncTasks((tasks) => tasks.map((t: any) => t.id === nextTask.id ? { ...t, is_completed: true } : t));
        await logSystemActivity(deal.id, `Concluiu ${TASK_KIND_LABEL[taskKind(nextTask)].toLowerCase()}: ${nextTask.description || "Sem descrição"}`);
        router.refresh();
    }

    return (
        <div className="bg-white h-full border-r border-slate-200 flex flex-col">
            {/* Cabecalho da secao (as abas "Estatísticas"/"Mídia" eram botoes mortos
                sem handler — removidas ate existirem de verdade) */}
            <div className="flex border-b border-slate-100 px-4">
                <span className="px-4 py-3 text-sm font-bold text-slate-800 border-b-2 border-indigo-600">Principal</span>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">

                {/* INFO GERAL */}
                <div className="space-y-4">

                    {/* AGENDA: proxima reuniao ou follow-up. Empilhado (titulo em cima,
                        conteudo embaixo) porque em notebook o painel fica estreito: com a
                        coluna de 140px do lado, o campo de data empurrava os botoes de
                        confirmar e cancelar pra fora da tela. */}
                    <div className="space-y-2">
                        <span className="text-sm font-semibold text-slate-700 block">Agenda</span>
                        {nextTask ? (() => {
                            const kind = taskKind(nextTask);
                            const due = new Date(nextTask.due_date);
                            const now = new Date();
                            const isOverdue = due.getTime() < now.getTime();
                            const isToday = !isOverdue && due.toDateString() === now.toDateString();
                            const containerClass = isOverdue
                                ? "bg-rose-50 border-rose-200"
                                : isToday
                                    ? "bg-amber-50 border-amber-200"
                                    : "bg-sky-50 border-sky-200";
                            const iconClass = isOverdue ? "text-rose-600" : isToday ? "text-amber-600" : "text-sky-600";
                            const Icon = kind === 'followup' ? Bell : Calendar;
                            return (
                            <div className={`${containerClass} border rounded p-2 space-y-2`}>
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <Icon size={14} className={`${iconClass} shrink-0`} />
                                        <div className="flex flex-col min-w-0">
                                            <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{TASK_KIND_LABEL[kind]}</span>
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-xs font-bold text-slate-800">
                                                    {due.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}
                                                </span>
                                                {isOverdue && (
                                                    <span className="px-1 py-0 rounded text-[9px] font-bold bg-rose-600 text-white uppercase">ATRASADO</span>
                                                )}
                                                {isToday && (
                                                    <span className="px-1 py-0 rounded text-[9px] font-bold bg-amber-500 text-white uppercase">HOJE</span>
                                                )}
                                            </div>
                                            <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                                <Clock size={10} /> {due.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                            </span>
                                        </div>
                                    </div>

                                    {!isRescheduling && (
                                        <div className="flex flex-col items-end gap-1 shrink-0">
                                            <button
                                                onClick={() => {
                                                    const d = new Date(nextTask.due_date);
                                                    setNewTaskDate(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
                                                    setIsRescheduling(true);
                                                }}
                                                className="text-[10px] text-sky-700 font-bold hover:underline bg-white px-2 py-1 rounded border border-sky-200 hover:bg-sky-50 transition-colors w-full text-center"
                                            >
                                                Reagendar
                                            </button>
                                            <button onClick={handleCompleteTask} className="text-[10px] text-emerald-700 font-bold hover:underline bg-white px-2 py-1 rounded border border-emerald-200 hover:bg-emerald-50 transition-colors w-full text-center">
                                                Concluir
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {isRescheduling && (
                                    <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1">
                                        <input
                                            type="datetime-local"
                                            value={newTaskDate}
                                            onChange={e => setNewTaskDate(e.target.value)}
                                            aria-label="Nova data"
                                            className="w-full min-w-0 text-xs p-1.5 border border-slate-300 rounded bg-white"
                                        />
                                        <div className="flex gap-1.5">
                                            <button onClick={handleReschedule} aria-label="Confirmar reagendamento" className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 bg-white border border-emerald-200 px-2 py-1 rounded hover:bg-emerald-50"><Check size={12} /> Salvar</button>
                                            <button onClick={() => setIsRescheduling(false)} aria-label="Cancelar reagendamento" className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-1 rounded hover:bg-slate-50"><X size={12} /> Cancelar</button>
                                        </div>
                                    </div>
                                )}
                            </div>
                            );
                        })() : (
                            <div className="text-xs text-slate-500 italic py-1">Nada agendado</div>
                        )}

                        {/* Agendamento rapido: marcar reuniao / follow-up */}
                        {schedType ? (
                            <div className="p-2 rounded border border-slate-200 bg-slate-50 space-y-1.5 animate-in fade-in slide-in-from-top-1">
                                <span className="text-[11px] font-bold text-slate-600 block">
                                    {schedType === 'reuniao' ? '📅 Nova reunião' : '🔔 Novo follow-up'}
                                </span>
                                <input
                                    type="datetime-local"
                                    value={schedDate}
                                    onChange={(e) => setSchedDate(e.target.value)}
                                    aria-label="Data do agendamento"
                                    autoFocus
                                    className="w-full min-w-0 text-xs p-1.5 border border-slate-300 rounded bg-white"
                                />
                                <div className="flex gap-1.5">
                                    <button onClick={handleSchedule} disabled={schedSaving} aria-label="Confirmar agendamento" className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 bg-white border border-emerald-200 px-2 py-1 rounded hover:bg-emerald-50 disabled:opacity-50"><Check size={12} /> {schedSaving ? 'Salvando...' : 'Salvar'}</button>
                                    <button onClick={() => setSchedType(null)} aria-label="Cancelar agendamento" className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-1 rounded hover:bg-slate-50"><X size={12} /> Cancelar</button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex items-center gap-2 flex-wrap">
                                {/* Follow-up agendado nao impede marcar a reuniao */}
                                {(!nextTask || taskKind(nextTask) !== 'reuniao') && (
                                    <button
                                        onClick={() => openSched('reuniao')}
                                        className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-1 rounded hover:bg-sky-100 transition-colors"
                                    >
                                        <CalendarPlus size={12} /> Marcar reunião
                                    </button>
                                )}
                                <button
                                    onClick={() => openSched('followup')}
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-1 rounded hover:bg-indigo-100 transition-colors"
                                >
                                    <BellPlus size={12} /> Follow-up
                                </button>
                            </div>
                        )}
                    </div>

                    {/* CADÊNCIA (pontos de contato) */}
                    <div className="grid grid-cols-[140px_1fr] items-center gap-2 min-h-[30px]">
                        <span className="text-sm font-semibold text-slate-700">Cadência</span>
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-800">
                                <PhoneCall size={13} className="text-indigo-500" /> {sideTouch.count}
                            </span>
                            <span className="text-xs text-slate-500">
                                {sideTouch.count === 1 ? 'contato' : 'contatos'}
                                {sideTouch.at ? ` · último em ${new Date(sideTouch.at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}` : ''}
                            </span>
                            <button
                                onClick={handleSideTouchpoint}
                                disabled={sideTouchSaving}
                                className="px-2 py-0.5 rounded-full border border-indigo-200 text-indigo-700 text-[11px] font-bold hover:bg-indigo-50 transition-colors disabled:opacity-50"
                                title="Registrar +1 ponto de contato"
                            >
                                +1
                            </button>
                            {sideTouch.count > 0 && (
                                <button
                                    onClick={handleSideUntouch}
                                    disabled={sideTouchSaving}
                                    className="px-2 py-0.5 rounded-full border border-slate-200 text-slate-500 text-[11px] font-bold hover:bg-slate-50 hover:text-slate-700 transition-colors disabled:opacity-50"
                                    title="Remover 1 contato (corrige clique acidental no card)"
                                >
                                    −1
                                </button>
                            )}
                        </div>
                    </div>

                    {/* OWNERS / RESPONSÁVEIS */}
                    <div className="grid grid-cols-[140px_1fr] items-start gap-2 min-h-[30px]">
                        <div className="flex flex-col pt-1">
                            <span className="text-sm font-semibold text-slate-700">Responsáveis</span>
                        </div>

                        <div className="w-full space-y-2">
                            {/* Primary Owner */}
                            {editingOwner ? (
                                <div className="flex items-center gap-1 animate-in fade-in">
                                    <select
                                        value={selectedOwner}
                                        onChange={(e) => setSelectedOwner(e.target.value)}
                                        aria-label="Responsável principal"
                                        className="w-full border border-blue-300 rounded px-1 py-0.5 text-xs font-medium focus:outline-none"
                                        autoFocus
                                    >
                                        <option value="">Sem dono</option>
                                        {teamMembers.map((m: any) => (
                                            <option key={m.id} value={m.id}>{m.full_name}</option>
                                        ))}
                                    </select>
                                    <button onClick={handleSaveOwner} disabled={loadingField === 'owner'} aria-label="Salvar responsável" className="text-emerald-600 hover:bg-emerald-50 p-1 rounded shrink-0"><Check size={14} /></button>
                                    <button onClick={() => { setEditingOwner(false); setSelectedOwner(deal.owner_id || ""); }} aria-label="Cancelar" className="text-rose-500 hover:bg-rose-50 p-1 rounded shrink-0"><X size={14} /></button>
                                </div>
                            ) : (
                                <button type="button" aria-label="Editar responsável principal" className="w-full flex items-center justify-between group cursor-pointer hover:bg-slate-50 p-1 rounded -ml-1 text-left" onClick={() => { setSelectedOwner(deal.owner_id || ""); setEditingOwner(true); }}>
                                    <div className="flex items-center gap-2">
                                        <div className="w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center text-[10px] text-blue-700 font-bold shrink-0 border border-blue-200">
                                            {deal.owner_id && teamMembers.find((m: any) => m.id === deal.owner_id)?.full_name ? teamMembers.find((m: any) => m.id === deal.owner_id).full_name.charAt(0).toUpperCase() : "?"}
                                        </div>
                                        <span className="text-sm font-bold text-slate-700 truncate">
                                            {teamMembers.find((m: any) => m.id === deal.owner_id)?.full_name || "Sem dono"}
                                        </span>
                                        <span className="text-[9px] bg-blue-100 text-blue-800 px-1 rounded font-bold">Principal</span>
                                    </div>
                                    <Edit2 size={10} className="text-slate-400 opacity-0 group-hover:opacity-100" />
                                </button>
                            )}

                            {/* Secondary Members */}
                            {members.map((member: any) => (
                                <div key={member.id} className="flex items-center justify-between group p-1 rounded -ml-1 border border-transparent hover:border-slate-100 hover:bg-slate-50">
                                    <div className="flex items-center gap-2">
                                        <div className="w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center text-[10px] text-slate-600 font-bold shrink-0 border border-slate-200">
                                            {member.profiles?.full_name ? member.profiles.full_name.charAt(0).toUpperCase() : "?"}
                                        </div>
                                        <span className="text-sm text-slate-600 truncate">
                                            {member.profiles?.full_name || "Desconhecido"}
                                        </span>
                                    </div>
                                    <button
                                        onClick={() => handleRemoveMember(member.id, member.profiles?.full_name)}
                                        aria-label={`Remover ${member.profiles?.full_name || "membro"}`}
                                        className="text-slate-400 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            ))}

                            {/* Add Member Button */}
                            <div className="relative">
                                {!isAddingMember && (
                                    <button onClick={() => setIsAddingMember(true)} className="text-xs text-slate-600 hover:text-blue-600 font-semibold flex items-center gap-1 p-1 hover:bg-blue-50 rounded transition-colors">
                                        <Plus size={10} /> Adicionar
                                    </button>
                                )}

                                {isAddingMember && (
                                    <div className="absolute top-0 left-0 bg-white border border-slate-200 shadow-xl rounded-md p-2 z-10 w-48 max-h-48 overflow-y-auto animate-in fade-in zoom-in-95">
                                        <div className="flex justify-between items-center mb-2">
                                            <span className="text-xs font-semibold text-slate-700">Selecionar membro</span>
                                            <button onClick={() => setIsAddingMember(false)} aria-label="Fechar"><X size={12} className="text-slate-500 hover:text-rose-500" /></button>
                                        </div>
                                        {teamMembers
                                            .filter((m: any) => m.id !== deal.owner_id && !members.some((mem: any) => mem.user_id === m.id))
                                            .map((m: any) => (
                                                <button
                                                    key={m.id}
                                                    onClick={() => handleAddMember(m.id)}
                                                    className="block w-full text-left px-2 py-1.5 text-xs hover:bg-blue-50 text-slate-700 rounded mb-1"
                                                >
                                                    {m.full_name}
                                                </button>
                                            ))}
                                        {teamMembers.filter((m: any) => m.id !== deal.owner_id && !members.some((mem: any) => mem.user_id === m.id)).length === 0 && (
                                            <div className="text-xs text-slate-500 italic p-1">Todos já adicionados</div>
                                        )}
                                    </div>
                                )}
                            </div>

                        </div>
                    </div>

                    {/* VALUE */}
                    <div className="grid grid-cols-[140px_1fr] items-center gap-2 min-h-[30px]">
                        <span className="text-sm font-semibold text-slate-700">{vocab.valueLabel}</span>
                        {editingValue ? (
                            <div className="flex items-center gap-1 animate-in fade-in">
                                <input
                                    type="number"
                                    value={tempValue}
                                    onChange={e => setTempValue(Number(e.target.value))}
                                    aria-label={vocab.valueLabel}
                                    className="w-24 border border-blue-300 rounded px-1 py-0.5 text-sm font-bold"
                                    autoFocus
                                />
                                <button onClick={handleSaveValue} disabled={loadingField === 'value'} aria-label="Salvar valor" className="text-emerald-600 hover:bg-emerald-50 p-1 rounded"><Check size={14} /></button>
                                <button onClick={() => setEditingValue(false)} aria-label="Cancelar" className="text-rose-500 hover:bg-rose-50 p-1 rounded"><X size={14} /></button>
                            </div>
                        ) : (
                            <button type="button" aria-label={`Editar ${vocab.valueLabel}`} onClick={() => { setTempValue(dealValue); setEditingValue(true); }} className="flex items-center gap-1 font-bold text-slate-800 cursor-pointer hover:bg-slate-50 px-1 -ml-1 rounded group transition-colors w-fit">
                                <span className="text-xs">R$</span>
                                <span className="text-lg">{Number(dealValue).toLocaleString('pt-BR')}</span>
                                <Edit2 size={10} className="text-slate-400 opacity-0 group-hover:opacity-100" />
                            </button>
                        )}
                    </div>

                    {/* CANAL DE AQUISIÇÃO */}
                    <div className="grid grid-cols-[140px_1fr] items-center gap-2 min-h-[30px]">
                        <span className="text-sm font-semibold text-slate-700">Canal de aquisição</span>
                        {editingChannel ? (
                            <div className="flex items-center gap-1 animate-in fade-in">
                                <select
                                    value={channelId}
                                    onChange={(e) => handleSaveChannel(e.target.value)}
                                    disabled={loadingField === 'channel'}
                                    aria-label="Canal de aquisição"
                                    className="w-full border border-blue-300 rounded px-1 py-0.5 text-xs font-medium focus:outline-none"
                                    autoFocus
                                >
                                    <option value="">Sem canal</option>
                                    {acquisitionChannels.map((c: any) => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                </select>
                                <button onClick={() => setEditingChannel(false)} aria-label="Fechar" className="text-rose-500 hover:bg-rose-50 p-1 rounded shrink-0"><X size={14} /></button>
                            </div>
                        ) : (
                            <button type="button" aria-label="Editar canal de aquisição" onClick={() => setEditingChannel(true)} className="flex items-center gap-2 cursor-pointer hover:bg-slate-50 px-1 -ml-1 rounded group transition-colors w-fit">
                                {(() => {
                                    const ch = acquisitionChannels.find((c: any) => c.id === channelId);
                                    if (!ch) return <span className="text-sm text-slate-400 italic">Sem canal</span>;
                                    return (
                                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: ch.color || '#6366f1' }}>
                                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ch.color || '#6366f1' }} />
                                            {ch.name}
                                        </span>
                                    );
                                })()}
                                <Edit2 size={10} className="text-slate-400 opacity-0 group-hover:opacity-100" />
                            </button>
                        )}
                    </div>

                    {/* PETS (clinica veterinaria) */}
                    {isVet && contact?.id && (
                        <div className="-mx-6 border-t border-b border-slate-100 bg-indigo-50/20">
                            <ContactPets contactId={contact.id} />
                        </div>
                    )}

                    {/* TAGS */}
                    <div className="grid grid-cols-[140px_1fr] items-start gap-2">
                        <span className="text-sm font-semibold text-slate-700 pt-1">Etiquetas</span>
                        <div className="flex flex-wrap gap-1">
                            {deal.deal_tags?.map((dt: any) => (
                                <span key={dt.tags.id} className="bg-slate-100 group text-slate-700 text-[10px] px-2 py-0.5 rounded-sm uppercase font-bold tracking-wide flex items-center gap-1">
                                    {dt.tags.name}
                                    <button onClick={() => handleTagRemove(dt.tags.id, dt.tags.name)} aria-label={`Remover etiqueta ${dt.tags.name}`} className="text-slate-500 hover:text-rose-500 hidden group-hover:inline"><X size={10} /></button>
                                </span>
                            ))}

                            <div className="relative">
                                <button onClick={() => setShowTagInput(!showTagInput)} className="text-[10px] text-slate-600 hover:text-blue-600 font-bold uppercase border border-dashed border-slate-300 px-2 py-0.5 rounded hover:border-blue-300 transition-colors">
                                    + Tag
                                </button>
                                {showTagInput && (
                                    <div className="absolute top-full left-0 mt-1 bg-white border border-slate-200 shadow-lg rounded-md p-2 z-20 w-48 max-h-48 overflow-y-auto">
                                        <div className="text-xs font-semibold text-slate-700 mb-2">Selecionar etiqueta</div>
                                        {availableTags.filter((t: any) => !deal.deal_tags?.some((dt: any) => dt.tags.id === t.id)).map((tag: any) => (
                                            <button
                                                key={tag.id}
                                                onClick={() => handleTagAdd(tag.id)}
                                                className="flex items-center gap-2 w-full text-left px-2 py-1 text-xs hover:bg-blue-50 text-slate-700 rounded mb-1"
                                            >
                                                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                                                {tag.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* LOST REASON SECTION */}
                    <div className="grid grid-cols-[140px_1fr] items-center gap-2 min-h-[30px]">
                        <span className="text-sm font-semibold text-slate-700">Motivo de Perda</span>

                        <div className="relative w-full">
                            <select
                                aria-label="Motivo de perda"
                                className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs text-slate-700 outline-none focus:border-blue-500 transition-all cursor-pointer appearance-none truncate pr-6 hover:border-slate-300"
                                value={deal.lost_reason_id || ""}
                                onChange={async (e) => {
                                    const newId = e.target.value;
                                    const reasonName = lossReasons.find((r: any) => r.id === newId)?.name || null;

                                    const res = await updateDeal(deal.id, {
                                        lost_reason_id: newId || null,
                                        lost_reason: reasonName
                                    });

                                    if (res.success) {
                                        await logSystemActivity(deal.id, `Atualizou o motivo de perda para "${reasonName || "Nenhum"}"`);
                                        router.refresh();
                                    } else {
                                        toast.error("Erro ao atualizar motivo de perda");
                                    }
                                }}
                            >
                                <option value="">-</option>
                                {lossReasons.map((r: any) => (
                                    <option key={r.id} value={r.id}>{r.name}</option>
                                ))}
                            </select>
                            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-500">
                                <span className="text-[10px]">▼</span>
                            </div>
                        </div>
                    </div>

                    <hr className="border-slate-100" />

                    {/* PRODUTOS (NOVO) */}
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-slate-700">{vocab.productsLabel}</span>
                            <button onClick={() => { setIsAddingProduct(!isAddingProduct); setCustomFor(null); }} className="text-[10px] text-blue-600 font-bold hover:underline">+ Adicionar</button>
                        </div>

                        {isAddingProduct && (
                            <div className="bg-slate-50 p-2 rounded border border-slate-200 mb-2">
                                {customFor ? (
                                    <div className="space-y-1.5">
                                        <div className="text-xs font-semibold text-slate-700">{customFor.name}</div>
                                        <label className="block text-[11px] text-slate-500">
                                            Valor fechado com este cliente (R$)
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                autoFocus
                                                value={customValue}
                                                onChange={(e) => setCustomValue(e.target.value)}
                                                onKeyDown={(e) => { if (e.key === 'Enter') confirmCustomProduct(); }}
                                                placeholder="Ex.: 2000"
                                                className="mt-0.5 w-full min-w-0 text-xs p-1.5 border border-slate-300 rounded bg-white"
                                            />
                                        </label>
                                        <div className="flex gap-1.5">
                                            <button onClick={confirmCustomProduct} className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 bg-white border border-emerald-200 px-2 py-1 rounded hover:bg-emerald-50"><Check size={12} /> Adicionar</button>
                                            <button onClick={() => setCustomFor(null)} className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-1 rounded hover:bg-slate-50"><X size={12} /> Voltar</button>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        <div className="text-xs font-semibold text-slate-700 mb-2">Selecione um produto</div>
                                        <div className="max-h-32 overflow-y-auto space-y-1">
                                            {products.map((p: any) => (
                                                <button
                                                    key={p.id}
                                                    onClick={() => handleAddProduct(p.id)}
                                                    className="w-full text-left bg-white border border-slate-200 px-2 py-1.5 rounded text-xs hover:border-blue-300 flex justify-between gap-2"
                                                >
                                                    <span className="truncate">{p.name}</span>
                                                    {p.custom_price
                                                        ? <span className="font-bold text-amber-700 shrink-0">Valor livre</span>
                                                        : <span className="font-bold shrink-0">{brl(p.price)}</span>}
                                                </button>
                                            ))}
                                        </div>
                                    </>
                                )}
                            </div>
                        )}

                        <div className="space-y-1">
                            {items.length === 0 && <span className="text-xs text-slate-500 italic">Nenhum produto adicionado.</span>}
                            {items.map((item: any, idx: number) => {
                                const custom = !!item.products?.custom_price;
                                return (
                                <div key={idx} className="flex justify-between items-center gap-2 text-sm group">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <div className="bg-blue-50 p-1 rounded text-blue-600 shrink-0"><ShoppingCart size={12} /></div>
                                        <span className="text-slate-700 truncate">{item.products?.name} {!custom && <span className="text-slate-500 text-xs">x{item.quantity}</span>}</span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        {editingItemId === item.product_id ? (
                                            <span className="flex items-center gap-1">
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    min="0"
                                                    autoFocus
                                                    value={editingItemValue}
                                                    onChange={(e) => setEditingItemValue(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') saveItemPrice(item.product_id);
                                                        if (e.key === 'Escape') setEditingItemId(null);
                                                    }}
                                                    aria-label="Novo valor"
                                                    className="w-24 text-xs p-1 border border-slate-300 rounded"
                                                />
                                                <button onClick={() => saveItemPrice(item.product_id)} aria-label="Salvar valor" className="text-emerald-600 hover:bg-emerald-50 p-0.5 rounded"><Check size={12} /></button>
                                                <button onClick={() => setEditingItemId(null)} aria-label="Cancelar" className="text-rose-500 hover:bg-rose-50 p-0.5 rounded"><X size={12} /></button>
                                            </span>
                                        ) : custom ? (
                                            <button
                                                onClick={() => { setEditingItemId(item.product_id); setEditingItemValue(String(item.unit_price)); }}
                                                title="Clique pra alterar o valor deste cliente"
                                                className="font-medium text-slate-900 hover:text-blue-700 inline-flex items-center gap-1"
                                            >
                                                {brl(item.unit_price * item.quantity)} <Edit2 size={10} className="text-slate-400" />
                                            </button>
                                        ) : (
                                            <span className="font-medium text-slate-900">{brl(item.unit_price * item.quantity)}</span>
                                        )}
                                        <button onClick={() => handleRemoveProduct(item.product_id)} aria-label="Remover produto" className="text-slate-400 hover:text-rose-500 opacity-0 group-hover:opacity-100"><Trash2 size={12} /></button>
                                    </div>
                                </div>
                                );
                            })}
                        </div>
                    </div>

                    <hr className="border-slate-100" />

                    {/* DECISOR E INTERMEDIARIO (pro e-mail de prospeccao) */}
                    <DealEmailContact deal={deal} />

                    <hr className="border-slate-100" />

                    {/* CONTATOS */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-center">
                            <span className="text-sm font-semibold text-slate-700">Contatos</span>
                            <button className="text-[10px] text-blue-600 font-bold hover:underline flex items-center gap-1" onClick={() => setIsAddingContact(true)}>
                                <Plus size={10} /> Novo
                            </button>
                        </div>

                        {/* ADD CONTACT FORM */}
                        {isAddingContact && (
                            <div className="mb-3 bg-blue-50/50 p-2 rounded-md border border-blue-100 animate-in slide-in-from-top-2">
                                <input
                                    placeholder="Nome"
                                    aria-label="Nome do contato"
                                    className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                    value={newContact.name}
                                    onChange={e => setNewContact({ ...newContact, name: e.target.value })}
                                />
                                <input
                                    placeholder="Telefone / WhatsApp"
                                    aria-label="Telefone do contato"
                                    className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                    value={newContact.phone}
                                    onChange={e => setNewContact({ ...newContact, phone: e.target.value })}
                                />
                                <div className="flex justify-end gap-2 mt-1">
                                    <button onClick={() => setIsAddingContact(false)} className="text-xs text-slate-600">Cancelar</button>
                                    <button onClick={handleSaveContact} disabled={savingContact || !newContact.name.trim()} className="text-xs bg-blue-600 text-white px-2 py-1 rounded font-bold disabled:opacity-50">
                                        {savingContact ? "Salvando..." : "Salvar"}
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="space-y-2">
                            {/* Legacy Contact (principal) */}
                            {contact && (
                                editingLegacy ? (
                                    <div className="bg-blue-50/50 p-2 rounded-md border border-blue-200 animate-in fade-in">
                                        <input
                                            placeholder="Nome"
                                            aria-label="Editar nome do contato principal"
                                            autoFocus
                                            className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                            value={editLegacy.name}
                                            onChange={e => setEditLegacy({ ...editLegacy, name: e.target.value })}
                                        />
                                        <input
                                            placeholder="Telefone / WhatsApp"
                                            aria-label="Editar telefone do contato principal"
                                            className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                            value={editLegacy.phone}
                                            onChange={e => setEditLegacy({ ...editLegacy, phone: e.target.value })}
                                        />
                                        <div className="flex justify-end gap-2 mt-1">
                                            <button onClick={() => setEditingLegacy(false)} className="text-xs text-slate-600">Cancelar</button>
                                            <button onClick={handleUpdateLegacyContact} disabled={!editLegacy.name.trim()} className="text-xs bg-blue-600 text-white px-2 py-1 rounded font-bold disabled:opacity-50">Salvar</button>
                                        </div>
                                    </div>
                                ) : (
                                <div className="flex items-center gap-2 bg-slate-50 p-2 rounded-md border border-slate-100 group/legacy">
                                    <div className="p-1.5 bg-white rounded-full border border-slate-100 text-slate-500">
                                        <User size={14} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-xs font-bold text-slate-700 truncate">{contact.name}</div>
                                        <div className="text-[10px] text-slate-500 flex items-center gap-1">
                                            <Phone size={10} /> {contact.phone || "-"}
                                            <span className="text-[9px] bg-slate-200 text-slate-700 px-1 rounded ml-auto">Principal</span>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => { setEditLegacy({ name: contact.name || "", phone: contact.phone || "" }); setEditingLegacy(true); }}
                                        className="text-slate-400 hover:text-blue-600 p-2 rounded transition-colors opacity-0 group-hover/legacy:opacity-100"
                                        title="Editar contato"
                                        aria-label="Editar contato principal"
                                    >
                                        <Edit2 size={14} />
                                    </button>
                                    {contact.phone && (
                                    <button
                                        onClick={() => window.open(`https://wa.me/${contact.phone.replace(/\D/g, "")}`, '_blank')}
                                        className="text-emerald-600 hover:bg-emerald-50 p-2 rounded transition-colors"
                                        title="WhatsApp"
                                        aria-label="Abrir WhatsApp"
                                    >
                                        <MessageCircle size={14} />
                                    </button>
                                    )}
                                </div>
                                )
                            )}

                            {contacts.map((c: any) => (
                                editingContactId === c.id ? (
                                    /* MODO EDIÇÃO do contato */
                                    <div key={c.id} className="bg-blue-50/50 p-2 rounded-md border border-blue-200 animate-in fade-in">
                                        <input
                                            placeholder="Nome"
                                            aria-label="Editar nome do contato"
                                            autoFocus
                                            className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                            value={editContact.name}
                                            onChange={e => setEditContact({ ...editContact, name: e.target.value })}
                                        />
                                        <input
                                            placeholder="Telefone / WhatsApp"
                                            aria-label="Editar telefone do contato"
                                            className="w-full text-xs p-1 mb-1 border border-slate-300 rounded placeholder:text-slate-500"
                                            value={editContact.phone}
                                            onChange={e => setEditContact({ ...editContact, phone: e.target.value })}
                                        />
                                        <div className="flex justify-end gap-2 mt-1">
                                            <button onClick={() => setEditingContactId(null)} className="text-xs text-slate-600">Cancelar</button>
                                            <button onClick={() => handleUpdateContact(c.id)} disabled={!editContact.name.trim()} className="text-xs bg-blue-600 text-white px-2 py-1 rounded font-bold disabled:opacity-50">Salvar</button>
                                        </div>
                                    </div>
                                ) : (
                                <div key={c.id} className={`flex items-center gap-2 bg-white p-2 rounded-md border transition-colors group/item ${c.is_primary ? 'border-amber-200 bg-amber-50/30' : 'border-slate-100 hover:border-blue-100'}`}>
                                    <div className={`p-1.5 rounded-full ${c.is_primary ? 'bg-amber-100 text-amber-600' : 'bg-slate-50 text-slate-500'}`}>
                                        <User size={14} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1">
                                            <div className="text-xs font-bold text-slate-700 truncate">{c.name}</div>
                                            {c.is_primary && <div className="text-[9px] bg-amber-100 text-amber-700 px-1 rounded font-bold">Principal</div>}
                                        </div>
                                        <div className="text-[10px] text-slate-500 truncate">{c.phone}</div>
                                    </div>

                                    <button
                                        onClick={() => handleSetPrimaryContact(c.id)}
                                        className={`p-2 transition-colors ${c.is_primary ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}
                                        title="Definir como Principal"
                                        aria-label="Definir como contato principal"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill={c.is_primary ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
                                    </button>

                                    <button
                                        onClick={() => startEditContact(c)}
                                        className="text-slate-400 hover:text-blue-600 p-2 transition-colors opacity-0 group-hover/item:opacity-100"
                                        title="Editar contato"
                                        aria-label="Editar contato"
                                    >
                                        <Edit2 size={14} />
                                    </button>

                                    {c.phone && (
                                    <button
                                        onClick={() => window.open(`https://wa.me/${c.phone.replace(/\D/g, "")}`, '_blank')}
                                        className="text-slate-400 hover:text-emerald-600 p-2 transition-colors"
                                        aria-label="Abrir WhatsApp"
                                    >
                                        <MessageCircle size={14} />
                                    </button>
                                    )}
                                    <button onClick={() => handleRemoveContact(c.id)} aria-label="Remover contato" className="text-slate-400 hover:text-rose-500 p-2 opacity-0 group-hover/item:opacity-100 transition-all">
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                                )
                            ))}
                        </div>

                    </div>


                    <hr className="border-slate-100" />

                    {/* EMPRESA */}
                    <div className="space-y-3">
                        {!company && !isAddingCompany && (
                            <button type="button" className="flex items-center gap-2 cursor-pointer group text-left" onClick={() => setIsAddingCompany(true)}>
                                <div className="w-8 h-8 rounded-full border border-slate-300 flex items-center justify-center bg-white group-hover:border-blue-500 transition-colors">
                                    <Plus size={16} className="text-slate-500 group-hover:text-blue-500" />
                                </div>
                                <span className="text-slate-600 text-sm group-hover:text-blue-600 transition-colors">Adicionar empresa</span>
                            </button>
                        )}

                        {/* ADD COMPANY FORM */}
                        {!company && isAddingCompany && (
                            <div className="bg-white p-1 rounded animate-in fade-in slide-in-from-top-2">
                                <div className="flex items-center gap-2 mb-3">
                                    <div className="w-8 h-8 rounded-full border border-slate-300 flex items-center justify-center">
                                        <Plus size={16} className="text-slate-500" />
                                    </div>
                                    <input
                                        className="border-b border-blue-500 w-full text-sm p-1 focus:outline-none placeholder:text-slate-500"
                                        placeholder="Nome da empresa"
                                        aria-label="Nome da empresa"
                                        autoFocus
                                        value={newCompanyName}
                                        onChange={e => setNewCompanyName(e.target.value)}
                                    />
                                </div>

                                <div className="pl-10 flex items-center gap-3 pt-2">
                                    <button
                                        onClick={handleCreateCompany}
                                        disabled={loadingField === 'create_company'}
                                        className="bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 py-1.5 rounded font-bold"
                                    >
                                        {loadingField === 'create_company' ? "Salvando..." : "Salvar"}
                                    </button>
                                    <button onClick={() => setIsAddingCompany(false)} className="text-xs text-slate-600 hover:text-rose-500 underline decoration-dashed">cancelar</button>
                                </div>
                            </div>
                        )}

                        {company && (
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center">
                                    <Building size={16} className="text-slate-600" />
                                </div>
                                <div className="flex flex-col">
                                    <h3 className="font-bold text-slate-800 text-sm">{company.name}</h3>
                                    <span className="text-xs text-slate-500 font-medium">Empresa vinculada</span>
                                </div>
                            </div>
                        )}
                    </div>

                </div>
            </div>
        </div>
    );
}
