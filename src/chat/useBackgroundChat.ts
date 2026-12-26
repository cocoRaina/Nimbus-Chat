import { reconcileReceipts, relayCacheMode } from './backgroundReceipts'
import type { ChatMessage } from '../types'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackgroundChatContext } from './backgroundChatContext'
import { supabase } from '../supabase/client'
import { getProviderConfig, getRelayCcHeaders, getRelayNoBreakpoints } from '../storage/apiProvider'
import { getVpsUrl, isBackgroundChatEnabled, VPS_BACKGROUND_CHAT_CHANGED, vfetch } from '../storage/vpsConfig'
import { createClientId } from './messageState'

export type BackgroundChatJob = {
  id: string
  sessionId: string
  createdAt: string
  status: 'queued' | 'running' | 'done' | 'cancelled' | 'interrupted' | 'timed_out' | 'error'
  error?: string
  messageId?: string
  batchMessageIds?: string[]
  replyId?: string
  draftText?: string
  displayTime?: string
  toolEvents?: NonNullable<ChatMessage['meta']>['tool_calls']
  flow?: NonNullable<ChatMessage['meta']>['flow']
}

type Turn = {
  id: string
  sessionId: string
  batchMessageIds: string[]
  context: BackgroundChatContext
  model: string
  provider: string
  format: string
  baseUrl: string
  cacheMode?: ReturnType<typeof relayCacheMode>
  reasoning: boolean
}

type OutboxEntry = { turn: Turn; time: string }
const isPending = (job: BackgroundChatJob) => job.status === 'queued' || job.status === 'running'
const outboxKey = (userId: string) => 'nimbus.vps-chat.outbox:' + userId + ':' + getVpsUrl()
const acceptedKey = (userId: string) => 'nimbus.vps-chat.accepted:' + userId + ':' + getVpsUrl()

function readAccepted(userId: string): BackgroundChatJob[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(acceptedKey(userId)) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

function readOutbox(userId: string): OutboxEntry[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(outboxKey(userId)) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

function changeOutbox(userId: string, update: (rows: OutboxEntry[]) => OutboxEntry[]) {
  localStorage.setItem(outboxKey(userId), JSON.stringify(update(readOutbox(userId))))
}

async function vpsChatRequest(path: string, body?: Record<string, unknown>) {
  const { data } = await supabase?.auth.getSession() ?? {}
  if (!data?.session?.access_token) throw new Error('需要登录才能使用后台聊天。')
  return vfetch('/api/background-chat' + path, {
    method: body ? 'POST' : 'GET',
    ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { Authorization: 'Bearer ' + data.session.access_token },
    signal: AbortSignal.timeout(8000),
  })
}

export function useBackgroundChat(userId: string | undefined) {
  const [enabled, setEnabled] = useState(isBackgroundChatEnabled)
  const [state, setState] = useState<{ owner?: string; jobs: BackgroundChatJob[]; unconfirmed: OutboxEntry[] }>({
    jobs: [], unconfirmed: [],
  })
  const stateRef = useRef(state)
  const requests = useRef(new Set<string>())
  const ownerRef = useRef(userId)
  useEffect(() => { ownerRef.current = userId }, [userId])

  const publish = useCallback((owner: string, jobs: BackgroundChatJob[]) => {
    if (ownerRef.current !== owner) return
    // Remember acknowledgements across app restarts. Losing the connection
    // afterwards does not make an already-accepted task safe to replay.
    // Keep only receipts. Draft text and active tool data belong in memory.
    try {
      const key = acceptedKey(owner)
      const receipts = jobs.filter(isPending).map(({ id, sessionId, createdAt, status, replyId, batchMessageIds }) =>
        ({ id, sessionId, createdAt, status, replyId, batchMessageIds }))
      const saved = localStorage.getItem(key)
      if (!receipts.length) {
        if (saved !== null) localStorage.removeItem(key)
      } else {
        const value = JSON.stringify(receipts)
        if (value !== saved) localStorage.setItem(key, value)
      }
    } catch { /* usable in memory */ }
    const previous = stateRef.current.owner === owner ? stateRef.current.jobs : []
    const next = { owner, jobs: jobs.map((job) => {
      if (job.status !== 'done') return job
      const last = previous.find((item) => item.id === job.id)
      return last?.draftText !== undefined ? {
        ...job, draftText: last.draftText, displayTime: last.displayTime,
        toolEvents: last.toolEvents, flow: last.flow,
      } : job
    }), unconfirmed: readOutbox(owner) }
    stateRef.current = next
    setState(next)
  }, [])

  const submitSaved = useCallback(async (owner: string, entry: OutboxEntry) => {
    const { id } = entry.turn
    if (requests.current.has(id) || ownerRef.current !== owner) return
    requests.current.add(id)
    try {
      const response = await vpsChatRequest('/jobs', entry.turn)
      const payload = await response.json() as { job?: BackgroundChatJob; code?: string }
      if (ownerRef.current !== owner) return
      if (response.ok && payload.job) {
        changeOutbox(owner, (rows) => rows.filter((row) => row.turn.id !== id))
        const previous = stateRef.current.owner === owner ? stateRef.current.jobs : readAccepted(owner)
        const job = payload.job
        publish(owner, reconcileReceipts(previous, [job]))
      } else if (['invalid_request', 'session_missing'].includes(payload.code ?? '')) {
        changeOutbox(owner, (rows) => rows.filter((row) => row.turn.id !== id))
        const previous = stateRef.current.owner === owner ? stateRef.current.jobs : readAccepted(owner)
        publish(owner, [...previous, {
          id, sessionId: entry.turn.sessionId, createdAt: entry.time, status: 'error',
          error: '这条消息未提交到后台。请检查会话和 VPS 模型配置，再重新发送。',
        }])
      }
      // A timeout or ambiguous response leaves the same ID in the outbox.
    } catch { /* Reconcile with the VPS on the next refresh. */ }
    finally { requests.current.delete(id) }
  }, [publish])

  useEffect(() => {
    const change = () => setEnabled(isBackgroundChatEnabled())
    window.addEventListener(VPS_BACKGROUND_CHAT_CHANGED, change)
    return () => window.removeEventListener(VPS_BACKGROUND_CHAT_CHANGED, change)
  }, [])

  useEffect(() => {
    if (!userId || (!enabled && !readAccepted(userId).length && !readOutbox(userId).length)) return
    let live = true
    let polling = false
    const refresh = async () => {
      if (!live || polling || document.visibilityState === 'hidden') return
      polling = true
      try {
        const before = stateRef.current
        const response = await vpsChatRequest('/jobs')
        if (!response.ok || !live) return
        const { jobs } = await response.json() as { jobs: BackgroundChatJob[] }
        if (!live || !Array.isArray(jobs)) return
        const accepted = new Set(jobs.map((job) => job.id))
        if (readOutbox(userId).some((entry) => accepted.has(entry.turn.id))) {
          changeOutbox(userId, (entries) => entries.filter((entry) => !accepted.has(entry.turn.id)))
        }
        const current = stateRef.current.owner === userId ? stateRef.current.jobs : []
        publish(userId, reconcileReceipts(current, jobs, before.owner === userId ? before.jobs : []))
        for (const entry of readOutbox(userId)) {
          if (!live) break
          await submitSaved(userId, entry)
        }
      } catch { /* Keep pending jobs visible on temporary disconnection. */ }
      finally { polling = false }
    }
    const initial = stateRef.current.owner === userId ? stateRef.current.jobs : readAccepted(userId)
    // Defer initial state publication so the effect remains a subscription.
    queueMicrotask(() => { if (live) publish(userId, initial) })
    void refresh()
    // When idle, sync on startup, reconnect and return to the foreground only.
    const timer = window.setInterval(() => {
      const { jobs, unconfirmed } = stateRef.current
      if (unconfirmed.length || jobs.some(isPending)) void refresh()
    }, 1250)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      window.clearInterval(timer)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, userId, publish, submitSaved])

  const hasPending = useCallback((sessionId: string) => {
    if (!userId) return false
    const current = stateRef.current
    const { jobs, unconfirmed } = current.owner === userId ? current
      : { jobs: readAccepted(userId), unconfirmed: readOutbox(userId) }
    return jobs.some(job => job.sessionId === sessionId && isPending(job)) ||
      unconfirmed.some(entry => entry.turn.sessionId === sessionId)
  }, [userId])

  const submit = useCallback(async ({
    sessionId, batchMessageIds, context, model, reasoning,
  }: Pick<Turn, 'sessionId' | 'batchMessageIds' | 'context' | 'model' | 'reasoning'>) => {
    if (!userId || !isBackgroundChatEnabled()) return null
    const { id: provider, format, baseUrl } = getProviderConfig()
    const cacheMode = relayCacheMode(provider, format, getRelayCcHeaders(), getRelayNoBreakpoints())
    const selection = { model, provider, format, baseUrl, cacheMode } as const
    try {
      const response = await vpsChatRequest('/check', selection)
      if (!response.ok) return null
      const check = await response.json()
      if (check.available !== true || (cacheMode && check.cacheMode !== cacheMode)) return null
    } catch { return null }

    const id = createClientId()
    const time = new Date().toISOString()
    const entry: OutboxEntry = {
      time,
      turn: { ...selection, id, sessionId, batchMessageIds, context, reasoning },
    }
    // The POST has not started yet. If durable retry storage is unavailable,
    // this turn can safely use the existing direct path.
    try { changeOutbox(userId, (rows) => [...rows, entry]) } catch { return null }
    publish(userId, stateRef.current.owner === userId ? stateRef.current.jobs : [])
    void submitSaved(userId, entry)
    return true
  }, [userId, publish, submitSaved])

  const cancel = useCallback(async (id: string) => {
    if (!userId) return
    const response = await vpsChatRequest('/jobs/' + encodeURIComponent(id) + '/cancel', {})
    const { job } = await response.json() as { job?: BackgroundChatJob }
    if (!response.ok || !job) throw new Error('暂时无法停止后台回复。')
    const previous = stateRef.current.owner === userId ? stateRef.current.jobs : []
    publish(userId, reconcileReceipts(previous, [job]))
  }, [userId, publish])

  const jobs = state.owner === userId ? state.jobs : []
  const unconfirmed = state.owner === userId ? state.unconfirmed : []
  const drafts: ChatMessage[] = jobs.flatMap((job) => {
    if ((job.status !== 'running' && job.status !== 'done') || !job.replyId ||
      (!job.draftText && !job.toolEvents?.length && !job.flow?.length)) return []
    const displayTime = job.displayTime ?? job.createdAt
    return [{
      id: job.replyId, sessionId: job.sessionId, clientId: job.replyId, role: 'assistant',
      content: job.draftText ?? '', createdAt: displayTime, clientCreatedAt: displayTime,
      pending: true, meta: { streaming: true, tool_calls: job.toolEvents, flow: job.flow },
    }]
  })
  return { jobs, drafts, unconfirmed, submit, cancel, hasPending }
}
