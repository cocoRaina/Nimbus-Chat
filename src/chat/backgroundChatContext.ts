export type BackgroundChatContext = {
  systemPrompt: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  input: string
  moodEnabled: boolean
  temperature: number
  maxTokens: number
}

export const MAX_BACKGROUND_CONTEXT_BYTES = 3 * 1024 * 1024

export function buildBackgroundChatContext(
  messages: Array<{ role: string; content: unknown }>,
  options: Pick<BackgroundChatContext, 'moodEnabled' | 'temperature' | 'maxTokens'>,
): BackgroundChatContext | null {
  const system: string[] = []
  const history: BackgroundChatContext['history'] = []
  for (const { role, content } of messages) {
    // Current image messages remain on the device path. Historical image
    // captions arrive as plain text blocks and can be forwarded verbatim.
    const blocks = Array.isArray(content) ? content : null
    if (blocks?.some((block) => block?.type !== 'text' || typeof block.text !== 'string')) return null
    const body = typeof content === 'string' ? content : blocks?.map((block) => block.text).join('\n') ?? ''
    if (role === 'system' && !history.length) system.push(body)
    else if ((role === 'user' || role === 'assistant') && body.trim()) history.push({ role, content: body })
    else return null
  }
  const last = history.pop()
  if (last?.role !== 'user' || history.length > 4000) return null
  const context = { systemPrompt: system.join('\n\n'), history, input: last.content, ...options }
  return new TextEncoder().encode(JSON.stringify(context)).byteLength <= MAX_BACKGROUND_CONTEXT_BYTES
    ? context : null
}

export function validateBackgroundChatContext(input: unknown): input is BackgroundChatContext {
  if (!input || typeof input !== 'object') return false
  const context = input as Partial<BackgroundChatContext>
  return typeof context.systemPrompt === 'string' && typeof context.input === 'string' &&
    context.input.trim().length > 0 && Array.isArray(context.history) &&
    context.history.length <= 4000 &&
    context.history.every((message) => message && (message.role === 'user' || message.role === 'assistant') &&
      typeof message.content === 'string') &&
    typeof context.moodEnabled === 'boolean' && Number.isFinite(context.temperature) &&
    Number.isFinite(context.maxTokens) &&
    new TextEncoder().encode(JSON.stringify(context)).byteLength <= MAX_BACKGROUND_CONTEXT_BYTES
}
