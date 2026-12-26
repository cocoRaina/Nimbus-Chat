type Receipt = { id: string; status: string; createdAt: string }
const stage = (status: string) => status === 'queued' ? 0 : status === 'running' ? 1 : 2

// POST, cancel and list responses may arrive in any order. Never turn a
// finished job back into a pending one, even on a slow mobile connection.
export function reconcileReceipts<T extends Receipt>(current: T[], incoming: T[], atPollStart?: T[]) {
  const earlier = new Set(atPollStart?.map(job => job.id))
  const next = new Map(incoming.map(job => [job.id, job]))
  for (const job of current) {
    const update = next.get(job.id)
    if (update ? stage(job.status) > stage(update.status) : !earlier.has(job.id)) {
      next.set(job.id, job)
    }
  }
  return [...next.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function relayCacheMode(provider: string, format: string, cc: boolean, automatic: boolean) {
  if (provider !== 'msuicode' || format !== 'anthropic') return undefined
  if (automatic) return cc ? 'cc-auto' : 'auto'
  return cc ? 'cc' : undefined
}
