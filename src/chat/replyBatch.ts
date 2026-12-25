const REPLY_DELAY_MS = 5_000

export function createReplyBatch({
  isBusy,
  reply,
}: {
  isBusy: () => boolean
  reply: (sessionId: string) => Promise<unknown>
}) {
  const pending = new Map<string, number>()
  let composingSession: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let dispatching = false

  function schedule() {
    clearTimeout(timer)
    timer = undefined

    const next = pending.entries().next()
    if (next.done) return
    const [sessionId, dueAt] = next.value
    if (dispatching) return
    if (dueAt > Date.now() || isBusy()) {
      const delay = dueAt > Date.now() ? dueAt - Date.now() : REPLY_DELAY_MS
      timer = setTimeout(schedule, delay)
      return
    }

    pending.delete(sessionId)
    if (composingSession === sessionId) composingSession = undefined
    dispatching = true
    void reply(sessionId)
      .catch((error) => console.warn('连发回复启动失败', error))
      .finally(() => {
        dispatching = false
        schedule()
      })
  }

  return {
    hasPending(sessionId: string) { return dispatching || pending.has(sessionId) },
    arm(sessionId: string) {
      const now = Date.now()
      if (composingSession && composingSession !== sessionId) pending.set(composingSession, now)
      composingSession = sessionId
      pending.set(sessionId, now + REPLY_DELAY_MS)
      schedule()
    },
    activity() {
      if (!composingSession) return
      pending.set(composingSession, Date.now() + REPLY_DELAY_MS)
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
