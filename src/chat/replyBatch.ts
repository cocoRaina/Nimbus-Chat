const REPLY_DELAY_MS = 5_000

export function createReplyBatch({
  isBusy,
  reply,
}: {
  isBusy: (sessionId: string) => boolean
  reply: (sessionId: string, messageIds: string[]) => Promise<unknown>
}) {
  const pending = new Map<string, { dueAt: number; messageIds: string[] }>()
  let composingSession: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let dispatching = false

  function schedule() {
    clearTimeout(timer)
    timer = undefined

    if (dispatching || !pending.size) return
    const now = Date.now()
    // Only a busy conversation waits. Another batch can be ready first.
    let delay = REPLY_DELAY_MS
    const next = Array.from(pending).find(([sessionId, { dueAt }]) => {
      if (dueAt <= now && !isBusy(sessionId)) return true
      delay = Math.min(delay, dueAt > now ? dueAt - now : 1000)
      return false
    })
    if (!next) {
      timer = setTimeout(schedule, delay)
      return
    }
    const [sessionId, { messageIds }] = next
    pending.delete(sessionId)
    if (composingSession === sessionId) composingSession = undefined
    dispatching = true
    void reply(sessionId, messageIds)
      .catch((error) => console.warn('连发回复启动失败', error))
      .finally(() => {
        dispatching = false
        schedule()
      })
  }

  return {
    arm(sessionId: string, messageId?: string) {
      const now = Date.now()
      const previous = composingSession && pending.get(composingSession)
      if (previous && composingSession !== sessionId) previous.dueAt = now
      composingSession = sessionId
      const messageIds = pending.get(sessionId)?.messageIds ?? []
      if (messageId && !messageIds.includes(messageId)) messageIds.push(messageId)
      pending.set(sessionId, { dueAt: now + REPLY_DELAY_MS, messageIds })
      schedule()
    },
    activity() {
      const current = composingSession && pending.get(composingSession)
      if (!current) return
      current.dueAt = Date.now() + REPLY_DELAY_MS
      schedule()
    },
    cancel(sessionId: string) {
      pending.delete(sessionId)
      if (composingSession === sessionId) composingSession = undefined
      schedule()
    },
    clear() {
      pending.clear()
      composingSession = undefined
      clearTimeout(timer)
      timer = undefined
    },
  }
}
