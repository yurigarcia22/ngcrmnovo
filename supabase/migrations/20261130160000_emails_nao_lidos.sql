-- E-mails nao lidos (30/11/2026).
-- read_at vazio num e-mail recebido = nao lido. A sincronizacao copia o "lido" do
-- Zoho (flag \Seen) e abrir o e-mail no CRM marca como lido (e marca no Zoho tambem).

alter table public.email_messages add column if not exists read_at timestamptz;

-- O que chegou antes de hoje (conta antiga, marco) conta como lido.
update public.email_messages
   set read_at = coalesce(received_at, created_at)
 where direction = 'inbound' and read_at is null and created_at < '2026-11-30';

create index if not exists idx_email_messages_unread
  on public.email_messages (tenant_id, account_id)
  where direction = 'inbound' and read_at is null and deleted_at is null;

notify pgrst, 'reload schema';
