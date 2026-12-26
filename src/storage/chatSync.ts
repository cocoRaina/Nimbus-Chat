import { messageDeleteFilter } from '../chat/messageDeleteFilter'
import type { ChatMessage, ChatSession } from '../types'
import { supabase } from '../supabase/client'
import { requireAuthenticatedUserId } from './requireUser'

type SessionRow = {
  id: string
  user_id: string
  title: string
  created_at: string
  updated_at: string
  override_model: string | null
  override_reasoning: boolean | null
  is_archived: boolean | null
  archived_at: string | null
}

type MessageRow = {
  id: string
  session_id: string
  user_id: string
  role: ChatMessage['role']
  content: string
  created_at: string
  client_id: string | null
  client_created_at: string | null
  meta: ChatMessage['meta'] | null
}


const mapSessionRow = (row: SessionRow): ChatSession => ({
  id: row.id,
  title: row.title,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  overrideModel: row.override_model ?? null,
  overrideReasoning: row.override_reasoning ?? null,
  isArchived: row.is_archived ?? false,
  archivedAt: row.archived_at ?? null,
})

const mapMessageRow = (row: MessageRow): ChatMessage => ({
  id: row.id,
  sessionId: row.session_id,
  role: row.role,
  content: row.content,
  createdAt: row.created_at,
  clientId: row.client_id ?? row.id,
  clientCreatedAt: row.client_created_at,
  meta: row.meta ?? undefined,
  pending: false,
})

export const fetchRemoteSessions = async (userId: string): Promise<ChatSession[]> => {
  if (!supabase) {
    return []
  }
  const { data, error } = await supabase
    .from('sessions')
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
  if (error) {
    throw error
  }
  return (data ?? []).map(mapSessionRow)
}

export const fetchRemoteMessages = async (userId: string): Promise<ChatMessage[]> => {
  if (!supabase) {
    return []
  }
  // Fetch most recent messages first so the PostgREST 1000-row default limit
  // always covers the user's active sessions (not the oldest archived ones).
  // applySnapshot / mergeMessages re-sorts ascending; localStorage fills in
  // older messages that fall outside this window.
  // Limit to recent 300 messages to avoid slow loads on large histories.
  // localStorage covers older messages; this window focuses on the active window.
  const { data, error } = await supabase
    .from('messages')
    .select('id,session_id,user_id,role,content,created_at,client_id,client_created_at,meta')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(300)
  if (error) {
    throw error
  }
  return (data ?? []).map(mapMessageRow)
}

// 真实的「每会话消息条数」——抽屉列表用。走 RPC 在云端聚合，不把全部消息
// 拉到前端（fetchRemoteMessages 只加载最近 300 条窗口，归档老会话不在窗口内
// 会算成 0 条）。失败返回空对象，调用方回退到内存计数，绝不阻塞。
export const fetchSessionMessageCounts = async (): Promise<Record<string, number>> => {
  if (!supabase) return {}
  const { data, error } = await supabase.rpc('session_message_counts')
  if (error || !data) return {}
  const out: Record<string, number> = {}
  for (const row of data as Array<{ session_id: string; count: number }>) {
    out[row.session_id] = Number(row.count) || 0
  }
  return out
}

export type SessionHistoryCursor = Pick<ChatMessage, 'id' | 'createdAt'>

export const fetchSessionRecentMessages = async (
  sessionId: string,
  limit = 20,
  before: SessionHistoryCursor | null = null,
  signal?: AbortSignal,
): Promise<ChatMessage[]> => {
  if (!supabase) return []
  let query = supabase
    .from('messages')
    .select('id,session_id,user_id,role,content,created_at,client_id,client_created_at,meta')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)
  if (before) {
    query = query.or(`created_at.lt.${before.createdAt},and(created_at.eq.${before.createdAt},id.lt.${before.id})`)
  }
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw error
  return ((data ?? []) as MessageRow[]).map(mapMessageRow)
}

export const createRemoteSession = async (
  userId: string,
  title: string,
  id?: string,
): Promise<ChatSession> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('sessions')
    .insert({
      ...(id ? { id } : {}),
      user_id: userId,
      title,
      created_at: now,
      updated_at: now,
    })
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .single()
  if (error || !data) {
    throw error ?? new Error('创建会话失败')
  }
  return mapSessionRow(data as SessionRow)
}

export const renameRemoteSession = async (
  sessionId: string,
  title: string,
): Promise<ChatSession> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('sessions')
    .update({ title, updated_at: now })
    .eq('id', sessionId)
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .single()
  if (error || !data) {
    throw error ?? new Error('更新会话失败')
  }
  return mapSessionRow(data as SessionRow)
}

export const updateRemoteSessionOverride = async (
  sessionId: string,
  overrideModel: string | null,
): Promise<ChatSession> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('sessions')
    .update({ override_model: overrideModel, updated_at: now })
    .eq('id', sessionId)
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .single()
  if (error || !data) {
    throw error ?? new Error('更新会话模型失败')
  }
  return mapSessionRow(data as SessionRow)
}

export const updateRemoteSessionReasoningOverride = async (
  sessionId: string,
  overrideReasoning: boolean | null,
): Promise<ChatSession> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('sessions')
    .update({ override_reasoning: overrideReasoning, updated_at: now })
    .eq('id', sessionId)
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .single()
  if (error || !data) {
    throw error ?? new Error('更新会话思考链失败')
  }
  return mapSessionRow(data as SessionRow)
}


export const updateRemoteSessionArchiveState = async (
  sessionId: string,
  isArchived: boolean,
): Promise<ChatSession> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const userId = await requireAuthenticatedUserId()
  const updates = isArchived
    ? { is_archived: true, archived_at: new Date().toISOString() }
    : { is_archived: false, archived_at: null }
  const { data, error } = await supabase
    .from('sessions')
    .update(updates)
    .eq('id', sessionId)
    .eq('user_id', userId)
    .select('id,user_id,title,created_at,updated_at,override_model,override_reasoning,is_archived,archived_at')
    .single()
  if (error || !data) {
    throw error ?? new Error('更新会话抽屉状态失败')
  }
  return mapSessionRow(data as SessionRow)
}

export const deleteRemoteSession = async (sessionId: string) => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  // messages.session_id has ON DELETE CASCADE (see init.sql), so deleting the
  // session removes its messages atomically. The old two-step delete (messages
  // then session) could leave an empty session behind if the second step
  // failed.
  const { error: sessionError } = await supabase
    .from('sessions')
    .delete()
    .eq('id', sessionId)
  if (sessionError) {
    throw sessionError
  }
}

export const addRemoteMessage = async (
  sessionId: string,
  userId: string,
  role: ChatMessage['role'],
  content: string,
  clientId: string,
  clientCreatedAt: string,
  meta?: ChatMessage['meta'],
): Promise<{ message: ChatMessage; updatedAt: string }> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const safeMeta = meta ?? {}
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('messages')
    .insert({
      session_id: sessionId,
      user_id: userId,
      role,
      content,
      created_at: now,
      client_id: clientId,
      client_created_at: clientCreatedAt,
      meta: safeMeta,
    })
    .select('id,session_id,user_id,role,content,created_at,client_id,client_created_at,meta')
    .single()
  if (error || !data) {
    throw error ?? new Error('发送消息失败')
  }
  // The insert is already committed. A session timestamp failure must not
  // turn an acknowledged message into a failed send or trigger a second insert.
  void Promise.resolve(supabase.from('sessions').update({ updated_at: now })
    .eq('id', sessionId).lt('updated_at', now))
    .then(({ error }) => { if (error) console.warn('更新会话时间失败', error) })
    .catch((error) => console.warn('更新会话时间失败', error))
  return { message: mapMessageRow(data as MessageRow), updatedAt: now }
}

// Overwrite a message's meta in place（自动召回结果冻进已落库的用户消息用）。
// Same id-or-client_id matching as deleteRemoteMessages, for the same race
// reason: server insert may still be in flight, then the local clientId is
// the only handle we have.
export const updateRemoteMessageMeta = async (
  messageId: string,
  meta: ChatMessage['meta'],
): Promise<void> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const filters = [`client_id.eq.${messageId}`]
  if (UUID_RE.test(messageId)) filters.unshift(`id.eq.${messageId}`)
  const { error } = await supabase
    .from('messages')
    .update({ meta: meta ?? {} })
    .or(filters.join(','))
  if (error) {
    throw error
  }
}

export const deleteRemoteMessages = async (sessionId: string, messageIds: string[]) => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const filter = messageDeleteFilter(messageIds)
  if (!filter) return
  const { error } = await supabase.from('messages').delete().eq('session_id', sessionId).or(filter)
  if (error) throw error
}
