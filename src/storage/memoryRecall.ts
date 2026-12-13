import { supabase } from '../supabase/client'
import { pickVisibleRecall } from '../chat/recallQuery'

// 每轮自动召回：发送前拿用户这条新消息去打 search_memory Edge Function
// （和 AI 手动调的 search_memory 工具同一条混合检索管线：向量 + 关键词 RRF
// + 时间近度），把 top 命中拼成一行注入用户消息前缀。锁定记忆已常驻
// system prompt，这里补的是"AI 没想起来去搜"的未锁定长尾。
//
// 结果冻结进该消息的 meta.memoryRecall（和天气/心情旁白同款模式），重放
// 逐字节稳定，不碰缓存前缀。

const MAX_ITEMS = 3
const SNIPPET_LEN = 80
const TIMEOUT_MS = 3500

// 环形日志（仅本次启动，内存态）：Diagnostics「记忆状态」tab 读它来判断
// 每轮召回是否健康运行。hits=-1 表示该轮召回超时/失败（消息照常发出）。
export type RecallLogEntry = { at: number; query: string; hits: number; preview: string }
const recallLog: RecallLogEntry[] = []
const MAX_LOG = 20
const logRecall = (entry: RecallLogEntry) => {
  recallLog.push(entry)
  if (recallLog.length > MAX_LOG) recallLog.shift()
}
export const getRecallLog = (): RecallLogEntry[] => [...recallLog].reverse()

type RecallRow = {
  id?: unknown
  source?: string
  title?: string | null
  content?: string | null
  created_at?: string | null
  recall_path?: string
}

// 每条召回带上日期——不带的话小机的时间线是糊的:「她提过想去海边」分不清
// 是上周还是三个月前。diary/letter 的 created_at 已是真实日期(2026-06-12
// 迁移),memory 条目的 created_at 是记下来的时间,同样有定位价值。
const fmtRecallDate = (iso?: string | null): string => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

export const fetchAutoRecall = async (query: string): Promise<RecallRow[]> => {
  if (!supabase) return []
  const q = query.trim()
  if (!q) return []
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const invoke = supabase.functions.invoke('search_memory', {
      body: { query: q.slice(0, 300), count: 8, mode: 'auto', lean: true, exclude_locked: true },
    })
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('recall timeout')), TIMEOUT_MS)
    })
    const { data, error } = await Promise.race([invoke, timeout])
    if (error || data?.error) throw error ?? new Error(String(data.error))
    if (Array.isArray(data?.results) && data.results.length) return data.results
    logRecall({ at: Date.now(), query: q.slice(0, 40), hits: 0, preview: '（没有相关记忆）' })
    return []
  } catch (error) {
    logRecall({ at: Date.now(), query: q.slice(0, 40), hits: -1, preview: String(error) })
    return []
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export function formatAutoRecall(query: string, rows: RecallRow[], context: string[]): string | null {
  const snippets = rows.flatMap((row) => {
    if (row.recall_path === 'shared_tags') return []
    const content = String(row.content ?? row.title ?? '').trim()
    if (!content) return []
    const snippet = content.slice(0, SNIPPET_LEN)
    const date = fmtRecallDate(row.created_at)
    const tag = row.source && row.source !== 'memory'
      ? `[${row.source}${date ? ` ${date}` : ''}] `
      : date ? `(${date}) ` : ''
    return [{ snippet, line: `${tag}${snippet}${content.length > SNIPPET_LEN ? '…' : ''}` }]
  })
  const picked = pickVisibleRecall(snippets, context, MAX_ITEMS)
  const line = picked.map(({ line }) => line).join('；') || null
  if (query && rows.length) logRecall({
    at: Date.now(), query: query.slice(0, 40), hits: picked.length, preview: line?.slice(0, 120) ?? '（已经在当前上下文中）',
  })
  return line
}
