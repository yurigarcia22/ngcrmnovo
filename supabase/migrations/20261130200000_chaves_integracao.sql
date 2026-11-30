-- Chaves de integracoes externas (ex.: bot "mapa" do Hermes). So o hash fica aqui;
-- a chave em si fica no .env de quem chama. RLS ligado e sem policy: so service role le.
create table if not exists public.chaves_integracao (
  nome text primary key,
  chave_sha256 text not null check (chave_sha256 ~ '^[0-9a-f]{64}$'),
  criada_em timestamptz not null default now()
);
alter table public.chaves_integracao enable row level security;
revoke all on public.chaves_integracao from anon, authenticated;
notify pgrst, 'reload schema';
