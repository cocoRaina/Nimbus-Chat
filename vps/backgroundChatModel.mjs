import { CC_USER_AGENT } from '../src/chat/relayIdentity.ts'
import { createModelClient, resolveWakeRoute } from '../supabase/functions/autonomous_wake/modelClient.mjs'

export async function runBackgroundChat({
  route, userId, systemPrompt, history, input, tools, signal, onProgress, settings, fetchImpl = fetch,
}) {
  const endpoint = resolveWakeRoute({
    provider: route.provider, format: route.format, defaultModel: route.model,
    relayBase: route.baseUrl, relayKey: route.apiKey, openRouterKey: route.apiKey,
  })
  if (endpoint.error) throw new Error(endpoint.error)
  const relay = route.provider === 'relay' && endpoint.protocol === 'anthropic'
  const cacheMode = relay ? route.cacheMode : undefined
  if (cacheMode === 'cc' || cacheMode === 'cc-auto') {
    endpoint.headers['User-Agent'] = CC_USER_AGENT
    endpoint.headers['x-app'] = 'cli'
  }
  // Use only the authenticated owner, never an identifier from the request body.
  if (relay && userId) endpoint.headers['x-session-id'] = userId
  const client = createModelClient(endpoint, 90000, fetchImpl, {
    userId: relay ? userId : undefined, cacheMarkers: cacheMode === 'cc',
    signal, temperature: settings.temperature, reasoning: settings.reasoning,
  })
  const messages = [...history, { role: 'user', content: input }]
  const schemas = tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }))
  const flow = []
  const text = []
  const handlers = new Map(tools.map(tool => [tool.name, tool]))
  if (handlers.size !== tools.length) throw new Error('Duplicate tool definition')
  let toolIndex = 0
  for (let round = 0; round < 8; round++) {
    signal.throwIfAborted()
    const turn = await client.call(systemPrompt, messages, schemas, settings.maxTokens)
    signal.throwIfAborted()
    if (!turn) throw new Error(client.error)
    // Reject malformed turns before executing any tool with side effects.
    const calls = turn.content.filter(block => block.type === 'tool_use')
    const ids = new Set()
    for (const call of calls) {
      if (!call.name || (!call.id && endpoint.protocol !== 'gemini') || (call.id && ids.has(call.id))) {
        throw new Error('Invalid tool call identity')
      }
      if (call.id) ids.add(call.id)
    }
    if (calls.length && (round === 7 || toolIndex + calls.length > 32)) throw new Error('Tool limit reached')
    const results = []
    for (const block of turn.content) {
      if (block.type === 'text' && block.text) {
        text.push(block.text)
        flow.push({ type: 'text', content: block.text })
        onProgress({ draftText: text.join('\n'), flow: [...flow] })
      }
      if (block.type !== 'tool_use') continue
      signal.throwIfAborted()
      const tool = handlers.get(block.name)
      let content = '工具或参数无效'
      if (tool && block.input && typeof block.input === 'object' && !Array.isArray(block.input)) {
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
      return { content: text.join('\n'), flow, usage: client.usage }
    }
    messages.push({ role: 'assistant', content: turn.content, replay: turn.replay })
    messages.push({ role: 'user', content: results })
  }
  throw new Error('Too many tool rounds')
}
