-- Contato pro e-mail (30/11/2026).
-- Cold Call guarda em custom_fields: decisor_nome, decisor_telefone (ja existiam),
-- decisor_email, intermediario_nome e nome_curto. O lead normal guarda em custom_values:
-- responsible_name, responsible_direct_phone (ja existiam), responsible_email,
-- intermediario_nome e nome_curto. A conversao Cold Call -> lead passa a levar os novos.

CREATE OR REPLACE FUNCTION public.cold_lead_auto_convert_to_deal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  won_check boolean;
  target_stage_id bigint;
  v_contact uuid;
  v_deal uuid;
  v_phone text;
  v_cv jsonb := '{}'::jsonb;
begin
  if new.stage_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.stage_id is not distinct from old.stage_id then return new; end if;

  select s.is_won into won_check from stages s where s.id = new.stage_id;
  if won_check is not true then return new; end if;

  -- ja convertido e o deal segue aberto: nao duplica
  if new.converted_deal_id is not null
     and exists (select 1 from deals where id = new.converted_deal_id and status = 'open') then
    return new;
  end if;

  select s.id into target_stage_id
    from stages s join pipelines p on p.id = s.pipeline_id
   where p.tenant_id = new.tenant_id and p.kind = 'deals' and p.is_default = true
   order by s.is_inbox desc nulls last, s.position
   limit 1;
  if target_stage_id is null then return new; end if;

  v_phone := public.br_phone_canonical(new.telefone);
  select id into v_contact from contacts
   where tenant_id = new.tenant_id
     and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = any (public.br_phone_variants(new.telefone))
   order by (regexp_replace(coalesce(phone, ''), '\D', '', 'g') = v_phone) desc, created_at
   limit 1;
  if v_contact is null then
    insert into contacts (tenant_id, name, phone, email)
    values (new.tenant_id, coalesce(nullif(trim(new.nome), ''), v_phone), v_phone, new.email)
    returning id into v_contact;
  end if;

  select id into v_deal from deals
   where tenant_id = new.tenant_id and contact_id = v_contact and status = 'open'
   order by created_at desc limit 1;

  if v_deal is null then
    if new.custom_fields ? 'decisor_nome' then v_cv := v_cv || jsonb_build_object('responsible_name', new.custom_fields->>'decisor_nome'); end if;
    if new.custom_fields ? 'decisor_telefone' then v_cv := v_cv || jsonb_build_object('responsible_direct_phone', new.custom_fields->>'decisor_telefone'); end if;
    if new.custom_fields ? 'decisor_email' then v_cv := v_cv || jsonb_build_object('responsible_email', new.custom_fields->>'decisor_email'); end if;
    if new.custom_fields ? 'intermediario_nome' then v_cv := v_cv || jsonb_build_object('intermediario_nome', new.custom_fields->>'intermediario_nome'); end if;
    if new.custom_fields ? 'nome_curto' then v_cv := v_cv || jsonb_build_object('nome_curto', new.custom_fields->>'nome_curto'); end if;
    insert into deals (tenant_id, contact_id, stage_id, owner_id, title, status, value, custom_values)
    values (new.tenant_id, v_contact, target_stage_id, new.responsavel_id,
            coalesce(nullif(trim(new.nome), ''), v_phone), 'open', 0,
            case when v_cv = '{}'::jsonb then null else v_cv end)
    returning id into v_deal;

    insert into notes (deal_id, content, tenant_id, created_at)
    select v_deal, '[Histórico Cold Call]: ' || n.content, new.tenant_id, n.created_at
      from cold_lead_notes n where n.cold_lead_id = new.id order by n.created_at;
  end if;

  new.converted_deal_id := v_deal;
  return new;
end $function$;
