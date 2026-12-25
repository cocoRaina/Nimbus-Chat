import { Agent } from '@earendil-works/pi-agent-core'
import { createModels, createProvider } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'

const apis = {
  anthropic: ['anthropic-messages', anthropicMessagesApi],
  gemini: ['google-generative-ai', googleGenerativeAIApi],
  openai: ['openai-completions', openAICompletionsApi],
}
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...cost, total: 0 } }
const providerText = (content) => (content ?? [])
  .filter((block) => block.type === 'text')
  .map((block) => block.text)
  .join('')

export async function runPiChat({ route, sessionId, systemPrompt, history, input, tools, signal, settings, onProgress = () => {} }) {
  const [api, makeApi] = apis[route.format]
  const provider = route.provider === 'openrouter' ? 'openrouter' : 'nimbus-relay'
  const model = {
    api, provider, id: route.model, name: route.model, baseUrl: route.baseUrl,
    reasoning: settings.reasoning, input: ['text'], cost,
    contextWindow: settings.contextWindow, maxTokens: settings.maxTokens,
    ...(route.format === 'anthropic' && provider === 'openrouter'
      ? { headers: { Authorization: 'Bearer ' + route.apiKey, 'x-api-key': null } }
      : {}),
  }
  const models = createModels()
  models.setProvider(createProvider({
    id: provider, models: [model], api: makeApi(),
    auth: { apiKey: { name: 'VPS model API key', resolve: async () => ({ auth: { apiKey: route.apiKey } }) } },
  }))
  const agent = new Agent({
    initialState: {
      systemPrompt,
      model,
      thinkingLevel: settings.reasoning ? 'medium' : 'off',
      tools,
      messages: history.map(({ role, content, timestamp }) => role === 'assistant'
        ? { role, content: [{ type: 'text', text: content }], timestamp, model: route.model, api, provider, usage, stopReason: 'stop' }
        : { role: 'user', content, timestamp }),
    },
    identity: null,
    sessionId,
    toolExecution: 'sequential',
    streamFn: (selected, context, options) => models.streamSimple(selected, context, {
      ...options,
      apiKey: route.apiKey,
      cacheRetention: settings.cacheRetention,
      maxTokens: settings.maxTokens,
      temperature: settings.temperature,
      ...(route.format === 'anthropic' && provider === 'openrouter'
        ? { headers: { Authorization: 'Bearer ' + route.apiKey, 'x-api-key': null } }
        : {}),
    }),
  })
  let rounds = 0
  const text = []
  const flow = []
  let toolIndex = 0
  const collectedUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  agent.subscribe((event) => {
    if (event.type === 'turn_start' && ++rounds > 8) agent.abort()
    if (event.type === 'message_update' && event.message.role === 'assistant' &&
      event.assistantMessageEvent.type === 'text_delta') {
      onProgress({ draftText: [...text, providerText(event.message.content)].filter(Boolean).join('\n\n'), flow })
    }
    if (event.type === 'tool_execution_end' && tools.some((tool) => tool.name === event.toolName)) {
      flow.push({ type: 'tool', index: toolIndex++ })
      onProgress({ draftText: text.join('\n\n'), flow })
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      const thinking = (event.message.content ?? []).filter((block) => block.type === 'thinking')
        .map((block) => block.thinking).join('\n')
      if (thinking) flow.push({ type: 'thinking', content: thinking })
      const reply = providerText(event.message.content)
      if (reply) {
        text.push(reply)
        flow.push({ type: 'text', content: reply })
      }
      onProgress({ draftText: text.join('\n\n'), flow })
      for (const key of Object.keys(collectedUsage)) collectedUsage[key] += Number(event.message.usage?.[key]) || 0
    }
  })
  signal.throwIfAborted()
  const abort = () => agent.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    await agent.prompt(input)
    signal.throwIfAborted()
    const finalMessage = agent.state.messages.at(-1)
    if (rounds > 8 || finalMessage?.role !== 'assistant' ||
      ['error', 'aborted', 'toolUse'].includes(finalMessage.stopReason) || !text.join('').trim()) {
      throw new Error('Pi background chat did not finish')
    }
    return { content: text.join('\n\n').trim(), usage: collectedUsage, flow }
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
