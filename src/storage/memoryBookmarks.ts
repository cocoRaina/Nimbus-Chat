import { supabase } from '../supabase/client'
import type { ChatMessage } from '../types'

export type MemoryBookmark = {
  id: string
  session_id: string
  message_id: string
  title: string
  excerpt: string
  created_at: string
}

export async function saveMemoryBookmark(message: ChatMessage, title?: string) {
  if (!supabase) throw new Error('请先登录')
  const excerpt = message.content.trim().slice(0, 800)
  if (!excerpt || message.pending || message.meta?.streaming) throw new Error('这条消息还不能收藏')
  const { error } = await supabase.from('memory_bookmarks').upsert({
    session_id: message.sessionId,
    message_id: message.id,
    title: (title?.trim() || excerpt.slice(0, 26)).slice(0, 120),
    excerpt,
  }, { onConflict: 'user_id,session_id,message_id', ignoreDuplicates: true })
  if (error) throw error
}

export async function listMemoryBookmarks(): Promise<MemoryBookmark[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('memory_bookmarks')
    .select('id,session_id,message_id,title,excerpt,created_at')
    .order('created_at', { ascending: false }).limit(100)
  if (error) throw error
  return data ?? []
}
