-- Painel de e-mails: abertura (pixel) e resposta (Message-ID).
alter table public.email_messages add column if not exists rastreio uuid;
alter table public.email_messages add column if not exists aberturas int not null default 0;
create unique index if not exists idx_email_messages_rastreio on public.email_messages (rastreio) where rastreio is not null;
create index if not exists idx_email_messages_painel on public.email_messages (tenant_id, direction, created_at desc) where deleted_at is null;

-- Respostas ja sincronizadas: liga ao e-mail enviado pelo In-Reply-To.
update public.email_messages o
   set replied_at = r.primeira
  from (select i.tenant_id, i.in_reply_to, min(coalesce(i.received_at, i.created_at)) as primeira
          from public.email_messages i
         where i.direction = 'inbound' and i.in_reply_to is not null and i.deleted_at is null
         group by 1, 2) r
 where o.direction = 'outbound' and o.tenant_id = r.tenant_id
   and o.external_message_id = r.in_reply_to and o.replied_at is null;

notify pgrst, 'reload schema';
