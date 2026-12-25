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

    const next = pending.entries().next()
    if (next.done) return
    const [sessionId, { dueAt, messageIds }] = next.value
    if (dispatching) return
    if (dueAt > Date.now() || isBusy(sessionId)) {
      const delay = dueAt > Date.now() ? dueAt - Date.now() : REPLY_DELAY_MS
      timer = setTimeout(schedule, delay)
      return
    }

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
