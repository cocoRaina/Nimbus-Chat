// Shared by the VPS scheduler and the Edge Function. Wake tools use one
// internal shape and replay each provider's assistant turn in its own format.

const openRouterModel = (model) => {
  if (model.includes('/')) return model
  if (/^claude-/i.test(model)) {
    return 'anthropic/' + model.replace(/^(claude-(?:opus|sonnet|haiku)-\d+)-(\d+)$/i, '$1.$2')
  }
  if (/^gemini-/i.test(model)) return 'google/' + model
  if (/^(?:gpt-|o\d)/i.test(model)) return 'openai/' + model
  if (/^deepseek-/i.test(model)) return 'deepseek/' + model
  return model
}

export async function readChatModelForWake(supabase, userId, defaultModel, wakeModel) {
  if (wakeModel?.trim() || !userId) return defaultModel

  const { data } = await supabase
    .from('sessions')
    .select('override_model')
    .eq('user_id', userId)
    .eq('is_archived', false)
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return data?.override_model?.trim() || defaultModel
}

export async function resolveFollowedWakeRoute(options, chatRoute) {
  if (options.wakeModel?.trim() || !chatRoute) return resolveWakeRoute(options)
  if (!['relay', 'openrouter'].includes(chatRoute.provider) ||
      !['openai', 'anthropic', 'gemini'].includes(chatRoute.format)) {
    return resolveWakeRoute(options)
  }

  const route = resolveWakeRoute({ ...options, provider: chatRoute.provider, format: chatRoute.format })
  if (route.error || chatRoute.provider !== 'relay') return route

  const configuredBases = [options.relayBase, ...(options.relayAliases ?? [])]
    .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
    .map((value) => value.trim())
    .filter(Boolean)

  const fingerprints = []
  for (const rawBase of configuredBases) {
    if (/^[0-9a-f]{64}$/i.test(rawBase)) {
      fingerprints.push(rawBase.toLowerCase())
      continue
    }
    let configuredBase
    try {
      configuredBase = new URL(rawBase)
    } catch {
      if (rawBase === options.relayBase?.trim()) {
        return { ...route, error: '唤醒服务的中转地址无效' }
      }
      continue
    }
    const base = configuredBase.origin + configuredBase.pathname.replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '')
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base))
    fingerprints.push(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  }
  return fingerprints.includes(chatRoute.relay_fingerprint)
    ? route
    : { ...route, error: '聊天已换到另一个中转，需更新唤醒服务的中转配置' }
}

export function resolveWakeRoute({ provider, format, wakeModel, defaultModel, relayBase, relayKey, openRouterKey }) {
  const relay = provider === 'relay'
  const modelId = wakeModel?.trim() || defaultModel?.trim() || 'claude-opus-4-6'
  const protocol = ['anthropic', 'openai', 'gemini'].includes(format)
    ? format
    : /(?:^|\/)(?:claude-|anthropic\/)/i.test(modelId) ? 'anthropic' : 'openai'
  const model = relay ? modelId : openRouterModel(modelId)
  const route = {
    model,
    protocol,
    label: relay ? 'relay' : 'openrouter',
    url: '',
    headers: { 'Content-Type': 'application/json' },
    error: '',
  }
  if (relay && (!relayBase?.trim() || !relayKey?.trim())) {
    return { ...route, error: '唤醒中转未配置地址或密钥' }
  }
  if (!relay && !openRouterKey?.trim()) return { ...route, error: '唤醒缺少 OpenRouter 密钥' }
  if (!relay && protocol === 'gemini') return { ...route, error: 'OpenRouter 唤醒请使用 OpenAI 兼容格式' }

  const base = relay ? relayBase.trim().replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '') : 'https://openrouter.ai/api'
  if (protocol === 'gemini') {
    const geminiModel = model.replace(/^(?:google\/|models\/)+/, '')
    route.url = base + '/v1beta/models/' + encodeURIComponent(geminiModel) + ':generateContent'
    route.headers['x-goog-api-key'] = relayKey
  } else if (protocol === 'anthropic') {
    route.url = base + '/v1/messages'
    route.headers['anthropic-version'] = '2023-06-01'
    if (relay) route.headers['x-api-key'] = relayKey
    else route.headers.Authorization = 'Bearer ' + openRouterKey
  } else {
    route.url = base + '/v1/chat/completions'
    route.headers.Authorization = 'Bearer ' + (relay ? relayKey : openRouterKey)
  }
  return route
}

function requestBody(route, system, messages, tools, maxTokens) {
  const { model, protocol } = route
  if (protocol === 'gemini') {
    const contents = messages.map(({ content, replay }) => {
      if (replay) return { role: 'model', parts: replay }
      const parts = typeof content === 'string' ? [{ text: content }] : content.map((result) => ({
        functionResponse: {
          name: result.name,
          response: { result: result.content },
          ...(result.tool_use_id ? { id: result.tool_use_id } : {}),
        },
      }))
      return { role: 'user', parts }
    })
    return {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: tools.map(({ name, description, input_schema }) => ({
        name, description, parameters: input_schema,
      })) }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { maxOutputTokens: Math.max(2048, maxTokens) },
    }
  }
  if (protocol === 'openai') {
    const gptReasoning = /(?:^|\/)(?:gpt-5|o[134](?:-|$))/i.test(model)
    const history = messages.flatMap(({ content, replay }) => {
      if (replay) return [replay]
      if (typeof content === 'string') return [{ role: 'user', content }]
      return content.map((result) => ({ role: 'tool', tool_call_id: result.tool_use_id, content: result.content }))
    })
    return {
      model,
      messages: [{ role: 'system', content: system }, ...history],
      tools: tools.map(({ name, description, input_schema }) => ({
        type: 'function', function: { name, description, parameters: input_schema },
      })),
      tool_choice: 'auto',
      ...(gptReasoning ? { max_completion_tokens: Math.max(4096, maxTokens) } : { max_tokens: maxTokens }),
    }
  }
  return {
    model, system,
    messages: messages.map(({ role, content }) => ({
      role,
      content: role === 'user' && Array.isArray(content)
        ? content.map(({ name: _name, ...result }) => result)
        : content,
    })),
    max_tokens: maxTokens, temperature: 0.8, tools, tool_choice: { type: 'auto' },
  }
}

function parseArguments(value) {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readTurn(protocol, data) {
  if (protocol === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts
    if (!Array.isArray(parts)) return null
    return {
      replay: parts,
      content: parts.flatMap((part) => {
        if (part.functionCall?.name) {
          const { id, name, args } = part.functionCall
          return [{ type: 'tool_use', id, name, input: args ?? {} }]
        }
        return typeof part.text === 'string' && !part.thought ? [{ type: 'text', text: part.text }] : []
      }),
    }
  }
  if (protocol === 'openai') {
    const message = data?.choices?.[0]?.message
    if (!message || (typeof message.content !== 'string' && !Array.isArray(message.tool_calls))) return null
    const { content, tool_calls, reasoning_details, reasoning_content } = message
    return {
      replay: { role: 'assistant', content: content ?? null, tool_calls, reasoning_details, reasoning_content },
      content: [
        ...(typeof content === 'string' ? [{ type: 'text', text: content }] : []),
        ...(tool_calls ?? []).map(({ id, function: call }) => ({
          type: 'tool_use', id, name: call?.name, input: parseArguments(call?.arguments),
        })),
      ],
    }
  }
  return Array.isArray(data?.content) ? { content: data.content, replay: undefined } : null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function createWakeModelClient(route, timeoutMs, fetchRequest = fetch) {
  let error = route.error
  return {
    get error() { return error },
    async call(system, messages, tools, maxTokens) {
      if (route.error) return null
      const body = JSON.stringify(requestBody(route, system, messages, tools, maxTokens))
      for (let attempt = 1; attempt <= 3; attempt++) {
        const signal = AbortSignal.timeout(timeoutMs)
        try {
          const response = await fetchRequest(route.url, { method: 'POST', headers: route.headers, body, signal })
          if (response.ok) {
            const turn = readTurn(route.protocol, await response.json())
            if (turn?.content.length) {
              error = ''
              return turn
            }
            error = '模型返回空内容或不兼容的格式'
          } else {
            error = '模型请求失败（HTTP ' + response.status + '）'
            await response.body?.cancel()
            if (response.status < 500 && response.status !== 429) return null
          }
        } catch {
          error = signal.aborted ? '模型请求超时' : '模型连接失败或返回无效数据'
          if (signal.aborted) return null
        }
        if (attempt < 3) await sleep(attempt * 1_000)
      }
      return null
    },
  }
}
