import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

test('Gemini uses the native route and reports its own cache usage when switching formats', async () => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false },
  })
  const originalFetch = globalThis.fetch
  try {
    const { fetchOpenRouter, fetchOpenRouterModels } = await server.ssrLoadModule('/src/api/openrouter.ts')
    const config = await server.ssrLoadModule('/src/storage/apiProvider.ts')
    const data = new Map()
    globalThis.window = Object.assign(new EventTarget(), { localStorage: {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: key => data.delete(key),
    } })
    config.setActiveProvider('msuicode')
    config.saveMsuicodeApiKey('unit-test')
    config.saveMsuicodeBaseUrl('https://example.invalid/v1beta')
    const requests = []
    globalThis.fetch = async (url, options) => {
      requests.push({ url, options })
      if (url.endsWith('/v1beta/models')) return Response.json({ models: [
        { name: 'models/gemini-test', supportedGenerationMethods: ['generateContent'] },
      ] })
      if (url.endsWith(':streamGenerateContent?alt=sse')) {
        return new Response('data: ' + JSON.stringify({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '好' }] } }],
          usageMetadata: { promptTokenCount: 4096, cachedContentTokenCount: 3072, candidatesTokenCount: 4 },
        }) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
      }
      if (url.endsWith('/v1/chat/completions')) return Response.json({
        choices: [{ message: { content: 'OpenAI response' } }],
        usage: { prompt_tokens: 2048, prompt_tokens_details: { cached_tokens: 1024 } },
      })
      return Response.json({ data: [] })
    }
    config.setMsuicodeFormat('anthropic')
    const claudeScope = config.getAnthropicKeepaliveKey()
    assert.ok(claudeScope)
    config.setMsuicodeFormat('gemini')
    assert.equal(config.getMsuicodeFormat(), 'gemini')
    assert.equal(config.getAnthropicKeepaliveKey(), null)
    assert.equal((await fetchOpenRouterModels())[0].id, 'gemini-test')
    const response = await fetchOpenRouter('/chat/completions', { body: {
      model: 'google/gemini-test',
      stream: true,
      messages: [
        { role: 'system', content: 'Stable instructions' },
        { role: 'user', content: 'Hello' },
      ],
    } })
    const stream = await response.text()
    assert.match(stream, /"cached_tokens":3072/)
    assert.match(stream, /"content":"好"/)
    assert.match(stream, /\[DONE\]/)
    assert.equal(requests[1].url, 'https://example.invalid/v1beta/models/gemini-test:streamGenerateContent?alt=sse')
    assert.equal(requests[1].options.headers['x-goog-api-key'], 'unit-test')
    assert.deepEqual(JSON.parse(requests[1].options.body).systemInstruction, {
      parts: [{ text: 'Stable instructions' }],
    })
    config.setMsuicodeFormat('openai')
    await fetchOpenRouterModels()
    assert.equal(requests[2].url, 'https://example.invalid/v1/models')
    const openAiResponse = await fetchOpenRouter('/chat/completions', { body: {
      model: 'gpt-test', messages: [{ role: 'user', content: 'Hello' }],
    } })
    assert.equal((await openAiResponse.json()).usage.prompt_tokens_details.cached_tokens, 1024)
    assert.equal(requests[3].options.headers.Authorization, 'Bearer unit-test')
    config.setMsuicodeFormat('anthropic')
    assert.equal(config.getAnthropicKeepaliveKey(), claudeScope)
  } finally {
    delete globalThis.window
    globalThis.fetch = originalFetch
    await server.close()
  }
})

test('Gemini returns two tool calls and replays their signatures and results before replying', async () => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false },
  })
  const originalFetch = globalThis.fetch
  try {
    const { fetchGeminiAsOpenAi } = await server.ssrLoadModule('/src/api/gemini.ts')
    const { runToolCalls } = await server.ssrLoadModule('/src/chat/runChatRounds.ts')
    const tools = ['search_memory', 'browse_album'].map(name => ({
      type: 'function', function: { name, parameters: { type: 'object', properties: {} } },
    }))
    const signedParts = [
      { text: 'Check both sources', thought: true },
      { thought: true },
      { text: '' },
      { functionCall: { name: 'search_memory', args: {}, id: 'native-memory' }, thoughtSignature: 'keep-verbatim' },
      { functionCall: { name: 'browse_album', args: {} } },
      { thoughtSignature: 'empty-text-signature' },
    ]
    const seen = []
    const makeResult = (parts, usageMetadata) => ({
      candidates: [{ finishReason: 'STOP', content: { parts } }], usageMetadata,
    })
    globalThis.fetch = async (url, options) => {
      seen.push(JSON.parse(options.body))
      if (url.includes('streamGenerateContent')) {
        const chunks = signedParts.map(part => makeResult([part], { promptTokenCount: 9000 }))
        return new Response(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join(''), {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }
      if (seen.length === 2) return Response.json(makeResult(signedParts))
      return Response.json(makeResult([{ text: '记忆和相册都查到了。' }], {
        promptTokenCount: 9120, cachedContentTokenCount: 9000,
      }))
    }
    const base = { model: 'gemini-test', tools, messages: [{ role: 'user', content: '查记忆和相册' }] }
    const send = body => fetchGeminiAsOpenAi('https://example.invalid/v1beta', 'test', body)
    const stream = await (await send({ ...base, stream: true })).text()
    const toolChunk = stream.split('\n').filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6))).find(chunk => chunk.choices[0].finish_reason === 'tool_calls')
    const streamed = toolChunk.choices[0].delta
    const [choice] = (await (await send(base)).json()).choices
    assert.equal(choice.finish_reason, 'tool_calls')
    assert.deepEqual(choice.message.tool_calls, streamed.tool_calls)
    assert.deepEqual(streamed.gemini_parts, signedParts)
    const executed = []
    const results = []
    await runToolCalls({
      calls: streamed.tool_calls,
      signal: new AbortController().signal,
      setToolStatus: () => {},
      execute: async ({ function: fn }) => {
        executed.push(fn.name)
        return JSON.stringify({ source: fn.name })
      },
      onResult: ({ message }) => results.push(message),
    })
    assert.deepEqual(executed, ['search_memory', 'browse_album'])
    const final = await (await send({
      ...base, tool_choice: 'none', messages: [
        ...base.messages, { role: 'assistant', ...streamed }, ...results,
      ],
    })).json()
    assert.deepEqual(seen[0].tools, seen[2].tools)
    assert.equal(seen[2].toolConfig.functionCallingConfig.mode, 'NONE')
    assert.deepEqual(seen[2].contents[1], { role: 'model', parts: [
      signedParts[0], signedParts[3], signedParts[4],
      { thoughtSignature: 'empty-text-signature', text: '' },
    ] })
    assert.deepEqual(seen[2].contents[2], { role: 'user', parts: [
      { functionResponse: { name: 'search_memory', id: 'native-memory', response: { source: 'search_memory' } } },
      { functionResponse: { name: 'browse_album', response: { source: 'browse_album' } } },
    ] })
    assert.equal(final.choices[0].message.content, '记忆和相册都查到了。')
    assert.equal(final.usage.prompt_tokens_details.cached_tokens, 9000)
  } finally {
    globalThis.fetch = originalFetch
    await server.close()
  }
})
