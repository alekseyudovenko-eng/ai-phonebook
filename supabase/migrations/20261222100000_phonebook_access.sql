-- Доступ к телефонной книге есть только у пользователей из private.pb_owner.
-- Регистрация сама по себе ничего не открывает.
alter table public.pb_people
  add column city text,
  add column country text,
  add column links text[] not null default '{}';

create schema if not exists private;
create table private.pb_owner (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table private.pb_owner enable row level security;

create function private.pb_is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.pb_owner where user_id = (select auth.uid())) $$;
revoke all on function private.pb_is_owner() from public;
grant usage on schema private to authenticated;
grant execute on function private.pb_is_owner() to authenticated;

create policy pb_owner_only on public.pb_companies for all to authenticated
  using ((select private.pb_is_owner())) with check ((select private.pb_is_owner()));
create policy pb_owner_only on public.pb_people for all to authenticated
  using ((select private.pb_is_owner())) with check ((select private.pb_is_owner()));
create policy pb_owner_only on public.pb_person_companies for all to authenticated
  using ((select private.pb_is_owner())) with check ((select private.pb_is_owner()));
create policy pb_owner_only on public.pb_history for all to authenticated
  using ((select private.pb_is_owner())) with check ((select private.pb_is_owner()));
grant select, insert, update, delete
  on public.pb_companies, public.pb_people, public.pb_person_companies, public.pb_history to authenticated;

-- Карточка и её компании сохраняются одной транзакцией. Права — вызывающего (RLS действует).
create function public.pb_save_person(p jsonb) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  pid uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid());
  r jsonb;
  cname text;
  cid uuid;
  keep uuid[] := '{}';
begin
  insert into public.pb_people as t (id, name, phones, emails, links, tags, city, country, notes, sources)
  values (pid, trim(p->>'name'),
    array(select jsonb_array_elements_text(coalesce(p->'phones', '[]'))),
    array(select jsonb_array_elements_text(coalesce(p->'emails', '[]'))),
    array(select jsonb_array_elements_text(coalesce(p->'links', '[]'))),
    array(select jsonb_array_elements_text(coalesce(p->'tags', '[]'))),
    nullif(trim(p->>'city'), ''), nullif(trim(p->>'country'), ''), coalesce(p->>'notes', ''),
    array(select jsonb_array_elements_text(coalesce(p->'sources', '[]'))))
  on conflict (id) do update set
    name = excluded.name, phones = excluded.phones, emails = excluded.emails, links = excluded.links,
    tags = excluded.tags, city = excluded.city, country = excluded.country, notes = excluded.notes, updated_at = now();

  for r in select * from jsonb_array_elements(coalesce(p->'companies', '[]')) loop
    cname := trim(coalesce(r->>'name', ''));
    continue when cname = '';
    cid := null;
    if coalesce(r->>'id', '') <> '' then
      select c.id into cid from public.pb_companies c where c.id = (r->>'id')::uuid and trim(c.name) = cname;
    end if;
    if cid is null then
      select c.id into cid from public.pb_companies c where lower(c.name) = lower(cname)
      order by (c.country is not distinct from nullif(trim(p->>'country'), '')) desc, c.created_at, c.id limit 1;
    end if;
    if cid is null then
      insert into public.pb_companies (name, country) values (cname, nullif(trim(p->>'country'), '')) returning id into cid;
    end if;
    insert into public.pb_person_companies (person_id, company_id, role)
    values (pid, cid, nullif(trim(r->>'role'), ''))
    on conflict (person_id, company_id) do update set role = excluded.role;
    keep := keep || cid;
  end loop;
  delete from public.pb_person_companies l where l.person_id = pid and l.company_id <> all (keep);
  return pid;
end $$;

create function public.pb_save_people(items jsonb) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare r jsonb; n integer := 0;
begin
  for r in select * from jsonb_array_elements(items) loop
    perform public.pb_save_person(r);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.pb_save_person(jsonb), public.pb_save_people(jsonb) from public, anon;
grant execute on function public.pb_save_person(jsonb), public.pb_save_people(jsonb) to authenticated;
