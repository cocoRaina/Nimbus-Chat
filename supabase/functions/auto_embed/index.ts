import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { embedMemoryTexts, memoryTextHash } from '../_shared/memoryEmbedding.ts'

const tables = new Set(['memories', 'diaries', 'handoff_letters', 'timeline', 'user_posts', 'user_replies'])
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return reply({ error: 'method not allowed' }, 405)
  const url = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const embedKey = Deno.env.get('SILICONFLOW_API_KEY')
  if (!url || !anon || !serviceKey || !embedKey) return reply({ error: 'embedding is not configured' }, 500)

  try {
    const service = createClient(url, serviceKey)
    const webhookSecret = req.headers.get('x-nimbus-embed-secret')
    let internal = false
    if (webhookSecret) {
      const { data, error } = await service.rpc('nimbus_verify_embedding_webhook', {
        candidate_hash: await memoryTextHash(webhookSecret),
      })
      if (error) return reply({ error: 'webhook verification unavailable' }, 503)
      if (data !== true) return reply({ error: 'invalid webhook credential' }, 401)
      internal = true
    }
    const authorization = req.headers.get('Authorization')
    const caller = internal ? service : createClient(url, anon, {
      global: { headers: authorization ? { Authorization: authorization } : {} },
    })
    if (!internal) {
      if (!authorization) return reply({ error: 'authentication required' }, 401)
      const { data, error } = await caller.auth.getUser()
      if (error || !data.user) return reply({ error: 'authentication required' }, 401)
    }

    const payload = await req.json()
    const table = typeof payload?.table === 'string' ? payload.table : 'memories'
    if (!tables.has(table) || (!internal && table !== 'memories')) return reply({ error: 'table not allowed' }, 403)
    const records = Array.isArray(payload?.records) ? payload.records : [payload?.record ?? payload]
    if (!internal && !Array.isArray(payload?.records)) return reply({ error: 'batch request required' }, 400)
    if (records.length > 20) return reply({ error: 'batch limit exceeded' }, 400)
    const ids = [...new Set(records.map((row: { id?: unknown } | null) => String(row?.id ?? ''))
      .filter((id: string) => /^(?:\d{1,19}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id)))]
    if (!ids.length) return reply({ embedded: 0 })

    // Fetch as the originating principal. Never index text supplied by the caller.
    const { data, error } = await caller.from(table)
      .select(table === 'timeline' ? 'id,title,description' : 'id,content')
      .in('id', ids).is('embedding', null)
    if (error) return reply({ error: 'could not read embedding source' }, 502)
    const pending = (data as unknown as Array<{ id: number | string; content?: string; title?: string; description?: string }>)
      .map((row) => ({ id: String(row.id), text: table === 'timeline' ? row.description ?? row.title ?? '' : row.content ?? '' }))
      .filter((row) => row.text.trim())
    if (!pending.length) return reply({ embedded: 0 })

    const embeddings = await embedMemoryTexts(pending.map(({ text }) => text), embedKey)
    const saved = await Promise.all(pending.map(async ({ id, text }, index) => {
      const { data, error } = await service.rpc('save_memory_embedding_if_current', {
        target_table: table, target_id: id, source_hash: await memoryTextHash(text), new_embedding: embeddings[index],
      })
      if (error) throw new Error('could not save embedding')
      return data === true
    }))
    return reply({ ok: true, embedded: saved.filter(Boolean).length })
  } catch {
    return reply({ error: 'embedding unavailable' }, 502)
  }
})
