-- Store the project URL and authentication secret in Vault before deploying.
-- Verify against the same Vault value used by the trigger. Only the Edge
-- Function's service role may perform this check, and it receives no secret.
create function public.nimbus_verify_embedding_webhook(candidate_hash text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'nimbus_embed_webhook_secret'
      and pg_catalog.length(decrypted_secret) >= 32
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(decrypted_secret, 'UTF8')), 'hex') = candidate_hash
  );
$$;
revoke all on function public.nimbus_verify_embedding_webhook(text) from public, anon, authenticated;
grant execute on function public.nimbus_verify_embedding_webhook(text) to service_role;

create or replace function public.nimbus_queue_memory_embedding()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  project_url text;
  webhook_secret text;
begin
  if new.embedding is not null then return new; end if;
  select decrypted_secret into project_url from vault.decrypted_secrets where name = 'nimbus_project_url';
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name = 'nimbus_embed_webhook_secret';
  if project_url is null or coalesce(length(webhook_secret), 0) < 32 then return new; end if;
  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/auto_embed',
    body := jsonb_build_object('table', tg_table_name, 'id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-nimbus-embed-secret', webhook_secret),
    timeout_milliseconds := 15000
  );
  return new;
end;
$$;
revoke all on function public.nimbus_queue_memory_embedding() from public, anon, authenticated;

-- Replace the deployed trigger names, retaining the existing null-vector
-- backfill job. Ordinary writes and the retry job use the same authenticated path.
drop trigger if exists memories_auto_embed on public.memories;
drop trigger if exists memories_auto_embed_update on public.memories;
drop trigger if exists auto_embed_diary_trigger on public.diaries;
drop trigger if exists auto_embed_handoff_letter_trigger on public.handoff_letters;
drop trigger if exists auto_embed_timeline_trigger on public.timeline;
drop trigger if exists auto_embed_user_post_trigger on public.user_posts;
drop trigger if exists auto_embed_user_reply_trigger on public.user_replies;

do $$
declare rel text;
begin
  foreach rel in array array['memories','diaries','handoff_letters','timeline','user_posts','user_replies'] loop
    execute format(
      'create trigger nimbus_memory_embedding after insert or update on public.%I
       for each row when (new.embedding is null)
       execute function public.nimbus_queue_memory_embedding()', rel
    );
  end loop;
end;
$$;

create function public.save_memory_embedding_if_current(
  target_table text, target_id text, source_hash text, new_embedding extensions.vector
) returns boolean language plpgsql set search_path = '' as $$
declare
  content_expression text;
  affected integer;
  id_type text;
begin
  if target_table not in ('memories','diaries','handoff_letters','timeline','user_posts','user_replies','session_digests')
    or target_table is null then return false; end if;
  content_expression := case when target_table = 'timeline' then 'coalesce(description, title)' else 'content' end;
  -- Existing tables have a mix of bigint and UUID identifiers. Retain PK index lookup.
  select pg_catalog.format_type(a.atttypid, null) into id_type
    from pg_catalog.pg_attribute a
    where a.attrelid = pg_catalog.to_regclass('public.' || target_table) and a.attname = 'id';
  if id_type not in ('bigint', 'integer', 'uuid') or id_type is null then return false; end if;
  execute format(
    'update public.%I set embedding = $3
       where id = $1::%s and embedding is null
       and encode(sha256(convert_to(%s, ''UTF8'')), ''hex'') = $2',
    target_table, id_type, content_expression
  ) using target_id, source_hash, new_embedding;
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;
revoke all on function public.save_memory_embedding_if_current(text,text,text,extensions.vector) from public, anon, authenticated;
grant execute on function public.save_memory_embedding_if_current(text,text,text,extensions.vector) to service_role;

alter table public.memory_entries
  add column if not exists source_excerpt text,
  add column if not exists source_dates date[],
  add column if not exists consolidation_week date,
  add column if not exists consolidation_slot smallint;

create unique index memory_entries_weekly_slot_idx
  on public.memory_entries (user_id, consolidation_week, consolidation_slot);

-- Apply a revision with its old value and evidence in a single transaction.
-- A concurrent edit or a protected core memory stays untouched.
create function public.apply_extracted_memory_revision(
  memory_id bigint, old_content text, replacement text, evidence text
) returns boolean language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null or char_length(btrim(coalesce(evidence, ''))) not between 1 and 480
    or char_length(btrim(coalesce(replacement, ''))) not between 8 and 1500 then return false; end if;
  update public.memories m
    set content = replacement, embedding = null, updated_at = now()
    where m.id = memory_id and m.content = old_content and not coalesce(m.locked, false);
  if not found then return false; end if;
  insert into public.memory_entries (
    user_id, content, source, status, revises_memory_id, revises_old_content, source_excerpt
  ) values (auth.uid(), replacement, 'ai_suggested', 'confirmed', memory_id, old_content, evidence);
  return true;
end;
$$;
revoke all on function public.apply_extracted_memory_revision(bigint,text,text,text) from public, anon;
grant execute on function public.apply_extracted_memory_revision(bigint,text,text,text) to authenticated;

-- Concurrent extraction batches and retries share an exact duplicate check
-- across the entire permanent memory store.
create function public.insert_extracted_memories(entries text[], activation real, valence_score real)
returns text[] language plpgsql set search_path = '' as $$
declare
  saved text[] := array[]::text[];
  item text;
  item_key text;
begin
  if auth.uid() is null then return saved; end if;
  perform pg_advisory_xact_lock(hashtextextended('nimbus:auto_memory_insert', 0));
  foreach item in array coalesce(entries[1:10], array[]::text[]) loop
    item := btrim(item);
    if char_length(item) not between 8 and 1500 or item is null then continue; end if;
    item_key := lower(regexp_replace(item, '[[:punct:][:space:]，。！？、；：‘’“”]+', '', 'g'));
    if item_key = '' or exists (
      select 1 from public.memories m
      where lower(regexp_replace(m.content, '[[:punct:][:space:]，。！？、；：‘’“”]+', '', 'g')) = item_key
    ) then continue; end if;
    insert into public.memories (content, category, tags, source, arousal, valence)
      values (item, '自动提取', array['auto'], 'auto', activation, valence_score);
    insert into public.memory_entries (user_id, content, source, status)
      values (auth.uid(), item, 'ai_suggested', 'confirmed');
    saved := array_append(saved, item);
  end loop;
  return saved;
end;
$$;
revoke all on function public.insert_extracted_memories(text[],real,real) from public, anon;
grant execute on function public.insert_extracted_memories(text[],real,real) to authenticated;
