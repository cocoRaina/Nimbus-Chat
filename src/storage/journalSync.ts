import type { Diary, HandoffLetter, TimelineEvent } from '../types'
import { supabase } from '../supabase/client'

type DiaryRow = {
  id: number
  date: string
  title: string | null
  author: string | null
  mood: string | null
  content: string
  created_at: string
}

const DIARY_SELECT_FIELDS = 'id,date,title,author,mood,content,created_at'

const mapDiaryRow = (row: DiaryRow): Diary => ({
  id: row.id,
  date: row.date,
  title: row.title,
  author: row.author,
  mood: row.mood,
  content: row.content,
  createdAt: row.created_at,
})

export const listDiaries = async (): Promise<Diary[]> => {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('diaries')
    .select(DIARY_SELECT_FIELDS)
    .order('date', { ascending: false })
  if (error) throw error
  return (data ?? []).map((row) => mapDiaryRow(row as DiaryRow))
}

export const createDiary = async (input: {
  date: string
  title?: string | null
  author?: string | null
  mood?: string | null
  content: string
}): Promise<Diary> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const { data, error } = await supabase
    .from('diaries')
    .insert({
      date: input.date,
      title: input.title ?? null,
      author: input.author ?? null,
      mood: input.mood ?? null,
      content: input.content,
    })
    .select(DIARY_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('创建日记失败')
  return mapDiaryRow(data as DiaryRow)
}

export const updateDiary = async (
  id: number,
  patch: { date?: string; title?: string | null; author?: string | null; mood?: string | null; content?: string },
): Promise<Diary> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const updates: Record<string, unknown> = {}
  if (typeof patch.date === 'string') updates.date = patch.date
  if (patch.title !== undefined) updates.title = patch.title
  if (patch.author !== undefined) updates.author = patch.author
  if (patch.mood !== undefined) updates.mood = patch.mood
  if (typeof patch.content === 'string') updates.content = patch.content
  const { data, error } = await supabase
    .from('diaries')
    .update(updates)
    .eq('id', id)
    .select(DIARY_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('更新日记失败')
  return mapDiaryRow(data as DiaryRow)
}

export const deleteDiary = async (id: number): Promise<void> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const { error } = await supabase.from('diaries').delete().eq('id', id)
  if (error) throw error
}

// ----- Handoff Letters -----

type HandoffLetterRow = {
  id: number
  date: string
  title: string | null
  content: string
  signature: string | null
  created_at: string
}

const LETTER_SELECT_FIELDS = 'id,date,title,content,signature,created_at'

const mapLetterRow = (row: HandoffLetterRow): HandoffLetter => ({
  id: row.id,
  date: row.date,
  title: row.title,
  content: row.content,
  signature: row.signature,
  createdAt: row.created_at,
})

export const listHandoffLetters = async (): Promise<HandoffLetter[]> => {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('handoff_letters')
    .select(LETTER_SELECT_FIELDS)
    .order('date', { ascending: false })
  if (error) throw error
  return (data ?? []).map((row) => mapLetterRow(row as HandoffLetterRow))
}

export const createHandoffLetter = async (input: {
  date: string
  title?: string | null
  content: string
  signature?: string | null
}): Promise<HandoffLetter> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const { data, error } = await supabase
    .from('handoff_letters')
    .insert({
      date: input.date,
      title: input.title ?? null,
      content: input.content,
      signature: input.signature ?? null,
    })
    .select(LETTER_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('创建交接信失败')
  return mapLetterRow(data as HandoffLetterRow)
}

export const updateHandoffLetter = async (
  id: number,
  patch: { date?: string; title?: string | null; content?: string; signature?: string | null },
): Promise<HandoffLetter> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const updates: Record<string, unknown> = {}
  if (typeof patch.date === 'string') updates.date = patch.date
  if (patch.title !== undefined) updates.title = patch.title
  if (typeof patch.content === 'string') updates.content = patch.content
  if (patch.signature !== undefined) updates.signature = patch.signature
  const { data, error } = await supabase
    .from('handoff_letters')
    .update(updates)
    .eq('id', id)
    .select(LETTER_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('更新交接信失败')
  return mapLetterRow(data as HandoffLetterRow)
}

export const deleteHandoffLetter = async (id: number): Promise<void> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const { error } = await supabase.from('handoff_letters').delete().eq('id', id)
  if (error) throw error
}

// ----- Timeline (里程碑事件) -----

type TimelineRow = {
  id: number
  event_date: string
  title: string
  description: string | null
  category: string | null
  importance: number | null
  source: string | null
  created_at: string
}

const TIMELINE_SELECT_FIELDS = 'id,event_date,title,description,category,importance,source,created_at'

const mapTimelineRow = (row: TimelineRow): TimelineEvent => ({
  id: row.id,
  eventDate: row.event_date,
  title: row.title,
  description: row.description,
  category: row.category ?? '日常',
  importance: row.importance ?? 3,
  source: row.source ?? 'manual',
  createdAt: row.created_at,
})

export const listTimelineEvents = async (): Promise<TimelineEvent[]> => {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('timeline')
    .select(TIMELINE_SELECT_FIELDS)
    .order('event_date', { ascending: false })
  if (error) throw error
  return (data ?? []).map((row) => mapTimelineRow(row as TimelineRow))
}

export const createTimelineEvent = async (input: {
  eventDate: string
  title: string
  description?: string | null
  category?: string | null
  importance?: number
}): Promise<TimelineEvent> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)))
  const { data, error } = await supabase
    .from('timeline')
    .insert({
      event_date: input.eventDate,
      title: input.title,
      description: input.description ?? null,
      category: input.category?.trim() || '日常',
      importance,
    })
    .select(TIMELINE_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('创建时间轴事件失败')
  return mapTimelineRow(data as TimelineRow)
}

export const updateTimelineEvent = async (
  id: number,
  patch: {
    eventDate?: string
    title?: string
    description?: string | null
    category?: string | null
    importance?: number
  },
): Promise<TimelineEvent> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const updates: Record<string, unknown> = {}
  if (typeof patch.eventDate === 'string') updates.event_date = patch.eventDate
  if (typeof patch.title === 'string') updates.title = patch.title
  if (patch.description !== undefined) updates.description = patch.description
  if (patch.category !== undefined) updates.category = patch.category?.trim() || '日常'
  if (typeof patch.importance === 'number') {
    updates.importance = Math.max(1, Math.min(5, Math.round(patch.importance)))
  }
  const { data, error } = await supabase
    .from('timeline')
    .update(updates)
    .eq('id', id)
    .select(TIMELINE_SELECT_FIELDS)
    .single()
  if (error || !data) throw error ?? new Error('更新时间轴事件失败')
  return mapTimelineRow(data as TimelineRow)
}

export const deleteTimelineEvent = async (id: number): Promise<void> => {
  if (!supabase) throw new Error('Supabase 客户端未配置')
  const { error } = await supabase.from('timeline').delete().eq('id', id)
  if (error) throw error
}
