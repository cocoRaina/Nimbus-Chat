-- Keep the existing RPC arguments and result shape. Rank by relevance,
-- then allow a small date bonus for otherwise similar matches.
CREATE OR REPLACE FUNCTION public.search_memories_hybrid(
  query_embedding vector, query_keywords text[] DEFAULT NULL::text[], match_count integer DEFAULT 5,
  filter_category text DEFAULT NULL::text, min_similarity double precision DEFAULT 0.4,
  filter_table text DEFAULT NULL::text, filter_tags text[] DEFAULT NULL::text[],
  filter_after timestamp with time zone DEFAULT NULL::timestamp with time zone,
  filter_before timestamp with time zone DEFAULT NULL::timestamp with time zone,
  exclude_locked boolean DEFAULT false)
 RETURNS TABLE(id text, source text, title text, content text, category text, tags text[], similarity double precision, created_at timestamp with time zone)
 LANGUAGE sql STABLE SET search_path TO 'public', 'extensions'
AS $function$
  WITH combined AS (
    SELECT id::text, 'memory'::text AS source, NULL::text AS title, content,
      COALESCE(category, '日常')::text AS category, COALESCE(tags, ARRAY[]::text[]) AS tags,
      1 - (embedding <=> query_embedding) AS similarity, created_at
    FROM public.memories
    WHERE embedding IS NOT NULL
      AND (NOT exclude_locked OR NOT COALESCE(locked, false))
      AND (filter_category IS NULL OR category = filter_category)
      AND (filter_table IS NULL OR filter_table = 'memory')
      AND (filter_tags IS NULL OR tags && filter_tags)
      AND (filter_after IS NULL OR created_at >= filter_after)
      AND (filter_before IS NULL OR created_at <= filter_before)
    UNION ALL
    SELECT id::text, 'diary'::text, title, content, COALESCE(mood, '日记')::text, ARRAY[]::text[],
      1 - (embedding <=> query_embedding), date::timestamptz
    FROM public.diaries
    WHERE embedding IS NOT NULL AND (filter_table IS NULL OR filter_table = 'diary')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR date::timestamptz >= filter_after)
      AND (filter_before IS NULL OR date::timestamptz <= filter_before)
    UNION ALL
    SELECT id::text, 'letter'::text, title, content, '交接信'::text, ARRAY[]::text[],
      1 - (embedding <=> query_embedding), date::timestamptz
    FROM public.handoff_letters
    WHERE embedding IS NOT NULL AND (filter_table IS NULL OR filter_table = 'letter')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR date::timestamptz >= filter_after)
      AND (filter_before IS NULL OR date::timestamptz <= filter_before)
    UNION ALL
    SELECT id::text, 'timeline'::text, title, COALESCE(description, title), COALESCE(category, '里程碑')::text, ARRAY[]::text[],
      1 - (embedding <=> query_embedding), event_date::timestamptz
    FROM public.timeline
    WHERE embedding IS NOT NULL AND (filter_table IS NULL OR filter_table = 'timeline')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR event_date::timestamptz >= filter_after)
      AND (filter_before IS NULL OR event_date::timestamptz <= filter_before)
    UNION ALL
    SELECT id::text, 'snack_post'::text, NULL::text, content, '朋友圈'::text, ARRAY[]::text[],
      1 - (embedding <=> query_embedding), created_at
    FROM public.user_posts
    WHERE embedding IS NOT NULL AND NOT is_deleted AND (filter_table IS NULL OR filter_table = 'snack_post')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR created_at >= filter_after)
      AND (filter_before IS NULL OR created_at <= filter_before)
    UNION ALL
    SELECT r.id::text, 'snack_reply'::text, NULL::text, r.content, '朋友圈回复'::text, ARRAY[]::text[],
      1 - (r.embedding <=> query_embedding), r.created_at
    FROM public.user_replies r
    WHERE r.embedding IS NOT NULL AND NOT r.is_deleted AND (filter_table IS NULL OR filter_table = 'snack_reply')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR r.created_at >= filter_after)
      AND (filter_before IS NULL OR r.created_at <= filter_before)
    UNION ALL
    SELECT d.id::text, 'session_digest'::text, NULL::text, d.content, '对话摘要'::text, ARRAY[]::text[],
      1 - (d.embedding <=> query_embedding), d.digest_date::timestamptz
    FROM public.session_digests d
    WHERE d.embedding IS NOT NULL AND (filter_table IS NULL OR filter_table = 'session_digest')
      AND filter_category IS NULL AND filter_tags IS NULL
      AND (filter_after IS NULL OR d.digest_date::timestamptz >= filter_after)
      AND (filter_before IS NULL OR d.digest_date::timestamptz <= filter_before)
  ),
  keywords AS (
    SELECT DISTINCT lower(btrim(value)) AS token
    FROM unnest(query_keywords) AS q(value)
    WHERE char_length(btrim(value)) BETWEEN 1 AND 100
  ),
  keyword_matches AS (
    SELECT c.id, c.source, c.similarity, c.created_at, m.title_hits, m.body_hits
    FROM combined c
    CROSS JOIN LATERAL (
      SELECT count(*) AS term_count,
        count(*) FILTER (WHERE strpos(lower(c.title), k.token) > 0) AS title_hits,
        count(*) FILTER (WHERE strpos(lower(c.content), k.token) > 0) AS body_hits
      FROM keywords k
    ) m
    WHERE EXISTS (SELECT 1 FROM keywords)
      AND (m.title_hits > 0 OR m.body_hits >= LEAST(2, m.term_count))
  ),
  vec AS (
    SELECT id, source, row_number() OVER (
      ORDER BY similarity DESC, created_at DESC, source, id
    ) AS rnk
    FROM combined WHERE similarity >= min_similarity
  ),
  lex AS (
    SELECT id, source, row_number() OVER (
      ORDER BY title_hits DESC, body_hits DESC, similarity DESC NULLS LAST, created_at DESC, source, id
    ) AS rnk
    FROM keyword_matches
    ORDER BY rnk
    LIMIT 50
  ),
  fused AS (
    SELECT COALESCE(v.id, l.id) AS id, COALESCE(v.source, l.source) AS source,
      COALESCE(1.5 / (60 + v.rnk), 0) + COALESCE(0.5 / (60 + l.rnk), 0) AS relevance
    FROM vec v FULL OUTER JOIN lex l ON v.id = l.id AND v.source = l.source
  )
  SELECT c.id, c.source, c.title, c.content, c.category, c.tags, c.similarity, c.created_at
  FROM fused f
  JOIN combined c ON c.id = f.id AND c.source = f.source
  ORDER BY (
      f.relevance
      + CASE
          WHEN c.similarity >= max(c.similarity) OVER () - 0.05
            THEN 0.002 * exp(-GREATEST(EXTRACT(EPOCH FROM (now() - c.created_at)), 0) / (86400.0 * 30))
          ELSE 0
        END
    ) DESC NULLS LAST,
    c.similarity DESC NULLS LAST, c.source, c.id
  LIMIT match_count;
$function$;
