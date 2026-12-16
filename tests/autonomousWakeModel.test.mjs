import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createWakeModelClient, readChatModelForWake, resolveFollowedWakeRoute, resolveWakeRoute } from '../supabase/functions/autonomous_wake/modelClient.mjs'

const routeOptions = {
  provider: 'relay',
  format: 'auto',
  wakeModel: null,
  defaultModel: 'deepseek/deepseek-v4-flash',
  relayBase: 'https://relay.example/v1',
  relayKey: 'relay-test-key',
  openRouterKey: 'openrouter-test-key',
}

const tools = [{
  name: 'search_memory',
  description: 'Find memories',
  input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
}]
const input = { query: 'tea' }

const cases = [
  {
    format: 'anthropic',
    path: '/v1/messages',
    keyHeader: 'x-api-key',
    upstream: { content: [{ type: 'tool_use', name: 'search_memory', id: 'lookup-1', input }] },
    verify(first, second) {
      assert.deepEqual(first.tool_choice, { type: 'auto' })
      assert.deepEqual(second.messages[1].content, this.upstream.content)
      assert.deepEqual(second.messages[2].content, [
        { type: 'tool_result', tool_use_id: 'lookup-1', content: 'oolong' },
      ])
    },
  },
  {
    format: 'openai',
    path: '/v1/chat/completions',
    keyHeader: 'Authorization',
    upstream: { choices: [{ message: {
      content: null,
      reasoning_content: 'Look up a detail',
      tool_calls: [{ id: 'lookup-1', type: 'function', function: { name: 'search_memory', arguments: JSON.stringify(input) } }],
    } }] },
    verify(first, second) {
      assert.equal(first.tool_choice, 'auto')
      assert.deepEqual(second.messages[2], { role: 'assistant', ...this.upstream.choices[0].message })
      assert.deepEqual(second.messages[3], { role: 'tool', tool_call_id: 'lookup-1', content: 'oolong' })
    },
  },
  {
    format: 'gemini',
    path: '/v1beta/models/gemini-3.1-pro:generateContent',
    keyHeader: 'x-goog-api-key',
    upstream: { candidates: [{ content: { parts: [
      { functionCall: { name: 'search_memory', id: 'lookup-1', args: input }, thoughtSignature: 'signed-tool-turn' },
    ] } }] },
    verify(first, second) {
      assert.equal(first.toolConfig.functionCallingConfig.mode, 'AUTO')
      assert.deepEqual(second.contents[1], { role: 'model', parts: this.upstream.candidates[0].content.parts })
      assert.deepEqual(second.contents[2].parts, [
        { functionResponse: { name: 'search_memory', id: 'lookup-1', response: { result: 'oolong' } } },
      ])
    },
  },
]

for (const provider of cases) {
  test(`${provider.format} sends tools and replays the assistant turn with matching tool results`, async () => {
    const route = resolveWakeRoute({ ...routeOptions, wakeModel: 'google/gemini-3.1-pro', format: provider.format })
    assert.equal(new URL(route.url).pathname, provider.path)
    assert.ok(route.headers[provider.keyHeader]?.includes(routeOptions.relayKey))
    const sent = []
    const client = createWakeModelClient(route, 1000, async (_url, request) => {
      sent.push(JSON.parse(request.body))
      return Response.json(provider.upstream)
    })
    const messages = [{ role: 'user', content: 'Look up our tea.' }]
    const turn = await client.call('system prompt', messages, tools, 1500)
    assert.deepEqual(turn.content, [{ type: 'tool_use', name: 'search_memory', id: 'lookup-1', input }])
    messages.push({ role: 'assistant', ...turn }, {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'lookup-1', name: 'search_memory', content: 'oolong' }],
    })
    await client.call('system prompt', messages, tools, 1500)
    provider.verify(...sent)
  })
}

test('existing settings route DeepSeek to OpenAI and a dedicated Claude model to Anthropic', () => {
  assert.equal(resolveWakeRoute(routeOptions).protocol, 'openai')
  const claude = resolveWakeRoute({
    ...routeOptions,
    provider: 'openrouter',
    wakeModel: 'claude-opus-4-6',
  })
  assert.equal(claude.protocol, 'anthropic')
  assert.equal(claude.model, 'anthropic/claude-opus-4.6')
  assert.equal(resolveWakeRoute({ ...routeOptions, provider: 'openrouter', format: 'gemini' }).url, '')
})

test('reports an upstream HTTP rejection and does not retry HTTP 400', async () => {
  let requests = 0
  const route = resolveWakeRoute(routeOptions)
  const client = createWakeModelClient(route, 1000, async () => {
    requests++
    return new Response('invalid model', { status: 400 })
  })
  assert.equal(await client.call('system prompt', [{ role: 'user', content: 'test' }], tools, 1500), null)
  assert.match(client.error, /HTTP 400/)
  assert.equal(requests, 1)
})

test('follow mode uses the most recently updated active session and falls back to the default', async () => {
  const calls = []
  let overrideModel = 'gemini-3.1-pro'
  const supabase = {
    async maybeSingle() { return { data: { override_model: overrideModel } } },
  }
  for (const method of ['from', 'select', 'eq', 'order', 'limit']) {
    supabase[method] = (...args) => {
      calls.push([method, ...args])
      return supabase
    }
  }

  const defaultModel = 'claude-sonnet-4-6'
  const chatModel = await readChatModelForWake(supabase, 'chat-user', defaultModel, null)
  assert.deepEqual(calls, [
    ['from', 'sessions'],
    ['select', 'override_model'],
    ['eq', 'user_id', 'chat-user'],
    ['eq', 'is_archived', false],
    ['order', 'updated_at', { ascending: false }],
    ['order', 'created_at', { ascending: false }],
    ['limit', 1],
  ])
  assert.equal(resolveWakeRoute({ ...routeOptions, defaultModel: chatModel }).model, 'gemini-3.1-pro')

  overrideModel = null
  assert.equal(await readChatModelForWake(supabase, 'chat-user', defaultModel, null), defaultModel)
})

test('a fixed wake model skips the chat lookup and still overrides the default', async () => {
  const wakeModel = 'gpt-5'
  const defaultModel = await readChatModelForWake({}, 'chat-user', 'gemini-3.1-pro', wakeModel)
  assert.equal(resolveWakeRoute({ ...routeOptions, wakeModel, defaultModel }).model, wakeModel)
})

test('follow mode switches both site and format using the server keys', async () => {
  const openRouter = await resolveFollowedWakeRoute(routeOptions, { provider: 'openrouter', format: 'openai' })
  assert.equal(openRouter.url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(openRouter.headers.Authorization, 'Bearer ' + routeOptions.openRouterKey)

  const relay = await resolveFollowedWakeRoute({ ...routeOptions, defaultModel: 'gemini-3.1-pro' }, {
    provider: 'relay',
    format: 'gemini',
    relay_fingerprint: createHash('sha256').update('https://relay.example').digest('hex'),
  })
  assert.equal(relay.error, '')
  assert.equal(relay.url, 'https://relay.example/v1beta/models/gemini-3.1-pro:generateContent')
  assert.equal(relay.headers['x-goog-api-key'], routeOptions.relayKey)
})

test('a different relay is reported without sending the server key to it', async () => {
  const route = await resolveFollowedWakeRoute(routeOptions, {
    provider: 'relay',
    format: 'openai',
    relay_fingerprint: createHash('sha256').update('https://other-relay.example').digest('hex'),
  })
  const client = createWakeModelClient(route, 1000, () => assert.fail('mismatched relay must not be called'))
  assert.equal(await client.call('system prompt', [], tools, 100), null)
  assert.match(client.error, /另一个中转/)
})

test('follow mode accepts a configured relay alias or fingerprint for reverse proxies', async () => {
  const proxyFingerprint = createHash('sha256').update('https://proxy.example/relay').digest('hex')
  const byUrl = await resolveFollowedWakeRoute({
    ...routeOptions,
    defaultModel: 'gemini-4-neon',
    relayAliases: ['https://proxy.example/relay/v1'],
  }, {
    provider: 'relay',
    format: 'gemini',
    relay_fingerprint: proxyFingerprint,
  })
  assert.equal(byUrl.error, '')
  assert.equal(byUrl.url, 'https://relay.example/v1beta/models/gemini-4-neon:generateContent')

  const byFingerprint = await resolveFollowedWakeRoute({
    ...routeOptions,
    defaultModel: 'gemini-4-neon',
    relayAliases: [proxyFingerprint],
  }, {
    provider: 'relay',
    format: 'gemini',
    relay_fingerprint: proxyFingerprint,
  })
  assert.equal(byFingerprint.error, '')
})

test('switching chat channels skips the fixed wake route', async () => {
  const route = await resolveFollowedWakeRoute({ ...routeOptions, wakeModel: 'claude-opus-4-6' }, {
    provider: 'openrouter', format: 'openai',
  })
  assert.equal(route.url, 'https://relay.example/v1/messages')
})
