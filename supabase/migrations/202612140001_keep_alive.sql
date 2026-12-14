-- Maintien en activité du projet Supabase (plan Free).
-- Supabase met en pause un projet Free après une semaine sans activité.
-- La tâche GitHub Actions .github/workflows/supabase-keep-alive.yml appelle
-- public.keep_alive() deux fois par semaine : une écriture légère suffit.

create schema if not exists private;

create table if not exists private.keep_alive_pings (
  id bigint generated always as identity primary key,
  pinged_at timestamptz not null default now()
);

alter table private.keep_alive_pings enable row level security;

create or replace function public.keep_alive()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  select max(pinged_at) into v_last from private.keep_alive_pings;

  -- Au plus une écriture par heure, même si la fonction est appelée en boucle.
  if v_last is null or v_last < now() - interval '1 hour' then
    insert into private.keep_alive_pings default values;
    delete from private.keep_alive_pings where pinged_at < now() - interval '90 days';
    v_last := now();
  end if;

  return v_last;
end;
$$;

revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
