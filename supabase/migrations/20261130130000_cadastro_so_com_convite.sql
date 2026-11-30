-- Cadastro so entra numa conta existente com convite (30/11/2026).
--
-- O cadastro publico esta aberto e confirma na hora. O gatilho handle_new_user
-- confiava no tenant_id e no role que a PROPRIA pessoa manda no cadastro
-- (user_metadata), entao qualquer um podia se cadastrar como admin de qualquer
-- conta sabendo o id dela (o do Grupo NG e 00000000-...).
--
-- Agora o tenant_id do cadastro so vale se:
--   1. existe convite pendente (team_invites) pra esse e-mail nessa conta; o papel
--      vem do convite, nao do cadastro; ou
--   2. a conta acabou de ser criada pelo painel de admin e ainda nao tem ninguem
--      (primeiro usuario = admin do cliente novo).
-- Fora isso a pessoa ganha uma conta nova e vazia, como um cadastro comum.

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $function$
DECLARE
  new_tenant_id uuid;
  new_pipeline_id integer;
  invited_tenant_id uuid;
  meta_role text;
  v_invite_role text;
BEGIN
  BEGIN
    invited_tenant_id := nullif(new.raw_user_meta_data->>'tenant_id', '')::uuid;
  EXCEPTION WHEN others THEN
    invited_tenant_id := null;
  END;

  IF invited_tenant_id IS NOT NULL THEN
    SELECT i.role INTO v_invite_role
      FROM public.team_invites i
     WHERE lower(i.email) = lower(new.email)
       AND i.tenant_id = invited_tenant_id
       AND i.status = 'pending'
     ORDER BY i.created_at DESC
     LIMIT 1;

    IF FOUND THEN
      meta_role := CASE WHEN v_invite_role IN ('admin', 'vendedor') THEN v_invite_role ELSE 'vendedor' END;
    ELSIF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = invited_tenant_id)
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.tenant_id = invited_tenant_id) THEN
      meta_role := CASE WHEN new.raw_user_meta_data->>'role' IN ('admin', 'vendedor')
                        THEN new.raw_user_meta_data->>'role' ELSE 'admin' END;
    ELSE
      invited_tenant_id := null; -- sem convite: nao entra na conta dos outros
    END IF;
  END IF;

  IF invited_tenant_id IS NOT NULL THEN
    INSERT INTO public.profiles (id, tenant_id, role, full_name)
    VALUES (new.id, invited_tenant_id, meta_role, new.raw_user_meta_data->>'full_name');
  ELSE
    INSERT INTO public.tenants (name)
    VALUES (COALESCE(new.raw_user_meta_data->>'company_name', 'Minha Empresa'))
    RETURNING id INTO new_tenant_id;

    INSERT INTO public.profiles (id, tenant_id, role, full_name)
    VALUES (new.id, new_tenant_id, 'admin', new.raw_user_meta_data->>'full_name');

    INSERT INTO public.tenant_modules (tenant_id, module_key, enabled) VALUES
      (new_tenant_id, 'dashboard', true),
      (new_tenant_id, 'leads', true),
      (new_tenant_id, 'chat', true),
      (new_tenant_id, 'whatsapp_connect', true),
      (new_tenant_id, 'cold_call', false),
      (new_tenant_id, 'webinar', false),
      (new_tenant_id, 'emails', false);

    INSERT INTO public.pipelines (tenant_id, name, is_default)
    VALUES (new_tenant_id, 'Funil de Vendas', true)
    RETURNING id INTO new_pipeline_id;

    INSERT INTO public.stages (pipeline_id, tenant_id, name, position, is_inbox, is_won, is_lost, color) VALUES
      (new_pipeline_id, new_tenant_id, 'Lead Entrada', 0, true,  false, false, '#6366f1'),
      (new_pipeline_id, new_tenant_id, 'Qualificacao', 1, false, false, false, '#3b82f6'),
      (new_pipeline_id, new_tenant_id, 'Negociacao',   2, false, false, false, '#fbbf24'),
      (new_pipeline_id, new_tenant_id, 'Fechamento',   3, false, true,  false, '#22c55e'),
      (new_pipeline_id, new_tenant_id, 'Perdido',      4, false, false, true,  '#ef4444');

    INSERT INTO public.loss_reasons (tenant_id, name) VALUES
      (new_tenant_id, 'Sem orcamento'),
      (new_tenant_id, 'Comprou do concorrente'),
      (new_tenant_id, 'Nao era o momento'),
      (new_tenant_id, 'Nao engajou');

    INSERT INTO public.tags (tenant_id, name, color) VALUES
      (new_tenant_id, 'Quente', '#ef4444'),
      (new_tenant_id, 'Morno',  '#f59e0b'),
      (new_tenant_id, 'Frio',   '#3b82f6');
  END IF;

  RETURN new;
END;
$function$;
