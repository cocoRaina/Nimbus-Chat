// Read the data fields of each SSE event, even when network chunks split an
// event or a UTF-8 character. The chat loop owns the meaning of each payload.
export async function* readChatEvents(
  body: ReadableStream<Uint8Array>,
  onChunk: () => void,
) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return

      onChunk()
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop() ?? ''

      for (const event of events) {
        const data = event
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.replace(/^data:\s*/, ''))
          .join('\n')

        if (data === '[DONE]') return
        if (data) yield data
      }
    }
  } finally {
    reader.releaseLock()
  }
}
