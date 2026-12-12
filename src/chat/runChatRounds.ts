import type { Dispatch, SetStateAction } from 'react'
import type { StreamingToolCall } from './chatRequest'
import { buildToolResult } from './toolResult.ts'

export async function runChatRounds(
  limit: number,
  signal: AbortSignal,
  runRound: (iteration: number) => Promise<'done' | 'continue'>,
) {
  for (let iteration = 1; iteration <= limit; iteration++) {
    signal.throwIfAborted()
    if (await runRound(iteration) === 'done') return { iteration, completed: true }
  }
  return { iteration: limit, completed: false }
}

export async function runToolCalls({
  calls, execute, onResult, setToolStatus, signal,
}: {
  calls: StreamingToolCall[]
  execute: (call: StreamingToolCall) => Promise<string>
  onResult: (result: ReturnType<typeof buildToolResult>) => void
  setToolStatus: Dispatch<SetStateAction<string>>
  signal: AbortSignal
}) {
  for (const call of calls) {
    signal.throwIfAborted()
    const startedAt = Date.now()
    let resultText: string
    try {
      resultText = await execute(call)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      resultText = JSON.stringify({ error: message })
      const failure = `❌ ${call.function.name} 失败：${message.slice(0, 60)}`
      setToolStatus(failure)
      setTimeout(() => {
        setToolStatus((current) => (current === failure ? '' : current))
      }, 3000)
    }
    onResult(buildToolResult(call, resultText, startedAt))
  }
  signal.throwIfAborted()
  setToolStatus('')
}
