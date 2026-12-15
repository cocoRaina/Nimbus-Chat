import assert from 'node:assert/strict'
import test from 'node:test'
import { createWakeModelClient, resolveWakeRoute } from '../supabase/functions/autonomous_wake/modelClient.mjs'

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
