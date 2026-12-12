create table public.memo_items (
  id text not null default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 1 and 160),
  done boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index memo_items_user_created_idx
  on public.memo_items (user_id, created_at desc, id);

alter table public.memo_items enable row level security;
create policy "Own memo items" on public.memo_items for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.memo_items from public, anon, authenticated;
grant select, insert, update, delete on table public.memo_items to authenticated;
