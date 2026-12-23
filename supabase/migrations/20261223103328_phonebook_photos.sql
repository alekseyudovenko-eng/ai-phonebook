-- Фото людей. Отдельная таблица: существующие таблицы не меняются.
-- image — снимок для карточки, thumb — маленький квадрат для списка; оба JPEG, уменьшены на устройстве.
create table public.pb_photos (
  person_id uuid primary key references public.pb_people(id) on delete cascade,
  image text not null check (image like 'data:image/jpeg;base64,%' and length(image) <= 400000),
  thumb text not null check (thumb like 'data:image/jpeg;base64,%' and length(thumb) <= 30000),
  source text check (source ~ '^https?://' and length(source) <= 2000), -- страница, где найдено фото; null — загружено вручную
  updated_at timestamptz not null default now()
);
alter table public.pb_photos enable row level security;
revoke all on public.pb_photos from anon, authenticated;
create policy pb_owner_only on public.pb_photos for all to authenticated
  using ((select private.pb_is_owner())) with check ((select private.pb_is_owner()));
grant select, insert, update, delete on public.pb_photos to authenticated;
