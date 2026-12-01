-- Fila do Mapa de Oportunidades pedido de dentro do CRM.
-- Quem processa e o gerador no PC do Yuri (scripts/mapa/fila.py), pela assinatura do Claude dele.
-- Por isso so quem esta em mapa_permitidos pode pedir (regra da Anthropic: assinatura e uso individual).
create table if not exists public.mapa_pedidos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  cold_lead_id uuid not null references public.cold_leads(id) on delete cascade,
  pedido_por uuid,
  status text not null default 'na_fila'
    check (status in ('na_fila', 'processando', 'pronto', 'bloqueado', 'erro', 'cancelado')),
  progresso int not null default 0 check (progresso between 0 and 100),
  etapa text,
  resultado jsonb,
  erro text,
  criado_em timestamptz not null default now(),
  iniciado_em timestamptz,
  atualizado_em timestamptz not null default now(),
  concluido_em timestamptz
);
create index if not exists idx_mapa_pedidos_tenant on public.mapa_pedidos (tenant_id, criado_em desc);
create index if not exists idx_mapa_pedidos_fila on public.mapa_pedidos (status, criado_em) where status in ('na_fila', 'processando');
alter table public.mapa_pedidos enable row level security;
revoke all on public.mapa_pedidos from anon, authenticated;

create table if not exists public.mapa_permitidos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  criado_em timestamptz not null default now()
);
alter table public.mapa_permitidos enable row level security;
revoke all on public.mapa_permitidos from anon, authenticated;
insert into public.mapa_permitidos (user_id) values ('cc8428b0-7bac-40d0-8a27-447ffc323106') on conflict do nothing;

-- Sinal de vida do gerador (uma linha so): a pagina mostra se o PC esta ligado.
create table if not exists public.mapa_gerador (
  id int primary key default 1 check (id = 1),
  visto_em timestamptz,
  maquina text
);
alter table public.mapa_gerador enable row level security;
revoke all on public.mapa_gerador from anon, authenticated;
insert into public.mapa_gerador (id) values (1) on conflict do nothing;

notify pgrst, 'reload schema';
