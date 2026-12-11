import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { rankRelatedMemories, relationTags } from './related.ts'

const SF_URL = 'https://api.siliconflow.cn/v1/embeddings'
const MODEL = 'BAAI/bge-m3'
const SILICONFLOW_API_KEY = Deno.env.get('SILICONFLOW_API_KEY') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  })

// Build lexical keywords from the query for the hybrid (vector + keyword)
// recall path. No Chinese tokenizer available on Supabase, so: ASCII
// word/number tokens (>= 2 chars) for names/terms, and 2-char bigrams from
// CJK runs (catches 咖啡 / 偏好 etc. that a pure-vector search may rank too
// low). Capped to keep the ILIKE-any set small. The RPC matches these with
// content ILIKE '%kw%' and fuses with the vector ranking via RRF.
const buildKeywords = (q: string): string[] => {
  const out = new Set<string>()
  for (const m of q.matchAll(/[a-zA-Z0-9][a-zA-Z0-9'_-]*/g)) {
    const t = m[0].toLowerCase()
    if (t.length >= 2) out.add(t)
  }
  for (const m of q.matchAll(/[一-鿿]+/g)) {
    const run = m[0]
    if (run.length === 1) out.add(run)
    for (let i = 0; i < run.length - 1; i += 1) out.add(run.slice(i, i + 2))
  }
  return Array.from(out).slice(0, 16)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method not allowed' }, 405)
  }
  let payload: {
    query?: string
    count?: number
    category?: string
    table?: string
    tags?: unknown
    days?: number
    after?: string
    before?: string
    // lean=true：跳过 period/health 附带查询（每轮自动召回用——健康数据
    // 已经每条消息注入，这里再带纯属浪费）。
    lean?: boolean
    // exclude_locked=true：排除锁定记忆（自动召回用——锁定的已常驻
    // system prompt，重复召回白占名额）。工具显式搜索不传，保持全量。
    exclude_locked?: boolean
  }
  try {
    payload = await req.json()
  } catch (_) {
    return jsonResponse({ error: 'invalid JSON body' }, 400)
  }
  const query = typeof payload.query === 'string' ? payload.query.trim() : ''
  if (!query) {
    return jsonResponse({ error: 'query required' }, 400)
  }

  if (!SILICONFLOW_API_KEY) {
    return jsonResponse({ error: 'SILICONFLOW_API_KEY not configured' }, 500)
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return jsonResponse({ error: 'Supabase env vars not configured' }, 500)
  }

  // JWT 校验,放在 embedding 调用之前——否则未鉴权请求也会触发 SiliconFlow
  // embedding(烧钱)。和 web_search 等其他 function 对齐:防 dashboard 误关
  // verify_jwt 时把额度开放给所有人。
  const authHeader = req.headers.get('Authorization') ?? req.headers.get('authorization')
  const apikey = req.headers.get('apikey')
  if (!authHeader || !apikey) {
    return jsonResponse({ error: 'missing auth headers' }, 401)
  }
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader, apikey } },
  })
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  if (userError || !user) {
    return jsonResponse({ error: 'invalid auth token' }, 401)
  }
  const count = Math.max(1, Math.min(20, Math.floor(Number(payload.count ?? 5)) || 5))
  const category = typeof payload.category === 'string' && payload.category.trim().length > 0
    ? payload.category.trim()
    : null
  const VALID_TABLES = ['memory', 'diary', 'letter', 'timeline', 'snack_post', 'snack_reply', 'session_digest']
  const filterTable = typeof payload.table === 'string' && VALID_TABLES.includes(payload.table)
    ? payload.table
    : null

  // 标签：数组，去空白、去空项
  const tags = Array.isArray(payload.tags)
    ? payload.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
    : []
  const filterTags = tags.length > 0 ? tags : null

  // 时间范围：支持 days（最近 N 天）或显式 after / before（ISO 字符串）
  let filterAfter: string | null = null
  let filterBefore: string | null = null
  if (typeof payload.days === 'number' && payload.days > 0) {
    filterAfter = new Date(Date.now() - payload.days * 86400000).toISOString()
  }
  if (typeof payload.after === 'string' && payload.after.trim().length > 0) {
    filterAfter = payload.after.trim()
  }
  if (typeof payload.before === 'string' && payload.before.trim().length > 0) {
    filterBefore = payload.before.trim()
  }

  try {
    const embedRes = await fetch(SF_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SILICONFLOW_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: MODEL, input: query }),
    })
    if (!embedRes.ok) {
      const text = await embedRes.text()
      return jsonResponse({ error: `SiliconFlow ${embedRes.status}: ${text}` })
    }
    const embedData = await embedRes.json()
    const queryEmbedding = embedData?.data?.[0]?.embedding
    if (!Array.isArray(queryEmbedding)) {
      return jsonResponse({ error: 'unexpected embedding response' })
    }

    // 混合检索：向量召回 + 关键词（ILIKE）召回，RPC 内用 RRF 融合。
    // 标签搜索时把相似度阈值降到 0（纯靠标签召回 + 相似度排序）。
    const rpcParams: Record<string, unknown> = {
      query_embedding: queryEmbedding,
      query_keywords: buildKeywords(query),
      match_count: count,
      filter_category: category,
      filter_table: filterTable,
      filter_tags: filterTags,
      filter_after: filterAfter,
      filter_before: filterBefore,
      exclude_locked: payload.exclude_locked === true,
    }
    if (filterTags) {
      rpcParams.min_similarity = 0.0
    }

    const lean = payload.lean === true
    const [searchResult, periodResult, healthResult] = await Promise.all([
      supabase.rpc('search_memories_hybrid', rpcParams),
      lean
        ? Promise.resolve(null)
        : supabase
            .from('period_tracking')
            .select('id,start_date,end_date,cycle_length,notes,created_at')
            .order('start_date', { ascending: false })
            .limit(10),
      lean
        ? Promise.resolve(null)
        : supabase
            .from('health_data')
            .select('id,date,sleep_hours,sleep_quality,heart_rate_avg,heart_rate_rest,steps,notes')
            .order('date', { ascending: false })
            .limit(7),
    ])

    if (searchResult.error) {
      return jsonResponse({ error: 'RPC: ' + searchResult.error.message })
    }

    const hits = searchResult.data ?? []
    let results = hits
    // Keep the first two direct hits. Only expand an unfiltered search across
    // shared significant tags, and ignore the expansion if its lookup fails.
    if (count >= 3 && hits.length >= 2 && !category && !filterTable && !filterTags && !filterAfter && !filterBefore) {
      try {
        const anchors = hits.slice(0, 3).filter((row: { source: string }) => row.source === 'memory')
        const tags = [...new Set<string>(anchors.flatMap((row: { tags?: string[] }) => relationTags(row.tags)))].slice(0, 16)
        if (tags.length) {
          let relatedQuery = supabase.from('memories').select('id,category,content,tags,created_at')
            .overlaps('tags', tags).order('created_at', { ascending: false }).limit(35)
          if (payload.exclude_locked === true) relatedQuery = relatedQuery.eq('locked', false)
          const related = await relatedQuery.abortSignal(AbortSignal.timeout(450))
          if (!related.error) {
            const neighbor = rankRelatedMemories(hits, related.data ?? [])[0]
            if (neighbor) results = [
              ...hits.slice(0, 2), { ...neighbor, source: 'memory', recall_path: 'shared_tags' }, ...hits.slice(2),
            ].slice(0, count)
          }
        }
      } catch {
        // A failed relation lookup must not suppress the direct search results.
      }
    }

    // Fire-and-forget: bump access_count + last_accessed_at for returned memories.
    // Auto-recall hits count too — being surfaced IS being used.
    //
    // ⚠️ 踩坑（2026-07-17 修）：supabase-js 的查询构建器是懒执行的 thenable
    // ——`void supabase.rpc(...)` 从不触发 then()，请求根本不会发出。上线一个
    // 月全库 access_count 清一色为 0 就是这个原因。Promise.resolve() 强制
    // 启动请求；EdgeRuntime.waitUntil 让它在响应返回后跑完，不拖慢搜索。
    const memoryIds = results
      .filter((r: { source?: string; id?: unknown }) => r.source === 'memory' && r.id != null)
      .map((r: { id: unknown }) => r.id)
    if (memoryIds.length > 0) {
      const bump = Promise.resolve(supabase.rpc('bump_memory_access', { ids: memoryIds })).then(
        ({ error }: { error: { message: string } | null }) => {
          if (error) console.warn('bump_memory_access failed:', error.message)
        },
      )
      const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
      if (runtime?.waitUntil) runtime.waitUntil(bump)
      else await bump
    }

    if (lean) {
      return jsonResponse({ results })
    }
    return jsonResponse({
      results,
      period_data: periodResult?.error ? [] : periodResult?.data ?? [],
      health_data: healthResult?.error ? [] : healthResult?.data ?? [],
    })
  } catch (err) {
    return jsonResponse({ error: String(err) })
  }
})
