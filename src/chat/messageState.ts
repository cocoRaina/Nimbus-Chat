import type { ChatMessage } from '../types'

function compareMessages(a: ChatMessage, b: ChatMessage) {
  return Date.parse(a.clientCreatedAt ?? a.createdAt) - Date.parse(b.clientCreatedAt ?? b.createdAt) ||
    Date.parse(a.createdAt) - Date.parse(b.createdAt)
}

export const sortMessages = (messages: ChatMessage[]) => [...messages].sort(compareMessages)

export const createClientId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

function consolidateMessage(existing: ChatMessage, incoming: ChatMessage): ChatMessage {
  return {
    ...existing,
    ...incoming,
    clientId: incoming.clientId || existing.clientId,
    clientCreatedAt: incoming.clientCreatedAt ?? existing.clientCreatedAt,
    pending: incoming.pending ?? false,
  }
}

export function updateMessage(messages: ChatMessage[], next: ChatMessage) {
  const index = messages.findIndex(message => message.sessionId === next.sessionId &&
    (message.id === next.id || Boolean(next.clientId && message.clientId === next.clientId)),
  )
  if (index < 0) return messages
  const previous = messages[index]
  const updated = consolidateMessage(previous, next)
  const result = messages.slice()
  result[index] = updated
  return compareMessages(previous, updated) === 0 ? result : result.sort(compareMessages)
}

function sameMessage(a: ChatMessage, b: ChatMessage) {
  return a.id === b.id && a.sessionId === b.sessionId && a.role === b.role &&
    a.content === b.content && a.createdAt === b.createdAt && a.clientId === b.clientId &&
    a.clientCreatedAt === b.clientCreatedAt && a.pending === b.pending &&
    (a.meta === b.meta || JSON.stringify(a.meta) === JSON.stringify(b.meta))
}

export function mergeMessages(local: ChatMessage[], remote: ChatMessage[]) {
  const merged = local.slice()
  const byId = new Map<string, number>()
  const byClientId = new Map<string, number>()
  const key = (sessionId: string, id: string) => sessionId + ':' + id
  const indexMessage = (message: ChatMessage, index: number) => {
    byId.set(key(message.sessionId, message.id), index)
    if (message.clientId) byClientId.set(key(message.sessionId, message.clientId), index)
  }
  local.forEach(indexMessage)

  let changed = false
  for (const message of remote) {
    const index = (message.clientId ? byClientId.get(key(message.sessionId, message.clientId)) : undefined) ??
      byId.get(key(message.sessionId, message.id))
    if (index === undefined) {
      indexMessage(message, merged.length)
      merged.push(message)
      changed = true
      continue
    }
    const existing = merged[index]
    const updated = consolidateMessage(existing, message)
    if (sameMessage(existing, updated)) continue
    merged[index] = updated
    indexMessage(updated, index)
    changed = true
  }
  return changed ? merged.sort(compareMessages) : local
}
