import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

test('requests only the opened conversation and paginates messages sharing a timestamp', async () => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false },
  })
  const originalFetch = globalThis.fetch
  const originalWindow = globalThis.window
  const sessionId = '00000000-0000-0000-0000-000000000010'
  const createdAt = '2026-12-01T10:00:00.123456+00:00'
  const rows = ['3', '2', '1'].map((suffix) => ({
    id: '00000000-0000-0000-0000-00000000000' + suffix,
    session_id: sessionId,
    role: 'user',
    content: suffix,
    created_at: createdAt,
  }))
  const requests = []
  try {
    const config = JSON.stringify({ url: 'https://history.example', anonKey: 'test-key' })
    const memory = new Map([['nibble_supabase_config_v1', config]])
    globalThis.window = Object.assign(new EventTarget(), { localStorage: {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
      removeItem: (key) => memory.delete(key),
    } })
    globalThis.fetch = async (input) => {
      const url = new URL(String(input))
      if (!url.pathname.endsWith('/messages')) throw new Error('Unexpected navigation')
      requests.push(url.searchParams)
      if (requests.length === 3) return Response.json({ message: 'temporarily unavailable' }, { status: 503 })
      return Response.json(requests.length === 1 ? rows.slice(0, 2) : rows.slice(2))
    }
    const { fetchSessionRecentMessages } = await server.ssrLoadModule('/src/storage/supabaseSync.ts')
    const recent = await fetchSessionRecentMessages(sessionId, 2)
    const older = await fetchSessionRecentMessages(sessionId, 2, recent[1], new AbortController().signal)
    assert.deepEqual([...recent, ...older].map((row) => row.id), rows.map((row) => row.id))
    assert.equal(requests[0].get('session_id'), 'eq.' + sessionId)
    assert.equal(requests[0].get('limit'), '2')
    assert.equal(requests[0].get('order'), 'created_at.desc,id.desc')
    assert.equal(requests[1].get('or'), `(created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${recent[1].id}))`)
    await assert.rejects(fetchSessionRecentMessages(sessionId), { message: 'temporarily unavailable' })
  } finally {
    globalThis.fetch = originalFetch
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
    await server.close()
  }
})
