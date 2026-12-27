-- Libreria: notifiche. Solo tabelle nuove con prefisso libreria_; nessuna tabella esistente cambia.
create table public.libreria_push (
  id uuid primary key default gen_random_uuid(),
  library_id uuid not null references public.libreria_libraries(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) < 1000),
  p256dh text not null check (length(p256dh) < 200),
  auth text not null check (length(auth) < 100),
  prefs jsonb not null default '{}'::jsonb,
  sent jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index libreria_push_library on public.libreria_push(library_id);
create index libreria_push_user on public.libreria_push(user_id);
alter table public.libreria_push enable row level security;
-- Ognuno vede e cambia solo i propri telefoni.
create policy libreria_push_own on public.libreria_push for all to authenticated
  using (user_id = (select auth.uid()) and public.libreria_is_member(library_id))
  with check (user_id = (select auth.uid()) and public.libreria_is_member(library_id));
revoke all on public.libreria_push from anon, authenticated;
grant select, insert, delete on public.libreria_push to authenticated;
grant update (prefs, p256dh, auth) on public.libreria_push to authenticated;

-- Chiavi riservate: nessuna regola di accesso, quindi le legge solo la funzione.
create table public.libreria_private (key text primary key, value text not null);
alter table public.libreria_private enable row level security;
revoke all on public.libreria_private from anon, authenticated;
insert into public.libreria_private values ('cron', encode(extensions.gen_random_bytes(24), 'hex'));

-- Ogni 15 minuti, e solo se c'è almeno un telefono iscritto.
select cron.schedule('libreria-avvisi', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://yhtdnfxlszkeydlnxwme.supabase.co/functions/v1/libreria-avvisi',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select value from public.libreria_private where key = 'cron')),
    body := '{"azione":"giro"}'::jsonb, timeout_milliseconds := 20000)
  where exists (select 1 from public.libreria_push);
$$);
