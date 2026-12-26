import { createWakeModelClient, resolveWakeRoute } from '../supabase/functions/autonomous_wake/modelClient.mjs'

// Keep the phone's conversation roles. The shared adapter treats plain strings
// as user turns unless a provider-native assistant replay is supplied.
function historyTurn({ role, content }, protocol) {
  if (role !== 'assistant' || protocol === 'anthropic') return { role, content }
  const replay = protocol === 'gemini' ? [{ text: content }] : { role, content }
  return { role, content, replay }
}

export async function runBackgroundChat({
  route, systemPrompt, history, input, tools, signal, onProgress, settings, fetchImpl = fetch,
}) {
  const endpoint = resolveWakeRoute({
    provider: route.provider, format: route.format, defaultModel: route.model,
    relayBase: route.baseUrl, relayKey: route.apiKey, openRouterKey: route.apiKey,
  })
  if (endpoint.error) throw new Error(endpoint.error)
  let usage
  const client = createWakeModelClient(endpoint, 90000, async (url, init) => {
    signal.throwIfAborted()
    const body = JSON.parse(init.body)
    if (endpoint.protocol === 'gemini') {
      body.generationConfig.temperature = settings.temperature
      body.generationConfig.maxOutputTokens = settings.maxTokens
    } else if (body.max_completion_tokens === undefined) {
      body.temperature = settings.temperature
    } else {
      body.max_completion_tokens = settings.maxTokens
      if (settings.reasoning) body.reasoning_effort = 'medium'
    }
    const response = await fetchImpl(url, {
      ...init, body: JSON.stringify(body), signal: AbortSignal.any([signal, init.signal]),
    })
    if (!response.ok) return response
    return { ok: true, async json() {
      const data = await response.json()
      usage = data.usage ?? data.usageMetadata
      return data
    } }
  })
  const messages = history.map((m) => historyTurn(m, endpoint.protocol))
  messages.push({ role: 'user', content: input })
  const schemas = tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }))
  const flow = []
  const text = []
  let toolIndex = 0
  for (let round = 0; round < 8; round++) {
    signal.throwIfAborted()
    const turn = await client.call(systemPrompt, messages, schemas, settings.maxTokens)
    signal.throwIfAborted()
    if (!turn) throw new Error(client.error)
    const results = []
    for (const block of turn.content) {
      if (block.type === 'text' && block.text) {
        text.push(block.text)
        flow.push({ type: 'text', content: block.text })
        onProgress({ draftText: text.join('\n'), flow: [...flow] })
      }
      if (block.type !== 'tool_use') continue
      signal.throwIfAborted()
      const tool = tools.find((item) => item.name === block.name)
      let content = '工具或参数无效'
      if (tool && block.input && typeof block.input === 'object' && !Array.isArray(block.input)) {
        if (round === 7 || toolIndex >= 32) throw new Error('Tool limit reached')
        flow.push({ type: 'tool', index: toolIndex++ })
        onProgress({ draftText: text.join('\n'), flow: [...flow] })
        try {
          const result = await tool.execute(block.id, block.input, signal)
          content = result.content[0].text
        } catch {
          signal.throwIfAborted()
          content = '工具执行失败，请勿重复写入。'
        }
      }
      results.push({ type: 'tool_result', tool_use_id: block.id, name: block.name, content })
    }
    if (!results.length) {
      if (!text.join('').trim()) throw new Error('Empty reply')
      return { content: text.join('\n'), flow, usage }
    }
    messages.push({ role: 'assistant', content: turn.content, replay: turn.replay })
    messages.push({ role: 'user', content: results })
  }
  throw new Error('Too many tool rounds')
}
