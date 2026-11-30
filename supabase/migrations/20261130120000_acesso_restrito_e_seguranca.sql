-- Acesso restrito por funil + buracos de seguranca (30/11/2026).
--
-- PARTE 1 fecha o que estava aberto pra internet (chave publica do site, sem login)
-- e entre contas. Nada disso era usado pelo navegador: so o servidor (chave de
-- servico), que nao e afetado.
-- PARTE 2 cria o "usuario restrito": quem tem app_metadata.allowed_pipelines no
-- login (so o servidor grava isso) enxerga apenas os cards desses funis e mais nada.

-- =====================================================================
-- PARTE 1: buracos que ja existiam
-- =====================================================================

-- 1a. Funcoes do servidor que qualquer um podia chamar (ate sem login): criar card
--     em qualquer conta, mandar evento pro Meta, ler estatisticas etc.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = any (array[
         'ai_daily_stats','ai_hermes_parado','ai_pick_deals','ai_pick_deals_lote','ai_pilot_sync',
         'cold_lead_inc_tentativas','deal_touch','meta_capi_backfill','meta_capi_push',
         'process_pending_notifications','rehydrate_first_contact','rehydrate_from_archive',
         'webhook_open_deal'])
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- 1b. Visoes de relatorio: liam os cards de todas as contas, inclusive sem login.
revoke all on public.view_deal_totals, public.view_product_performance, public.webinar_leads_auto_paused from anon, authenticated;
grant select on public.view_deal_totals, public.view_product_performance, public.webinar_leads_auto_paused to service_role;

-- 1c. Tabelas sem trava nenhuma (o navegador nao usa; o servidor continua lendo).
alter table public.companies enable row level security;
drop policy if exists companies_tenant_isolation on public.companies;
create policy companies_tenant_isolation on public.companies
  for all
  using (tenant_id = (select public.current_tenant_id()))
  with check (tenant_id = (select public.current_tenant_id()));
alter table public.webinar_instance_state enable row level security;
alter table public.audit_logs enable row level security;
revoke all on public.companies, public.webinar_instance_state, public.audit_logs from anon;

-- 1d. Regras que deixavam usuario logado de uma conta mexer em outra conta.
--     A regra "Multitenant Isolation" (por conta) continua cobrindo o uso normal.
drop policy if exists "Users can insert deals" on public.deals;
drop policy if exists "Users can update deals" on public.deals;
drop policy if exists "Enable all access for authenticated users" on public.custom_field_definitions;
drop policy if exists "Enable delete for authenticated users" on public.deal_members;
drop policy if exists "Enable insert for authenticated users" on public.deal_members;
drop policy if exists "Enable all access for authenticated users" on public.deal_contacts;
drop policy if exists deal_contacts_tenant_isolation on public.deal_contacts;
create policy deal_contacts_tenant_isolation on public.deal_contacts
  for all
  using (exists (select 1 from public.deals d where d.id = deal_contacts.deal_id and d.tenant_id = (select public.current_tenant_id())))
  with check (exists (select 1 from public.deals d where d.id = deal_contacts.deal_id and d.tenant_id = (select public.current_tenant_id())));

-- =====================================================================
-- PARTE 2: usuario restrito a funis
-- =====================================================================

-- Funis liberados do usuario logado. null = usuario normal (sem restricao).
-- Vem do token de login (app_metadata, que so a chave de servico consegue gravar).
create or replace function public.restricted_pipelines()
returns bigint[] language sql stable set search_path = public as $$
  select case
    when jsonb_typeof(coalesce(auth.jwt(), '{}'::jsonb) -> 'app_metadata' -> 'allowed_pipelines') = 'array'
    then coalesce(
      (select array_agg(x::bigint)
         from jsonb_array_elements_text(auth.jwt() -> 'app_metadata' -> 'allowed_pipelines') as t(x)
        where x ~ '^\d+$'),
      '{}'::bigint[])
  end
$$;

-- "Conta atual" volta vazia pro usuario restrito: todas as regras por conta que ja
-- existem passam a barrar ele por padrao (cold call, disparos, metas, chat...).
create or replace function public.current_tenant_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select case when public.restricted_pipelines() is null
              then (select tenant_id from public.profiles where id = auth.uid()) end
$$;

create or replace function public.get_my_tenant_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select case when public.restricted_pipelines() is null
              then (select tenant_id from public.profiles where id = auth.uid()) end
$$;

-- Conta do usuario restrito (null pra usuario normal).
create or replace function public.restricted_tenant_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select case when public.restricted_pipelines() is not null
              then (select tenant_id from public.profiles where id = auth.uid()) end
$$;

-- Etapa / card / contato dentro dos funis liberados (sempre falso pra usuario normal).
create or replace function public.rs_stage_ok(p_stage bigint)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.stages s
     where s.id = p_stage
       and s.pipeline_id = any (public.restricted_pipelines())
       and s.tenant_id = public.restricted_tenant_id())
$$;

create or replace function public.rs_deal_ok(p_deal uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.deals d join public.stages s on s.id = d.stage_id
     where d.id = p_deal
       and d.tenant_id = public.restricted_tenant_id()
       and s.pipeline_id = any (public.restricted_pipelines()))
$$;

create or replace function public.rs_contact_ok(p_contact uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.deals d join public.stages s on s.id = d.stage_id
     where d.contact_id = p_contact
       and d.tenant_id = public.restricted_tenant_id()
       and s.pipeline_id = any (public.restricted_pipelines()))
$$;

-- Leituras liberadas pro usuario restrito (o resto ja fica barrado pela "conta atual" vazia).
drop policy if exists rs_pipelines_read on public.pipelines;
create policy rs_pipelines_read on public.pipelines for select to authenticated
  using (id = any (coalesce((select public.restricted_pipelines()), array[]::bigint[])) and tenant_id = (select public.restricted_tenant_id()));

drop policy if exists rs_stages_read on public.stages;
create policy rs_stages_read on public.stages for select to authenticated
  using (pipeline_id = any (coalesce((select public.restricted_pipelines()), array[]::bigint[])) and tenant_id = (select public.restricted_tenant_id()));

drop policy if exists rs_deals_read on public.deals;
create policy rs_deals_read on public.deals for select to authenticated
  using (tenant_id = (select public.restricted_tenant_id()) and public.rs_stage_ok(stage_id));

-- Arrastar card na tela de Leads (o navegador muda a etapa direto). So dentro dos funis dele.
drop policy if exists rs_deals_update on public.deals;
create policy rs_deals_update on public.deals for update to authenticated
  using (tenant_id = (select public.restricted_tenant_id()) and public.rs_stage_ok(stage_id))
  with check (tenant_id = (select public.restricted_tenant_id()) and public.rs_stage_ok(stage_id));

drop policy if exists rs_contacts_read on public.contacts;
create policy rs_contacts_read on public.contacts for select to authenticated
  using (tenant_id = (select public.restricted_tenant_id()) and public.rs_contact_ok(id));

drop policy if exists rs_appointments_read on public.appointments;
create policy rs_appointments_read on public.appointments for select to authenticated
  using (public.rs_contact_ok(contact_id));

drop policy if exists rs_profiles_read on public.profiles;
create policy rs_profiles_read on public.profiles for select to authenticated
  using ((select public.restricted_pipelines()) is not null and id = auth.uid());

do $$
declare t text;
begin
  -- Tabelas do card (notas, tarefas, etiquetas, itens, mensagens...): so dos cards dele.
  foreach t in array array['notes','tasks','deal_tags','deal_members','deal_contacts','deal_items','messages','deal_stage_events'] loop
    execute format('drop policy if exists rs_%s_read on public.%I', t, t);
    execute format('create policy rs_%s_read on public.%I for select to authenticated using (public.rs_deal_ok(deal_id))', t, t);
  end loop;
  -- Listas de configuracao que a tela do card mostra (so leitura).
  foreach t in array array['tags','loss_reasons','products','custom_field_definitions','acquisition_channels'] loop
    execute format('drop policy if exists rs_%s_read on public.%I', t, t);
    execute format('create policy rs_%s_read on public.%I for select to authenticated using (tenant_id = (select public.restricted_tenant_id()))', t, t);
  end loop;
end $$;

-- Trava extra em TODAS as tabelas com RLS: pro usuario restrito, qualquer regra
-- (atual ou futura) so vale dentro do escopo dele. Pra usuario normal nao muda nada.
do $$
declare t record; expr text;
begin
  for t in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    expr := case
      when t.relname = 'deals' then 'tenant_id = (select public.restricted_tenant_id()) and public.rs_stage_ok(stage_id)'
      when t.relname = 'pipelines' then 'id = any (coalesce((select public.restricted_pipelines()), array[]::bigint[])) and tenant_id = (select public.restricted_tenant_id())'
      when t.relname = 'stages' then 'pipeline_id = any (coalesce((select public.restricted_pipelines()), array[]::bigint[])) and tenant_id = (select public.restricted_tenant_id())'
      when t.relname = 'contacts' then 'tenant_id = (select public.restricted_tenant_id()) and public.rs_contact_ok(id)'
      when t.relname = 'appointments' then 'public.rs_contact_ok(contact_id)'
      when t.relname = 'profiles' then 'id = auth.uid()'
      when t.relname in ('notifications','notification_settings') then 'user_id = auth.uid()'
      when t.relname in ('notes','tasks','deal_tags','deal_members','deal_contacts','deal_items','messages','deal_stage_events') then 'public.rs_deal_ok(deal_id)'
      when t.relname in ('tags','loss_reasons','products','custom_field_definitions','acquisition_channels') then 'tenant_id = (select public.restricted_tenant_id())'
      else 'false'
    end;
    execute format('drop policy if exists zz_acesso_restrito on public.%I', t.relname);
    execute format(
      'create policy zz_acesso_restrito on public.%I as restrictive for all to authenticated using ((select public.restricted_pipelines()) is null or (%s)) with check ((select public.restricted_pipelines()) is null or (%s))',
      t.relname, expr, expr);
  end loop;
end $$;

-- Pra tela de Equipe mostrar quem e restrito (quem manda de verdade e o app_metadata do login).
alter table public.profiles add column if not exists allowed_pipeline_ids bigint[];

notify pgrst, 'reload schema';
