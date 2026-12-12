import type { ChatMessage, ChatSession } from '../types'
import { addMessage } from '../storage/chatStorage'
import { addRemoteMessage } from '../storage/supabaseSync'
import { updateMessage } from './messageState'

export function saveAssistantReply({
  sessionId, content, meta, clientId, clientCreatedAt, remoteUserId, partial,
  messagesRef, sessionsRef, applySnapshot,
}: {
  sessionId: string
  content: string
  meta: ChatMessage['meta']
  clientId: string
  clientCreatedAt: string
  remoteUserId?: string
  partial: boolean
  messagesRef: { current: ChatMessage[] }
  sessionsRef: { current: ChatSession[] }
  applySnapshot: (sessions: ChatSession[], messages: ChatMessage[]) => void
}) {
  const apply = (message: ChatMessage, updatedAt: string) => {
    const messages = updateMessage(messagesRef.current, { ...message, pending: false })
    const sessions = sessionsRef.current.map((session) =>
      session.id === sessionId ? { ...session, updatedAt } : session,
    )
    applySnapshot(sessions, messages)
  }

  const local = addMessage(sessionId, 'assistant', content, meta, { clientId, clientCreatedAt })
  if (local) apply(local.message, local.session.updatedAt)
  if (!remoteUserId) return

  const remote = addRemoteMessage(sessionId, remoteUserId, 'assistant', content, clientId, clientCreatedAt, meta)
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('supabase timeout')), 5000)
  })
  void Promise.race([remote, deadline])
    .then(({ message, updatedAt }) => apply(message, updatedAt))
    .catch((error) => console.warn(partial ? '后台同步中断回复失败' : '后台同步助手回复失败', error))
    .finally(() => clearTimeout(timeout))
}
