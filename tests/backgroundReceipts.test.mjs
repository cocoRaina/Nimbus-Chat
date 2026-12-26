import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { relayCacheMode, reconcileReceipts } from '../src/chat/backgroundReceipts.ts'
import { runBackgroundChat } from '../vps/backgroundChatModel.mjs'
import { requestPayload, selectBackgroundChatRoute } from '../vps/backgroundChat.js'

test('a delayed acknowledgement cannot undo completion or cancellation', () => {
  const queued = { id: 'one', createdAt: '1', status: 'queued' }
  for (const status of ['running', 'done', 'cancelled', 'error']) {
    const current = { ...queued, status }
    assert.deepEqual(reconcileReceipts([current], [queued]), [current])
  }
})
test('a poll retains only newer receipts and drops expired history', () => {
  const old = { id: 'old', createdAt: '1', status: 'done' }
  const fresh = { id: 'new', createdAt: '3', status: 'queued', batchMessageIds: ['a', 'b'] }
  const other = { id: 'other', createdAt: '2', status: 'done' }
  assert.deepEqual(reconcileReceipts([old, fresh], [other], [old]), [other, fresh])
})
test('non-Anthropic routes ignore stale switches, VPS rejects unsupported modes', () => {
  for (const format of ['openai', 'gemini']) {
    assert.equal(relayCacheMode('msuicode', format, true, true), undefined)
  }
  assert.equal(relayCacheMode('openrouter', 'anthropic', true, false), undefined)
  assert.equal(selectBackgroundChatRoute({
    format: 'anthropic', provider: 'msuicode', model: 'demo', baseUrl: 'https://relay.invalid', cacheMode: 'unknown',
  }, { RELAY_BASE_URL: 'https://relay.invalid', RELAY_API_KEY: 'test' }), null)
})

for (const [cc, auto, mode] of [[false,true,'auto'], [true,true,'cc-auto'], [true,false,'cc']]) {
  test('relay mode ' + mode + ' survives queue and native tool replay', async () => {
    const cacheMode = relayCacheMode('msuicode', 'anthropic', cc, auto)
    assert.equal(cacheMode, mode)
    const baseUrl = 'https://relay.invalid'
    const payload = requestPayload({
      id: randomUUID(), sessionId: randomUUID(), batchMessageIds: [randomUUID()],
      context: { history: [], input: 'now', systemPrompt: 'prompt', temperature: 0.7, maxTokens: 400, moodEnabled: false },
      model: 'demo', provider: 'msuicode', format: 'anthropic', baseUrl, cacheMode,
      headers: { 'x-session-id': 'untrusted' },
    })
    const selection = JSON.parse(JSON.stringify(payload)).selection
    const route = selectBackgroundChatRoute(selection, { RELAY_BASE_URL: baseUrl, RELAY_API_KEY: 'test' })
    const requests = []
    const owner = randomUUID()
    await runBackgroundChat({
      route, userId: owner, ...payload.context, settings: payload.context,
      signal: new AbortController().signal, onProgress() {},
      tools: [{ name: 'check', parameters: { type: 'object' }, execute: async () => ({ content: [{ text: 'ok' }] }) }],
      fetchImpl: async (_, init) => {
        requests.push({ headers: init.headers, body: JSON.parse(init.body) })
        return Response.json({ content: requests.length === 1
          ? [{ type: 'tool_use', id: 'tool-id', name: 'check', input: {} }] : [{ type: 'text', text: 'ok' }] })
      },
    })
    assert.equal(requests.length, 2)
    for (const { headers, body } of requests) {
      assert.equal(headers['x-session-id'], owner)
      assert.equal(body.metadata.user_id, owner)
      assert.equal(headers['x-app'] === 'cli', cc)
      assert.equal((JSON.stringify(body).match(/cache_control/g) ?? []).length, auto ? 0 : 3)
    }
    assert.equal(requests[1].body.messages.at(-1).content[0].tool_use_id, 'tool-id')
    assert.equal(typeof requests[1].body.messages[0].content, 'string')
  })
}
