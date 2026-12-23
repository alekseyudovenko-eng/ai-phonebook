-- Отрасль компании. industry_guess = true: отрасль предположена по названию, в приложении помечается «вероятно».
alter table public.pb_companies
  add column industry text check (industry <> ''),
  add column industry_guess boolean not null default false;
create index on public.pb_companies (industry);
