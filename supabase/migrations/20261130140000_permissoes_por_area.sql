-- Permissoes por pessoa: AREAS (30/11/2026).
-- Alem dos funis (allowed_pipelines), cada pessoa pode ter allowed_areas no
-- app_metadata do login. A trava restritiva de cada tabela passa a conferir a area
-- dona da tabela (cold call, disparos, webinar, e-mails, prospeccao, inteligencia,
-- configuracoes). Sem allowed_areas = todas as areas (nada muda pra quem ja usa).

-- A pessoa tem esta area? Restrito a funil = so Leads.
create or replace function public.user_area_ok(p_area text)
returns boolean language sql stable set search_path = public as $$
  select case
    when public.restricted_pipelines() is not null then p_area = 'leads'
    when jsonb_typeof(coalesce(auth.jwt(), '{}'::jsonb) -> 'app_metadata' -> 'allowed_areas') = 'array'
      then (auth.jwt() -> 'app_metadata' -> 'allowed_areas') ? p_area
    else true
  end
$$;

-- Recria a trava restritiva de todas as tabelas: escopo de funil (como antes) E area.
do $$
declare t record; expr text; area text;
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
    area := case
      when t.relname in ('cold_leads','cold_lead_notes','cold_call_followups','cold_meeting_outcomes') then 'cold_call'
      when t.relname in ('dispatch_campaigns','dispatch_recipients') then 'disparos'
      when t.relname like 'webinar\_%' then 'webinar'
      when t.relname like 'email\_%' then 'emails'
      when t.relname like 'prospeccao\_%' then 'prospeccao'
      when t.relname in ('ai_analysis','ai_settings','ai_stage_mapping','ai_lote_reserva','ai_lote_rodadas') then 'inteligencia'
      when t.relname in ('api_keys','webhook_endpoints','team_invites','tenant_integrations','meta_capi_settings') then 'configuracoes'
      else null
    end;
    execute format('drop policy if exists zz_acesso_restrito on public.%I', t.relname);
    execute format(
      'create policy zz_acesso_restrito on public.%I as restrictive for all to authenticated using (((select public.restricted_pipelines()) is null or (%s))%s) with check (((select public.restricted_pipelines()) is null or (%s))%s)',
      t.relname,
      expr, case when area is null then '' else format(' and (select public.user_area_ok(%L))', area) end,
      expr, case when area is null then '' else format(' and (select public.user_area_ok(%L))', area) end);
  end loop;
end $$;

-- Pra tela de Equipe mostrar as areas (quem manda de verdade e o app_metadata do login).
alter table public.profiles add column if not exists allowed_areas text[];

-- Desconecta a pessoa (apaga as sessoes): ao mudar permissao, ela entra de novo e o
-- login novo ja vem com as permissoes atualizadas. So a chave de servico chama.
create or replace function public.admin_revoke_user_sessions(p_user uuid)
returns void language plpgsql security definer set search_path = auth, public as $$
begin
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
end $$;
revoke all on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;

notify pgrst, 'reload schema';
