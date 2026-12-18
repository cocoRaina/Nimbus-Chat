import { fetchImageAsBase64 } from './anthropic'
import { readChatEvents } from '../chat/readChatEvents'
import { isNativeStreamAvailable, nativeStreamFetchOrThrow } from '../native/streamHttp'

type FunctionCall = { name: string; args?: Record<string, unknown>; id?: string }
type Part = {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  inlineData?: { mimeType: string; data: string }
  functionCall?: FunctionCall
  functionResponse?: { name: string; id?: string; response: Record<string, unknown> }
}
// A streamed part can contain only metadata. Gemini requires a data field
// when the part is replayed in a generateContent request.
const REPLAY_DATA_FIELDS = [
  'inlineData', 'fileData', 'functionCall', 'functionResponse',
  'executableCode', 'codeExecutionResult', 'toolCall', 'toolResponse',
] as const

function replayableGeminiParts(parts: Part[]): Part[] {
  return parts.flatMap((part) => {
    if (!part || typeof part !== 'object') return []
    const hasContent = Boolean(part.text?.length) ||
      REPLAY_DATA_FIELDS.some((field) => field in part && (part as Record<string, unknown>)[field] != null)
    if (hasContent) return [part]
    if (part.thoughtSignature) return [{ ...part, text: '' }]
    return []
  })
}

type OpenAiFunction = { name: string; description?: string; parameters?: Record<string, unknown> }
type OpenAiTool = { type: 'function'; function: OpenAiFunction }

type Message = {
  role: string
  tool_call_id?: string
  tool_calls?: unknown[]
  gemini_parts?: Part[]
  content?: string | Array<{ type: string; text?: string; image_url?: { url?: string } }> | null
}
type GeminiResponse = {
  error?: { message?: string }
  modelVersion?: string
  promptFeedback?: { blockReason?: string }
  candidates?: Array<{ finishReason?: string; content?: { parts?: Part[] } }>
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number; cachedContentTokenCount?: number; thoughtsTokenCount?: number }
}

function getTools(body: Record<string, unknown>) {
  return (Array.isArray(body.tools) ? body.tools as OpenAiTool[] : [])
    .filter(tool => tool.type === 'function' && tool.function?.name)
}

function getToolCalls(parts: Part[]) {
  return parts.flatMap((part, index) => {
    const call = part?.functionCall
    return call ? [{
      index,
      id: call.id || 'gemini-call-' + index,
      type: 'function' as const,
      function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
      nativeId: call.id,
    }] : []
  })
}

function toFunctionResult(content: Message['content']): Record<string, unknown> {
  if (typeof content === 'string') {
    try {
      const parsed: unknown = JSON.parse(content)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
      return { output: parsed }
    } catch {
      return { output: content }
    }
  }
  return { output: content ?? '' }
}

export async function buildGeminiRequest(body: Record<string, unknown>) {
  const messages = body.messages as Message[] | undefined
  const tools = getTools(body)
  const system: Part[] = []
  const contents: Array<{ role: 'user' | 'model'; parts: Part[] }> = []
  const pendingCalls = new Map<string, ReturnType<typeof getToolCalls>[number]>()
  const append = (role: 'user' | 'model', parts: Part[]) => {
    const last = contents.at(-1)
    if (last?.role === role && role === 'user') last.parts.push(...parts)
    else contents.push({ role, parts })
  }
  for (const message of messages ?? []) {
    if (message.role === 'tool') {
      const id = message.tool_call_id ?? ''
      const call = pendingCalls.get(id)
      if (!call) throw new Error('Gemini 工具结果缺少匹配的调用记录。')
      pendingCalls.delete(id)
      append('user', [{ functionResponse: {
        name: call.function.name,
        ...(call.nativeId ? { id: call.nativeId } : {}),
        response: toFunctionResult(message.content),
      } }])
      continue
    }
    if (message.role === 'assistant' && message.gemini_parts?.length) {
      const parts = replayableGeminiParts(message.gemini_parts)
      if (parts.length) {
        if (pendingCalls.size) throw new Error('Gemini 工具调用尚未收到完整结果。')
        // Keep the original indices for calls without a native ID. They are
        // also used to identify the matching tool responses.
        for (const call of getToolCalls(message.gemini_parts)) pendingCalls.set(call.id, call)
        append('model', parts)
        continue
      }
    }
    if (message.tool_calls?.length) throw new Error('Gemini 工具调用缺少原始响应。')
    const blocks = typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }] : message.content ?? []
    const parts: Part[] = []
    for (const block of blocks) {
      if (block.type === 'text' && block.text?.trim()) parts.push({ text: block.text })
      if (block.type !== 'image_url' || !('image_url' in block) || !block.image_url?.url) continue
      const url = block.image_url.url
      const inline = /^data:(image\/[^;]+);base64,(.+)$/.exec(url)
      const image = inline ? { mediaType: inline[1], data: inline[2] } : await fetchImageAsBase64(url)
      if (!image) throw new Error('无法读取要发送给 Gemini 的图片。')
      parts.push({ inlineData: { mimeType: image.mediaType, data: image.data } })
    }
    if (!parts.length) continue
    if (message.role === 'system') {
      system.push(...parts)
    } else {
      const role = message.role === 'assistant' ? 'model' : 'user'
      append(role, parts)
    }
  }

  if (pendingCalls.size) throw new Error('Gemini 工具调用尚未收到完整结果。')
  return {
    contents,
    ...(tools.length ? {
      tools: [{ functionDeclarations: tools.map(({ function: tool }) => ({
        name: tool.name,
        description: tool.description,
        ...(tool.parameters ? { parametersJsonSchema: tool.parameters } : {}),
      })) }],
      toolConfig: { functionCallingConfig: { mode: body.tool_choice === 'none' ? 'NONE' : 'AUTO' } },
    } : {}),
    ...(system.length ? { systemInstruction: { parts: system } } : {}),
    generationConfig: {
      ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}),
      ...(typeof body.top_p === 'number' ? { topP: body.top_p } : {}),
      ...(typeof body.max_tokens === 'number' ? { maxOutputTokens: body.max_tokens } : {}),
      ...(body.reasoning ? { thinkingConfig: { includeThoughts: true } } : {}),
    },
  }
}

export function normalizeGeminiResponse(response: GeminiResponse) {
  if (response.error) throw new Error(response.error.message || 'Gemini 请求失败。')
  if (response.promptFeedback?.blockReason) throw new Error('Gemini 拒绝了这条请求。')
  const candidate = response.candidates?.[0]
  const parts = candidate?.content?.parts ?? []
  const usage = response.usageMetadata
  return {
    model: response.modelVersion,
    parts,
    delta: {
      content: parts.filter(part => !part.thought).map(part => part.text ?? '').join(''),
      reasoning: parts.filter(part => part.thought).map(part => part.text ?? '').join(''),
    },
    finish: candidate?.finishReason === 'MAX_TOKENS' ? 'length' : candidate?.finishReason ? 'stop' : null,
    usage: usage ? {
      prompt_tokens: usage.promptTokenCount ?? 0,
      completion_tokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      total_tokens: usage.totalTokenCount ?? 0,
      prompt_tokens_details: { cached_tokens: usage.cachedContentTokenCount ?? 0 },
    } : undefined,
  }
}

function responseTools(parts: Part[], allowed: Set<string>) {
  const ids = new Set<string>()
  const calls = getToolCalls(parts).map(({ index, id, type, function: fn }) => {
    if (!allowed.has(fn.name)) throw new Error('Gemini 请求了当前不可用的工具：' + fn.name)
    if (ids.has(id)) throw new Error('Gemini 返回了重复的工具调用 ID。')
    ids.add(id)
    return { index, id, type, function: fn }
  })
  return calls.length ? { tool_calls: calls, gemini_parts: parts } : null
}

function translateGeminiStream(body: ReadableStream<Uint8Array>, allowed: Set<string>) {
  const encoder = new TextEncoder()
  const events = readChatEvents(body, () => {})[Symbol.asyncIterator]()
  const parts: Part[] = []
  let truncated = false
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const event = await events.next()
        if (event.done) {
          const tools = truncated ? null : responseTools(parts, allowed)
          if (tools) controller.enqueue(encoder.encode('data: ' + JSON.stringify({
            choices: [{ delta: tools, finish_reason: 'tool_calls' }],
          }) + '\n\n'))
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
          return
        }
        const chunk = normalizeGeminiResponse(JSON.parse(event.value) as GeminiResponse)
        parts.push(...chunk.parts)
        if (chunk.finish === 'length') truncated = true
        controller.enqueue(encoder.encode('data: ' + JSON.stringify({
          model: chunk.model,
          choices: [{ delta: chunk.delta, finish_reason: chunk.finish }],
          usage: chunk.usage,
        }) + '\n\n'))
      } catch (error) {
        await events.return?.()
        controller.error(error)
      }
    },
    async cancel() {
      // Releasing the SSE reader precedes cancellation of the source body.
      await events.return?.()
      await body.cancel()
    },
  })
}

export async function fetchGeminiAsOpenAi(
  baseUrl: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const model = typeof body.model === 'string' ? body.model.replace(/^(?:google\/|models\/)+/, '') : ''
  if (!model || model === 'openrouter/auto') throw new Error('请先选择中转支持的 Gemini 模型。')
  const stream = body.stream === true
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
  const url = baseUrl + '/models/' + encodeURIComponent(model) + ':' + action
  const options = {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(await buildGeminiRequest(body)),
    signal,
  }
  const response = stream && isNativeStreamAvailable()
    ? await nativeStreamFetchOrThrow(url, options)
    : await fetch(url, options)
  if (!response.ok) return response
  const allowed = new Set(body.tool_choice === 'none' ? [] : getTools(body).map(tool => tool.function.name))
  if (stream && response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    return new Response(translateGeminiStream(response.body, allowed), { headers: { 'Content-Type': 'text/event-stream' } })
  }
  const chunk = normalizeGeminiResponse(await response.json() as GeminiResponse)
  const tools = chunk.finish === 'length' ? null : responseTools(chunk.parts, allowed)
  return Response.json({
    model: chunk.model,
    choices: [{ message: { ...chunk.delta, ...tools }, finish_reason: tools ? 'tool_calls' : chunk.finish }],
    usage: chunk.usage,
  })
}
