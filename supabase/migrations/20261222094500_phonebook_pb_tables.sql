-- AI Phonebook: новые таблицы рядом с исходными. Исходные таблицы не меняются.
create table public.pb_companies (
  id uuid primary key default gen_random_uuid(),
  country text,                       -- ISO2 или null, если страна неизвестна
  name text not null check (name <> ''),
  search_name text, website text, address text, linkedin_url text, procurement text,
  phones text[] not null default '{}',
  emails text[] not null default '{}',
  sources text[] not null default '{}',
  origin jsonb not null default '[]', -- из каких исходных строк собрана запись
  checked_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.pb_people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name <> ''),
  phones text[] not null default '{}',
  emails text[] not null default '{}',
  tags text[] not null default '{}',
  notes text not null default '',
  sources text[] not null default '{}',
  origin jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.pb_person_companies (   -- один человек может работать в нескольких компаниях
  person_id uuid not null references public.pb_people(id) on delete cascade,
  company_id uuid not null references public.pb_companies(id) on delete cascade,
  role text,
  primary key (person_id, company_id)
);
create table public.pb_history (            -- история общения
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.pb_people(id) on delete cascade,
  happened_on date not null default current_date,
  text text not null,
  created_at timestamptz not null default now()
);
create index on public.pb_companies (country);
create index on public.pb_person_companies (company_id);
create index on public.pb_history (person_id, happened_on desc);
-- До настройки входа таблицы закрыты полностью; правило «только владелец» добавляется вместе со входом.
alter table public.pb_companies enable row level security;
alter table public.pb_people enable row level security;
alter table public.pb_person_companies enable row level security;
alter table public.pb_history enable row level security;
revoke all on public.pb_companies, public.pb_people, public.pb_person_companies, public.pb_history from anon, authenticated;
