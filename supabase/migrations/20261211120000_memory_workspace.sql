create table public.memory_bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  session_id text not null,
  message_id text not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  excerpt text not null check (char_length(excerpt) between 1 and 800),
  created_at timestamptz not null default now(),
  unique (user_id, session_id, message_id)
);

alter table public.memory_bookmarks enable row level security;
create policy "Own bookmarks" on public.memory_bookmarks for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.memory_bookmarks to authenticated;

create table public.memory_topic_summaries (
  memory_id bigint primary key references public.memories(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  source_ids bigint[] not null,
  created_at timestamptz not null default now()
);

alter table public.memory_topic_summaries enable row level security;
create policy "Own topic summaries" on public.memory_topic_summaries for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke insert, update, delete on public.memory_topic_summaries from public, anon, authenticated;
grant select on public.memory_topic_summaries to authenticated;

create function public.add_memory_topic_summary(p_category text, p_content text, p_source_ids bigint[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  summary_id bigint;
  source_count integer;
begin
  if auth.uid() is null or char_length(btrim(coalesce(p_content, ''))) not between 1 and 4000
      or char_length(btrim(coalesce(p_category, ''))) not between 1 and 120
      or coalesce(cardinality(p_source_ids), 0) not between 2 and 20 then
    raise exception 'Invalid topic summary';
  end if;

  select count(*) into source_count from public.memories
  where id = any(p_source_ids) and category = p_category;
  if source_count <> cardinality(p_source_ids) then
    raise exception 'Source memories changed; select them again';
  end if;

  insert into public.memories(category, content, tags)
  values (p_category, btrim(p_content), array['主题总结'])
  returning id into summary_id;
  insert into public.memory_topic_summaries(memory_id, source_ids)
  values (summary_id, p_source_ids);
  return summary_id;
end;
$$;

create function public.undo_memory_topic_summary(p_memory_id bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.memory_topic_summaries
  where memory_id = p_memory_id and user_id = auth.uid()
  for update;
  if not found then return false; end if;
  delete from public.memories where id = p_memory_id;
  return found;
end;
$$;

revoke execute on function public.add_memory_topic_summary(text, text, bigint[]) from public, anon;
revoke execute on function public.undo_memory_topic_summary(bigint) from public, anon;
grant execute on function public.add_memory_topic_summary(text, text, bigint[]) to authenticated;
grant execute on function public.undo_memory_topic_summary(bigint) to authenticated;
