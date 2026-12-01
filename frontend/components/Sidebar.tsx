"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
    LayoutDashboard,
    Users,
    MessageSquare,
    CheckSquare,
    Settings,
    LogOut,
    PanelLeftClose,
    PanelLeftOpen,
    Phone,
    Briefcase,
    Zap,
    Mail,
    Megaphone,
    PawPrint,
    CalendarDays,
    Send,
    Sparkles
, BrainCircuit, Map as IconeMapa } from "lucide-react";
import { logout } from "@/app/login/actions";
import { getUnreadCount } from "@/app/actions";
import { mapaPermitido } from "@/app/actions-mapa";
import { createClient } from "@/utils/supabase/client";
import { cn } from "@/lib/utils";
import { useVocab } from "@/components/providers/VocabProvider";

import type { TenantModulesMap } from "@/lib/modules";

export default function Sidebar({
    initialOpen = true,
    modules,
    areas = null,
}: {
    initialOpen?: boolean;
    modules: TenantModulesMap;
    /** Areas liberadas da pessoa (Configuracoes > Equipe > Permissoes); null = todas. */
    areas?: string[] | null;
}) {
    // Meu Dia, Inteligencia e Configuracoes nao sao modulos da empresa: dependem so da pessoa.
    const canSee = (area: string) => !areas || areas.includes(area);
    const [open, setOpen] = useState(initialOpen);
    const [isMounted, setIsMounted] = useState(false);
    const [unread, setUnread] = useState(0);
    const vocab = useVocab();

    // Carrega contagem de nao lidas + realtime + atualizacao do titulo
    useEffect(() => {
        let cancelled = false;
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const refresh = async () => {
            const res = await getUnreadCount();
            if (!cancelled && res.success) setUnread(res.count ?? 0);
        };
        const refreshDebounced = () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => { refresh().catch(() => {}); }, 800);
        };

        refresh();

        // Realtime restrito ao tenant atual, so INSERT (UPDATE de status nao muda contagem)
        const supabase = createClient();
        let channel: ReturnType<typeof supabase.channel> | null = null;

        supabase.auth.getUser().then(({ data }) => {
            if (!data.user || cancelled) return;
            supabase
                .from("profiles")
                .select("tenant_id")
                .eq("id", data.user.id)
                .single()
                .then(({ data: profile }) => {
                    if (cancelled || !profile?.tenant_id) return;
                    channel = supabase
                        .channel(`sidebar_unread_${profile.tenant_id}`)
                        .on(
                            "postgres_changes",
                            {
                                event: "INSERT",
                                schema: "public",
                                table: "messages",
                                filter: `tenant_id=eq.${profile.tenant_id}`,
                            },
                            refreshDebounced,
                        )
                        .subscribe();
                });
        });

        return () => {
            cancelled = true;
            if (debounceTimer) clearTimeout(debounceTimer);
            if (channel) supabase.removeChannel(channel);
        };
    }, []);

    // Atualiza o titulo do navegador quando ha mensagens nao lidas
    useEffect(() => {
        if (typeof document === "undefined") return;
        const base = "CRM NG";
        document.title = unread > 0 ? `(${unread}) ${base}` : base;
    }, [unread]);

    useEffect(() => {
        setIsMounted(true);
    }, []);

    // "Mapas" so aparece pra quem pode gerar (roda na assinatura do Claude do Yuri).
    const [podeMapa, setPodeMapa] = useState(false);
    useEffect(() => {
        mapaPermitido().then(r => setPodeMapa(!!r?.permitido)).catch(() => {});
    }, []);

    useEffect(() => {
        if (isMounted) {
            document.cookie = `sidebar_state=${open}; path=/; max-age=31536000; SameSite=Lax`;
        }
    }, [open, isMounted]);

    const pathname = usePathname();

    return (
        <nav
            suppressHydrationWarning={true}
            className={cn(
                "sticky top-0 h-screen shrink-0 border-r border-slate-200/80 bg-slate-50 flex flex-col z-50",
                isMounted ? "transition-all duration-400 cubic-bezier(0.16, 1, 0.3, 1)" : "",
                open ? "w-64" : "w-[80px]"
            )}
            style={{
                boxShadow: open ? "4px 0 24px rgba(0,0,0,0.02)" : "none"
            }}
        >
            {/* Header / Logo Area */}
            <div className={cn(
                "flex items-center mb-8 pt-6 transition-all duration-300",
                open ? "px-6 justify-between" : "px-0 justify-center flex-col gap-4"
            )}>
                <div className="flex items-center gap-3">
                    <Logo />
                    {open && (
                        <div className="flex flex-col animate-in fade-in zoom-in duration-300">
                            <span className="text-sm font-extrabold text-slate-800 tracking-tight leading-none">
                                {vocab.brandName}
                            </span>
                            <div className="flex items-center gap-1 mt-1">
                                {vocab.mode === "vet" ? (
                                    <PawPrint className="w-3 h-3 text-teal-500" />
                                ) : (
                                    <Zap className="w-3 h-3 text-emerald-500 fill-emerald-500" />
                                )}
                                <span className={`text-[10px] font-bold uppercase tracking-wider ${vocab.mode === "vet" ? "text-teal-600" : "text-emerald-600"}`}>
                                    {vocab.brandTag}
                                </span>
                            </div>
                        </div>
                    )}
                </div>

                <button
                    onClick={() => setOpen(!open)}
                    className={cn(
                        "flex items-center justify-center w-8 h-8 rounded-full border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:border-slate-300 hover:shadow-sm transition-all shadow-sm focus:outline-none",
                        !open && "absolute -right-4 top-8 z-50" // Floating button when closed
                    )}
                    title={open ? "Recolher menu" : "Expandir menu"}
                    aria-label={open ? "Recolher menu" : "Expandir menu"}
                >
                    {open ? <PanelLeftClose size={14} strokeWidth={2.5} /> : <PanelLeftOpen size={14} strokeWidth={2.5} />}
                </button>
            </div>

            {/* Navigation Links */}
            <div className="flex-1 overflow-y-auto custom-scrollbar px-4 space-y-1.5 scroll-smooth">
                {modules.dashboard && (
                    <Option
                        Icon={LayoutDashboard}
                        title="Dashboard"
                        href="/dashboard"
                        isActive={pathname === "/" || pathname === "/dashboard"}
                        open={open}
                    />
                )}

                {canSee("meu_dia") && (
                    <Option
                        Icon={CheckSquare}
                        title="Meu Dia"
                        href="/meu-dia"
                        isActive={pathname.startsWith("/meu-dia")}
                        open={open}
                    />
                )}

                {(modules.leads || modules.cold_call || modules.webinar || modules.disparos || modules.prospeccao) && open && (
                    <div className="mt-6 mb-2 ml-2 text-sm font-semibold text-slate-700">
                        {vocab.commercialSection}
                    </div>
                )}

                {modules.leads && (
                    <Option
                        Icon={Users}
                        title={vocab.leadsNav}
                        href="/leads"
                        isActive={pathname.startsWith("/leads")}
                        open={open}
                    />
                )}
                {modules.cold_call && (
                    <Option
                        Icon={Phone}
                        title="Cold Call"
                        href="/cold-call"
                        isActive={pathname.startsWith("/cold-call")}
                        open={open}
                    />
                )}
                {modules.cold_call && podeMapa && (
                    <Option
                        Icon={IconeMapa}
                        title="Mapas"
                        href="/mapas"
                        isActive={pathname.startsWith("/mapas")}
                        open={open}
                    />
                )}
                {modules.webinar && (
                    <Option
                        Icon={Megaphone}
                        title="Webinar"
                        href="/webinar"
                        isActive={pathname.startsWith("/webinar")}
                        open={open}
                    />
                )}
                {modules.disparos && (
                    <Option
                        Icon={Send}
                        title="Disparos"
                        href="/disparos"
                        isActive={pathname.startsWith("/disparos")}
                        open={open}
                    />
                )}
                {modules.prospeccao && (
                    <Option
                        Icon={Sparkles}
                        title="Prospecção"
                        href="/prospeccao"
                        isActive={pathname.startsWith("/prospeccao")}
                        open={open}
                    />
                )}
                {canSee("inteligencia") && (
                    <Option
                        Icon={BrainCircuit}
                        title="Inteligência"
                        href="/inteligencia"
                        isActive={pathname.startsWith("/inteligencia")}
                        open={open}
                    />
                )}

                {modules.veterinaria && open && (
                    <div className="mt-6 mb-2 ml-2 text-sm font-semibold text-slate-700">
                        Clínica
                    </div>
                )}
                {modules.veterinaria && (
                    <Option
                        Icon={CalendarDays}
                        title="Agenda"
                        href="/agenda"
                        isActive={pathname.startsWith("/agenda")}
                        open={open}
                    />
                )}
                {modules.veterinaria && (
                    <Option
                        Icon={PawPrint}
                        title="Pets"
                        href="/pets"
                        isActive={pathname.startsWith("/pets")}
                        open={open}
                    />
                )}

                {(modules.chat || modules.emails) && open && (
                    <div className="mt-6 mb-2 ml-2 text-sm font-semibold text-slate-700">
                        Comunicação
                    </div>
                )}

                {modules.chat && (
                    <Option
                        Icon={MessageSquare}
                        title="Conversas"
                        href="/chat"
                        isActive={pathname.startsWith("/chat")}
                        open={open}
                        notifs={unread > 0 ? unread : undefined}
                    />
                )}
                {modules.emails && (
                    <Option
                        Icon={Mail}
                        title="E-mails"
                        href="/emails"
                        isActive={pathname.startsWith("/emails")}
                        open={open}
                    />
                )}
            </div>

            {/* Footer / Settings Area */}
            <div className="p-4 mt-auto border-t border-slate-200/80 bg-slate-50">
                <div className="space-y-1.5">
                    {canSee("configuracoes") && (
                        <Option
                            Icon={Settings}
                            title="Configurações"
                            href="/settings"
                            isActive={pathname.startsWith("/settings")}
                            open={open}
                        />
                    )}
                    <button
                        onClick={() => logout()}
                        className={cn(
                            "group flex items-center w-full rounded-xl transition-all duration-200 ease-out",
                            open ? "px-3 py-2.5 h-auto text-left" : "justify-center h-12 w-12 mx-auto",
                            "text-slate-500 hover:bg-rose-50 hover:text-rose-600 border border-transparent hover:border-rose-100"
                        )}
                        title="Sair"
                    >
                        <div className={cn(
                            "flex items-center justify-center",
                            !open && "w-12 h-12"
                        )}>
                            <LogOut className="h-5 w-5 transition-transform group-hover:scale-110" strokeWidth={2} />
                        </div>
                        {open && (
                            <span className="ml-3 text-sm font-semibold truncate transition-opacity duration-200">
                                Sair da Conta
                            </span>
                        )}
                    </button>
                </div>
            </div>
        </nav>
    );
}

const Option = ({ Icon, title, href, isActive, open, notifs }: {
    Icon: any, title: string, href: string, isActive: boolean, open: boolean, notifs?: number
}) => {
    return (
        <Link
            href={href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
                "group relative flex items-center rounded-xl transition-all duration-300 ease-out",
                open ? "px-3 py-2.5" : "justify-center h-12 w-12 mx-auto",
                isActive
                    ? "bg-indigo-50/50 text-indigo-700"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-800 border border-transparent"
            )}
            title={!open ? title : undefined}
        >
            <div className={cn(
                "flex items-center justify-center relative",
                !open && "w-12 h-12"
            )}>
                <Icon
                    className={cn(
                        "h-5 w-5 transition-transform duration-300",
                        isActive ? "text-indigo-600" : "text-slate-500 group-hover:text-slate-700 group-hover:scale-105"
                    )}
                    strokeWidth={isActive ? 2.5 : 2}
                />

                {/* Micro notification dot for closed state */}
                {!open && notifs && (
                    <span
                        className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-indigo-500 border-2 border-slate-50"
                        aria-label={`${notifs} mensagens não lidas`}
                    />
                )}
            </div>

            {open && (
                <span
                    className={cn(
                        "ml-3 text-sm font-medium truncate transition-all duration-300 flex-1",
                        isActive ? "text-indigo-800 font-bold" : "text-slate-600 group-hover:text-slate-800"
                    )}
                >
                    {title}
                </span>
            )}

            {open && notifs && (
                <span
                    aria-label={`${notifs} mensagens não lidas`}
                    className={cn(
                        "ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold",
                        isActive ? "bg-indigo-100 text-indigo-700" : "bg-slate-100 text-slate-600"
                    )}
                >
                    {notifs}
                </span>
            )}
        </Link>
    );
};

const Logo = () => {
    return (
        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-white border border-slate-200/60 shadow-sm flex items-center justify-center p-1.5">
            <div className="relative w-full h-full">
                <Image
                    src="/logo-sidebar.png"
                    alt="NG Logo"
                    fill
                    className="object-contain drop-shadow-sm"
                />
            </div>
        </div>
    );
};
