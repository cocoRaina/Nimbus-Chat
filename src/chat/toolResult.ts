const MAX_TOOL_RESULT_LENGTH = 32 * 1024

export function buildToolResult(
  call: { id: string; function: { name: string; arguments: string } },
  resultText: string,
  startedAt: number,
) {
  let content = resultText
  if (content.length > MAX_TOOL_RESULT_LENGTH) {
    const half = MAX_TOOL_RESULT_LENGTH / 2
    content = JSON.stringify({
      truncated: true,
      original_size_bytes: content.length,
      note: `Result exceeded ${MAX_TOOL_RESULT_LENGTH} bytes — keeping head + tail.`,
      head: content.slice(0, half),
      tail: content.slice(-half),
    })
  }

  let args: unknown = {}
  let result: unknown = content
  try { args = JSON.parse(call.function.arguments || '{}') } catch { /* keep {} */ }
  if (call.function.name === 'write_chat_file' && args && typeof args === 'object') {
    const { name } = args as { name?: unknown }
    args = { name }
  }
  if (call.function.name === 'set_essay_lock') args = {}
  try { result = JSON.parse(content) } catch { /* keep string */ }

  return {
    record: {
      name: call.function.name,
      args,
      result,
      duration_ms: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    },
    message: {
      role: 'tool' as const,
      tool_call_id: call.id,
      content,
    },
  }
}
