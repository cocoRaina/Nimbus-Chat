import type { Memory } from '../types'
import { supabase } from '../supabase/client'

type MemoryRow = {
  id: number
  category: string | null
  content: string
  tags: string[] | null
  source: string | null
  locked: boolean | null
  created_at: string
  updated_at: string
}

const mapMemoryRow = (row: MemoryRow): Memory => ({
  id: row.id,
  category: row.category ?? '日常',
  content: row.content,
  tags: row.tags ?? [],
  source: row.source ?? 'manual',
  locked: row.locked ?? false,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const MEMORY_SELECT_FIELDS = 'id,category,content,tags,source,locked,created_at,updated_at'

export const listMemories = async (): Promise<Memory[]> => {
  if (!supabase) {
    return []
  }
  const { data, error } = await supabase
    .from('memories')
    .select(MEMORY_SELECT_FIELDS)
    .order('created_at', { ascending: false })
  if (error) {
    throw error
  }
  return (data ?? []).map((row) => mapMemoryRow(row as MemoryRow))
}

// Fetch only LOCKED memories — these are the ones the user pinned as
// important. The vault accumulates a lot of noise (old / imported / junk
// memories), so we only auto-inject the curated locked set; everything else
// stays searchable via search_memory but out of the always-on prefix.
export const listLockedMemories = async (): Promise<Memory[]> => {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('memories')
    .select(MEMORY_SELECT_FIELDS)
    .eq('locked', true)
    .order('created_at', { ascending: false })
  if (error) {
    throw error
  }
  return (data ?? []).map((row) => mapMemoryRow(row as MemoryRow))
}

// Builds the "always-injected" core-memory block for the chat system prompt
// from the LOCKED memories only. Sorted by id so the bytes are stable across
// turns → Anthropic prompt cache keeps hitting; the block only changes (one
// cold write next turn) when the user locks/unlocks/edits a memory.
export const buildMemorySystemSection = (memories: Memory[]): string => {
  const locked = memories.filter((m) => m.locked)
  if (!locked.length) return ''
  const sorted = locked.sort((a, b) => a.id - b.id)
  const lines = sorted.map((m) => {
    const tags = m.tags.length > 0 ? ' ' + m.tags.map((t) => `#${t}`).join(' ') : ''
    return `- （${m.category}）${m.content}${tags}`
  })
  return (
    '\n\n## 关于 TA 的核心记忆\n' +
    '（以下是用户标记为重要、要你长期记住的事，默认已知，**无需**用搜索工具去查；' +
    '其余未锁定的记忆、以及日记 / 交接信 / 时间轴，才用 search_memory / search_handoff 读取。）\n' +
    lines.join('\n')
  )
}

// Compact snapshot of the user's recent health state for daily injection
// into the first user message of the day. Returns null if no data exists.
export const createMemory = async (input: {
  content: string
  category?: string
  tags?: string[]
  source?: string
}): Promise<Memory> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const { data, error } = await supabase
    .from('memories')
    .insert({
      content: input.content,
      category: input.category?.trim() || '日常',
      tags: input.tags ?? [],
      // Only pass source when the caller actually wants to override
      // the column default ('manual'). Without this, AI-promoted
      // memories would silently fall into the manual bucket.
      ...(input.source ? { source: input.source } : {}),
    })
    .select(MEMORY_SELECT_FIELDS)
    .single()
  if (error || !data) {
    throw error ?? new Error('创建记忆失败')
  }
  return mapMemoryRow(data as MemoryRow)
}

export const updateMemory = async (
  id: number,
  patch: {
    content?: string
    category?: string
    tags?: string[]
    locked?: boolean
  },
): Promise<Memory> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (typeof patch.content === 'string') updates.content = patch.content
  if (typeof patch.category === 'string') updates.category = patch.category.trim() || '日常'
  if (Array.isArray(patch.tags)) updates.tags = patch.tags
  if (typeof patch.locked === 'boolean') updates.locked = patch.locked
  // When content changes, clear embedding so the trigger recomputes it via auto_embed.
  if (typeof patch.content === 'string') {
    updates.embedding = null
  }
  const { data, error } = await supabase
    .from('memories')
    .update(updates)
    .eq('id', id)
    .select(MEMORY_SELECT_FIELDS)
    .single()
  if (error || !data) {
    throw error ?? new Error('更新记忆失败')
  }
  return mapMemoryRow(data as MemoryRow)
}

export const deleteMemory = async (id: number): Promise<void> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const { error } = await supabase.from('memories').delete().eq('id', id)
  if (error) {
    throw error
  }
}

export const listMemoryCategories = async (): Promise<string[]> => {
  if (!supabase) {
    return []
  }
  const { data, error } = await supabase
    .from('memories')
    .select('category')
    .order('category', { ascending: true })
  if (error) {
    throw error
  }
  const set = new Set<string>()
  for (const row of (data ?? []) as Array<{ category: string | null }>) {
    if (row.category) set.add(row.category)
  }
  return Array.from(set)
}
