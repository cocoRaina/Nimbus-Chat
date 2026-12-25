import { listMemoryBookmarks, saveMemoryBookmark } from '../storage/memoryBookmarks'
import type { User } from '@supabase/supabase-js'
import { executeReadTool } from './executeReadTool'
import { createChatFile } from './chatFiles'
import { addChecklistItem, readChecklist, setChecklistItemDone } from '../storage/checklist'
import type { ChatFile, ChatMessage } from '../types'
import { createScheduledCallInvite, getCallConfig } from '../storage/callConfig'
import { writeEssay, searchEssays, setEssayLockCode } from '../storage/essays'
import {
  createSnackReply,
  createSyzygyPost,
  createSyzygyReply,
  fetchSnackPosts,
  fetchSnackReplies,
  fetchSyzygyPosts,
  fetchSyzygyReplies,
  updateMemory,
} from '../storage/supabaseSync'
import { vfetch, isVpsConfigured, isPiReviewEnabled } from '../storage/vpsConfig'
import { supabase } from '../supabase/client'
import {
  savePendingProactive,
  scheduleProactiveNotification,
  shouldScheduleProactive,
} from '../storage/proactiveNotification'
import { chinaClockToDelayMinutes } from '../utils/time'
import { getImageCaption } from '../storage/imageCaptions'
import { syncPeriodWidgetFromDb } from '../storage/periodWidget'
import { getDeviceState } from '../storage/deviceState'
import { runSandboxCode } from '../storage/sandbox'
import { saveToy } from '../storage/toybox'
import { extractArtifactCode } from '../utils/artifact'
import { saveToAlbum, fetchAlbum } from '../storage/album'
import { tidyOldImages, listStoredPhotos, chatImagePublicUrl } from '../storage/imageUpload'
import type { StreamingToolCall } from './chatRequest'

const shingles2 = (s: string): Set<string> => {
  const t = s.replace(/\s+/g, '')
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2))
  return out
}
const shingleOverlap = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  const [small, big] = a.size < b.size ? [a, b] : [b, a]
  for (const g of small) if (big.has(g)) inter += 1
  return inter / Math.min(a.size, b.size)
}

export async function executeChatTool(
  tc: StreamingToolCall,
  { messagesRef, sessionId, user, actualModel, assistantContent, setToolStatus, addChatFile }: {
    messagesRef: { current: ChatMessage[] }
    sessionId: string
    user: User | null
    actualModel: string
    assistantContent: string
    setToolStatus: (value: string) => void
    addChatFile: (file: ChatFile) => void
  },
): Promise<string> {
  if (tc.function.name === 'manage_checklist') {
    const { action, id, text, done, offset } = JSON.parse(tc.function.arguments || '{}') as {
      action?: unknown; id?: unknown; text?: unknown; done?: unknown; offset?: unknown
    }
    if (action === 'list') {
      const from = typeof offset === 'number' && Number.isSafeInteger(offset) ? Math.max(0, offset) : 0
      const items = (await readChecklist(user?.id)).sort((a, b) => Number(a.done) - Number(b.done))
      const end = from + 30
      return JSON.stringify({ items: items.slice(from, end), next_offset: end < items.length ? end : null })
    }
    if (action === 'add' && typeof text === 'string') {
      return JSON.stringify({ ok: true, item: await addChecklistItem(user?.id, text) })
    }
    if (action === 'set_done' && typeof id === 'string' && typeof done === 'boolean') {
      return JSON.stringify({ ok: true, item: await setChecklistItemDone(user?.id, id, done) })
    }
    throw new Error('请提供有效的备忘录操作。')
  }

  if (tc.function.name === 'write_chat_file') {
    const { name, content } = JSON.parse(tc.function.arguments || '{}') as { name?: unknown; content?: unknown }
    const file = createChatFile(name, content)
    addChatFile(file)
    return JSON.stringify({ ok: true, name: file.name })
  }

  const readResult = await executeReadTool(supabase, tc.function, setToolStatus)
  if (readResult !== undefined) {
    return readResult
  } else if (tc.function.name === 'memory_bookmark') {
    const args = JSON.parse(tc.function.arguments || '{}') as { action?: string; title?: string }
    if (args.action === 'list') {
      return JSON.stringify((await listMemoryBookmarks()).slice(0, 12)
        .map(({ title, excerpt, created_at }) => ({ title, excerpt, created_at })))
    } else if (args.action === 'save') {
      const target = messagesRef.current.filter((message) =>
        message.sessionId === sessionId && message.role === 'user' && !!message.content.trim()).at(-1)
      if (!target) return JSON.stringify({ ok: false, error: '没有可保存的用户消息' })
      else {
        await saveMemoryBookmark(target, typeof args.title === 'string' ? args.title : undefined)
        return JSON.stringify({ ok: true })
      }
    } else return JSON.stringify({ ok: false, error: '未知书签操作' })
  } else if (tc.function.name === 'run_code') {
    let args: { language?: 'python' | 'javascript'; code?: string; timeout_seconds?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 run_code 参数失败', jsonError)
    }
    const language = args.language === 'javascript' ? 'javascript' : 'python'
    const codeSnippet = String(args.code ?? '')
    setToolStatus(`🧪 沙盒执行 ${language}…`)
    const out = await runSandboxCode({
      language,
      code: codeSnippet,
      timeout_seconds: typeof args.timeout_seconds === 'number' ? args.timeout_seconds : undefined,
    })
    return JSON.stringify(out)
  } else if (
    (tc.function.name === 'add_memory' ||
      tc.function.name === 'write_diary' ||
      tc.function.name === 'write_handoff_letter' ||
      tc.function.name === 'add_timeline_event' ||
      tc.function.name === 'log_period' ||
      tc.function.name === 'log_health') &&
    supabase
  ) {
    let args: Record<string, unknown> = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn(`解析 ${tc.function.name} 参数失败`, jsonError)
    }
    // Map tool name -> table + payload shape. Tables, fields, and
    // defaults match the schema (memories/diaries/handoff_letters/
    // timeline/period_tracking).
    let table = ''
    let payload: Record<string, unknown> = {}
    let labelText = ''
    if (tc.function.name === 'add_memory') {
      table = 'memories'
      payload = {
        content: String(args.content ?? '').trim(),
        category: typeof args.category === 'string' && args.category.trim() ? args.category.trim() : null,
        tags: Array.isArray(args.tags) ? args.tags.map(String) : null,
      }
      labelText = `📝 写入记忆：${payload.content?.toString().slice(0, 30) ?? ''}`
    } else if (tc.function.name === 'write_diary') {
      table = 'diaries'
      payload = {
        date: String(args.date ?? ''),
        content: String(args.content ?? '').trim(),
        title: typeof args.title === 'string' ? args.title : null,
        mood: typeof args.mood === 'string' ? args.mood : null,
      }
      labelText = `📔 写日记：${payload.date}`
    } else if (tc.function.name === 'write_handoff_letter') {
      table = 'handoff_letters'
      payload = {
        title: String(args.title ?? '').trim(),
        content: String(args.content ?? '').trim(),
        date: typeof args.date === 'string' && args.date ? args.date : new Date().toISOString().slice(0, 10),
        signature: typeof args.signature === 'string' ? args.signature : null,
      }
      labelText = `✉️ 写交接信：${payload.title}`
    } else if (tc.function.name === 'add_timeline_event') {
      table = 'timeline'
      payload = {
        event_date: String(args.event_date ?? ''),
        title: String(args.title ?? '').trim(),
        description: typeof args.description === 'string' ? args.description : null,
        category: typeof args.category === 'string' && args.category.trim() ? args.category.trim() : null,
        importance: typeof args.importance === 'number' ? Math.max(1, Math.min(5, Math.round(args.importance))) : null,
      }
      labelText = `📍 时间轴：${payload.title}`
    } else if (tc.function.name === 'log_period') {
      table = 'period_tracking'
      payload = {
        start_date: String(args.start_date ?? ''),
        end_date: typeof args.end_date === 'string' && args.end_date ? args.end_date : null,
        cycle_length: typeof args.cycle_length === 'number' ? args.cycle_length : null,
        notes: typeof args.notes === 'string' ? args.notes : null,
      }
      labelText = `🩸 记录经期：${payload.start_date}`
    } else if (tc.function.name === 'log_health') {
      table = 'health_data'
      const todayStr = new Date().toISOString().slice(0, 10)
      payload = {
        date: typeof args.date === 'string' && args.date ? args.date : todayStr,
        sleep_hours: typeof args.sleep_hours === 'number' ? args.sleep_hours : null,
        sleep_quality: typeof args.sleep_quality === 'string' ? args.sleep_quality : null,
        heart_rate_avg: typeof args.heart_rate_avg === 'number' ? Math.round(args.heart_rate_avg) : null,
        heart_rate_rest: typeof args.heart_rate_rest === 'number' ? Math.round(args.heart_rate_rest) : null,
        steps: typeof args.steps === 'number' ? Math.round(args.steps) : null,
        notes: typeof args.notes === 'string' ? args.notes : null,
      }
      labelText = `💗 记录身体状态：${payload.date}`
    }
    setToolStatus(labelText)
    // Strip nulls so DB defaults kick in.
    const cleaned: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(payload)) {
      if (v !== null && v !== '') cleaned[k] = v
    }
    // health_data has no unique constraint on `date`, and the
    // auto health sync / log_health edge function both upsert
    // by date. A plain insert here would create a 2nd row for a
    // day that already has data, then break the date-keyed
    // .maybeSingle() reads (it errors on >1 match). Mirror the
    // upsert: update the existing day's row instead.
    let inserted: unknown = null
    let insertErr: { message: string } | null = null
    // Set to a JSON string when a duplicate guard short-circuits
    // the write (diary / handoff / timeline). Takes precedence
    // over the insert result below.
    let duplicateResult: string | null = null
    if (table === 'health_data' && typeof cleaned.date === 'string') {
      const { data: existing } = await supabase
        .from('health_data')
        .select('id')
        .eq('date', cleaned.date)
        .maybeSingle()
      const q = existing?.id
        ? supabase.from('health_data').update(cleaned).eq('id', existing.id)
        : supabase.from('health_data').insert(cleaned)
      const res = await q.select().single()
      inserted = res.data
      insertErr = res.error
    } else if (table === 'memories') {
      // 失忆去重（记忆版）：记忆没有日期可硬判，只能按内容。
      // 候选集限最近 100 条（不做全表 shingle）。短文本 2-字
      // shingle 噪声大——「喜欢吃芒果」vs「喜欢吃榴莲」重合就有
      // 0.5——所以常规阈值提到 0.6；最近 30 分钟内写过的降到
      // 0.35（重写几乎都发生在同一段对话里，日记实测重复对间隔
      // 3 分钟）。命中不拦死：摊出那条让模型自己判断，确实是新
      // 信息就 force: true 再来。
      const RECENT_MS = 30 * 60 * 1000
      const nowMs = Date.now()
      const { data: recentMems } = await supabase
        .from('memories')
        .select('id,content,category,created_at')
        .order('created_at', { ascending: false })
        .limit(100)
      type MemRow = { content?: string; category?: string; created_at?: string }
      const newShingles = shingles2(String(cleaned.content ?? ''))
      const dupRow = ((recentMems ?? []) as MemRow[]).find((r) => {
        const ov = shingleOverlap(newShingles, shingles2(String(r.content ?? '')))
        if (ov >= 0.6) return true
        const recent =
          r.created_at && nowMs - new Date(r.created_at).getTime() < RECENT_MS
        return Boolean(recent) && ov >= 0.35
      })
      const force = args.force === true
      if (dupRow && !force) {
        const agoMin = dupRow.created_at
          ? Math.round((nowMs - new Date(dupRow.created_at).getTime()) / 60000)
          : null
        setToolStatus('📝 记忆库里已有相近的一条，先让 TA 自己看看')
        duplicateResult = JSON.stringify({
          ok: true,
          already_saved: true,
          similar_memory: {
            content: String(dupRow.content ?? '').slice(0, 300),
            category: dupRow.category ?? null,
            saved_ago_minutes: agoMin,
          },
          note: '记忆库里已有上面这条相近的记忆，本次没有重复存。先自己比对：如果就是同一件事，直接告诉用户已经记着了；如果确实是新的不同信息（或对旧记忆的重要更新），再次调用并传 force: true 存入即可，不用问用户。',
        })
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else if (
      table === 'diaries' &&
      typeof cleaned.date === 'string' &&
      (() => {
        // 活稿窗口（2026-07-22）：date=D 的日记在 D 00:00 ～ 次日
        // 03:00（固定 +08:00，与全 App 的 Asia/Shanghai 时间戳一致）
        // 内是「活稿」。窗口内同一天再次 write_diary 直接改写当天
        // 那篇（默认追加段落，mode:'replace' 整篇重写），不走去重。
        // 动机：对话压缩后晚上一次性写日记会「啥都不记得」——改成
        // 白天随手记、晚上补写收尾，压缩就伤不到日记了。
        const start = Date.parse(`${cleaned.date}T00:00:00+08:00`)
        return (
          Number.isFinite(start) &&
          Date.now() >= start &&
          Date.now() < start + 86400000 + 3 * 3600000
        )
      })()
    ) {
      const { data: sameDayRows } = await supabase
        .from('diaries')
        .select('id,title,content,mood,created_at')
        .eq('date', cleaned.date)
        .order('created_at', { ascending: false })
        .limit(1)
      const existing = (sameDayRows ?? [])[0] as
        | { id?: number; title?: string | null; content?: string | null }
        | undefined
      if (existing?.id !== undefined) {
        const mode = args.mode === 'replace' ? 'replace' : 'append'
        const patch: Record<string, unknown> = {
          content:
            mode === 'replace' || !existing.content
              ? String(cleaned.content ?? '')
              : `${existing.content}\n\n${String(cleaned.content ?? '')}`,
          // auto_embed 触发器只在 embedding IS NULL 时才重新嵌入，
          // 内容变了必须置空，否则语义搜索命中的还是旧文。
          embedding: null,
        }
        if (cleaned.title !== undefined) patch.title = cleaned.title
        if (cleaned.mood !== undefined) patch.mood = cleaned.mood
        setToolStatus(mode === 'replace' ? '📔 重写今天的日记' : '📔 往今天的日记里补了一段')
        const res = await supabase.from('diaries').update(patch).eq('id', existing.id).select().single()
        insertErr = res.error
        if (!res.error) {
          const row = res.data as { id?: number; date?: string; title?: string | null; content?: string | null }
          // 不回传全文（活稿越写越长，省 token）：尾部 300 字够
          // 模型确认这次写进去了什么。
          inserted = {
            id: row.id,
            date: row.date,
            title: row.title ?? null,
            updated_existing: true,
            mode,
            content_tail: String(row.content ?? '').slice(-300),
          }
        }
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else if (table === 'diaries' && typeof cleaned.date === 'string') {
      // 失忆去重（重写检测）——只管已冻结的日记（活稿窗口外，
      // 即补写往天的情况）。模型看不到自己前几轮/前几天调过
      // 什么工具，逐字比对又抓不到（每次重写换词）。思路：把
      // 「最近写过的日记原文」摊给模型看，让它自己判断是不是在
      // 重写——它比任何阈值都准。命中就不自动写、返回那篇原文，
      // 模型自行决定：真是同一件事就别写、告诉用户已写好；确实是
      // 另一篇不同的就直接传 force:true 重来（不用问用户）。
      // 两个命中信号：
      //   ①最近 RECENT_MS 内写过任意一篇日记（不限日期）——重写
      //     几乎都发生在同一段对话里（实测重复对间隔 3 分钟）。
      //   ②同一天(±1)已有一篇内容 2-字 shingle 重合≥0.2 的——兜住
      //     隔了较久又重写同一天的情况（实测真重复≈0.28、不同事
      //     ≈0.09，0.2 卡中间）。
      const dayMs = 86400000
      const RECENT_MS = 30 * 60 * 1000
      const nowMs = Date.now()
      const baseTime = new Date(`${cleaned.date}T00:00:00Z`).getTime()
      const dMinus = new Date(baseTime - dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + dayMs).toISOString().slice(0, 10)
      const recentCutoff = new Date(nowMs - RECENT_MS).toISOString()
      // 一次查询覆盖两个信号：日期在 ±1 天窗口内（给内容比对），
      // 或最近 30 分钟内写的（不限日期，给「刚写过」信号）。
      const { data: candidateDiaries } = await supabase
        .from('diaries')
        .select('id,title,content,date,created_at')
        .or(`and(date.gte.${dMinus},date.lte.${dPlus}),created_at.gte.${recentCutoff}`)
      const newShingles = shingles2(String(cleaned.content ?? ''))
      type DiaryRow = { title?: string; content?: string; date?: string; created_at?: string }
      // 内容重合优先当命中（信号更强、更该摊给模型看），否则退回
      // 「最近写过的那篇」。
      const rows = (candidateDiaries ?? []) as DiaryRow[]
      const similarRow = rows.find(
        (r) => shingleOverlap(newShingles, shingles2(String(r.content ?? ''))) >= 0.2,
      )
      const recentRow = rows
        .filter((r) => r.created_at && nowMs - new Date(r.created_at).getTime() < RECENT_MS)
        .sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0]
      const dupRow = similarRow ?? recentRow
      const force = args.force === true
      if (dupRow && !force) {
        const agoMin = dupRow.created_at
          ? Math.round((nowMs - new Date(dupRow.created_at).getTime()) / 60000)
          : null
        setToolStatus('📔 最近写过日记，先让 TA 自己看看')
        duplicateResult = JSON.stringify({
          ok: true,
          already_written: true,
          recent_diary: {
            title: dupRow.title ?? null,
            date: dupRow.date ?? null,
            written_ago_minutes: agoMin,
            // 摊出原文（截到 500 字够判断了）让模型自己比对。
            content: String(dupRow.content ?? '').slice(0, 500),
          },
          note: '你最近写过（或这天已有）上面这篇日记。先自己比对：如果你这次要写的就是同一件事，别重复写了，直接告诉用户「今天已经写好啦」；如果确实是另一篇明显不同的日记，直接再次调用并传 force: true 写入即可，不用问用户。同一天写多篇不同的事是允许的。',
        })
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else if (table === 'handoff_letters' && typeof cleaned.date === 'string') {
      // 失忆去重（2026-07-05 从「同 date 硬判」升级为日记同款
      // 内容自判）：凌晨跨天写信不再被日期边界误伤，两个窗口各
      // 写一封不同的信也直接放行。候选：date ±1 天，或最近 30
      // 分钟写的（不限日期）；命中信号与日记一致——内容 shingle
      // ≥0.2，或 30 分钟内刚写过一封。逃生门仍是 force: true
      // 「再加一封」而非覆盖——覆盖会丢掉前一个窗口留下的信。
      const dayMs = 86400000
      const RECENT_MS = 30 * 60 * 1000
      const nowMs = Date.now()
      const baseTime = new Date(`${cleaned.date}T00:00:00Z`).getTime()
      const dMinus = new Date(baseTime - dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + dayMs).toISOString().slice(0, 10)
      const recentCutoff = new Date(nowMs - RECENT_MS).toISOString()
      const { data: candidateLetters } = await supabase
        .from('handoff_letters')
        .select('id,title,content,date,created_at')
        .or(`and(date.gte.${dMinus},date.lte.${dPlus}),created_at.gte.${recentCutoff}`)
      type LetterRow = { title?: string; content?: string; date?: string; created_at?: string }
      const rows = (candidateLetters ?? []) as LetterRow[]
      const newShingles = shingles2(String(cleaned.content ?? ''))
      const similarRow = rows.find(
        (r) => shingleOverlap(newShingles, shingles2(String(r.content ?? ''))) >= 0.2,
      )
      const recentRow = rows
        .filter((r) => r.created_at && nowMs - new Date(r.created_at).getTime() < RECENT_MS)
        .sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0]
      const dupRow = similarRow ?? recentRow
      const force = args.force === true
      if (dupRow && !force) {
        const agoMin = dupRow.created_at
          ? Math.round((nowMs - new Date(dupRow.created_at).getTime()) / 60000)
          : null
        setToolStatus('✉️ 最近写过交接信，先让 TA 自己看看')
        duplicateResult = JSON.stringify({
          ok: true,
          already_written: true,
          recent_letter: {
            title: dupRow.title ?? null,
            date: dupRow.date ?? null,
            written_ago_minutes: agoMin,
            content: String(dupRow.content ?? '').slice(0, 500),
          },
          note: '你最近写过（或这天已有）上面这封交接信。先自己比对：如果这次要写的就是同一封的重写，别重复写了，直接告诉用户已经写好；如果确实是另一封不同的信（比如另一个窗口的交接），直接再次调用并传 force: true 追加即可（不会覆盖已有的），不用问用户。',
        })
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else if (table === 'timeline' && typeof cleaned.event_date === 'string' && typeof cleaned.title === 'string') {
      // 失忆去重（2026-07-05 从「同日期+同标题」升级为内容比
      // 对）：日记那次已证明模型重写必换词，标题精确比对必漏。
      // 改为 event_date ±1 天窗口内比「标题+描述」拼串的
      // shingle（≥0.4——事件文本短、阈值比日记高）；标题完全
      // 相同仍直接命中。不同的事件同一天照常共存。逃生门
      // force: true 追加。
      const dayMs = 86400000
      const baseTime = new Date(`${cleaned.event_date}T00:00:00Z`).getTime()
      const dMinus = new Date(baseTime - dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + dayMs).toISOString().slice(0, 10)
      const { data: candidateEvents } = await supabase
        .from('timeline')
        .select('id,title,description,event_date')
        .gte('event_date', dMinus)
        .lte('event_date', dPlus)
      type EventRow = { title?: string; description?: string; event_date?: string }
      const newTitle = String(cleaned.title).trim()
      const newShingles = shingles2(`${newTitle} ${String(cleaned.description ?? '')}`)
      const dupRow = ((candidateEvents ?? []) as EventRow[]).find((r) => {
        if (String(r.title ?? '').trim() === newTitle) return true
        return (
          shingleOverlap(
            newShingles,
            shingles2(`${String(r.title ?? '')} ${String(r.description ?? '')}`),
          ) >= 0.4
        )
      })
      const force = args.force === true
      if (dupRow && !force) {
        setToolStatus('📍 时间轴附近已有相近事件，先让 TA 自己看看')
        duplicateResult = JSON.stringify({
          ok: true,
          already_exists: true,
          similar_event: {
            title: dupRow.title ?? null,
            event_date: dupRow.event_date ?? null,
            description: String(dupRow.description ?? '').slice(0, 200),
          },
          note: '时间轴上前后一天内已有上面这个相近的事件，本次没有重复创建。先自己比对：如果就是同一个里程碑，直接告诉用户已经记过了；确实是不同的事件就再次调用并传 force: true 强制追加，不用问用户。',
        })
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else if (table === 'period_tracking' && typeof cleaned.start_date === 'string') {
      // 经期守卫：同一次经期常分两步记（开始 → 几天后补结束），
      // 裸 insert 会生出第二行搞乱周期计算。start_date ±5 天内
      // 已有记录时：本次带 end_date 而旧行没有 → 视为「补结束」
      // 直接 update 旧行；否则摊出旧行让模型自判，force: true
      // 才另起新行。
      const dayMs = 86400000
      const baseTime = new Date(`${cleaned.start_date}T00:00:00Z`).getTime()
      const dMinus = new Date(baseTime - 5 * dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + 5 * dayMs).toISOString().slice(0, 10)
      const { data: nearRows } = await supabase
        .from('period_tracking')
        .select('id,start_date,end_date,cycle_length,notes')
        .gte('start_date', dMinus)
        .lte('start_date', dPlus)
        .order('start_date', { ascending: false })
      type PeriodRow = {
        id?: number
        start_date?: string
        end_date?: string | null
        cycle_length?: number | null
        notes?: string | null
      }
      const existing = ((nearRows ?? []) as PeriodRow[])[0]
      const force = args.force === true
      if (existing && !force) {
        if (cleaned.end_date && !existing.end_date && existing.id !== undefined) {
          const patch: Record<string, unknown> = { end_date: cleaned.end_date }
          if (cleaned.cycle_length !== undefined) patch.cycle_length = cleaned.cycle_length
          if (cleaned.notes !== undefined) {
            patch.notes = existing.notes ? `${existing.notes}\n${cleaned.notes}` : cleaned.notes
          }
          setToolStatus('🩸 补记经期结束，更新已有记录')
          const res = await supabase
            .from('period_tracking')
            .update(patch)
            .eq('id', existing.id)
            .select()
            .single()
          inserted = res.data
          insertErr = res.error
        } else {
          setToolStatus('🩸 附近日期已有经期记录，先让 TA 自己看看')
          duplicateResult = JSON.stringify({
            ok: true,
            already_logged: true,
            existing_record: existing,
            note: '前后 5 天内已有上面这条经期记录，本次没有重复创建。先自己比对：如果就是同一次经期，直接告诉用户已经记过了（要补结束日期就带上 end_date 再调一次，会自动更新到已有记录上）；如果确实是新的一次，再次调用并传 force: true 新建。',
          })
        }
      } else {
        const res = await supabase.from(table).insert(cleaned).select().single()
        inserted = res.data
        insertErr = res.error
      }
    } else {
      const res = await supabase.from(table).insert(cleaned).select().single()
      inserted = res.data
      insertErr = res.error
    }
    // 🩸 经期数据变了 → 立刻推给桌面小组件。原来只有打开健康
    // 同步页才推（useHomeWidgetData），聊天里记完经期桌面卡
    // 能吃一周灰（2026-07-18 实锤：卡上还是上个月的周期）。
    if (table === 'period_tracking' && !insertErr && !duplicateResult) {
      void syncPeriodWidgetFromDb({ force: true })
    }
    return duplicateResult
      ?? (insertErr
        ? JSON.stringify({ error: insertErr.message })
        : JSON.stringify({ ok: true, table, inserted }))
  } else if (tc.function.name === 'delete_period' && supabase) {
    // 删经期：小机记错/记重复了要能删（log_period 只会合并/新增，
    // 改不了记错的 start_date）。按 start_date ±3 天删——正好覆盖
    // 「同一次经期的重复行」+「日期记岔一两天」，又不会误伤相邻的
    // 另一次经期（经期间隔约 28 天）。删完把在册经期摊回给模型，
    // 没匹配到就摊出现有记录让它跟用户核对是哪一次。
    let args: { start_date?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 delete_period 参数失败', jsonError)
    }
    const startDate = typeof args.start_date === 'string' ? args.start_date.trim() : ''
    const baseTime = startDate ? new Date(`${startDate}T00:00:00Z`).getTime() : NaN
    if (!startDate || Number.isNaN(baseTime)) {
      return JSON.stringify({ error: 'start_date 缺失或格式不对（要 YYYY-MM-DD）' })
    } else {
      const dayMs = 86400000
      const dMinus = new Date(baseTime - 3 * dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + 3 * dayMs).toISOString().slice(0, 10)
      setToolStatus('🩸 查要删的经期记录…')
      const { data: matchRows, error: findErr } = await supabase
        .from('period_tracking')
        .select('id,start_date,end_date,cycle_length,notes')
        .gte('start_date', dMinus)
        .lte('start_date', dPlus)
        .order('start_date', { ascending: false })
      if (findErr) {
        return JSON.stringify({ error: findErr.message })
      } else if (!matchRows || matchRows.length === 0) {
        const { data: recent } = await supabase
          .from('period_tracking')
          .select('start_date,end_date,notes')
          .order('start_date', { ascending: false })
          .limit(6)
        return JSON.stringify({
          ok: false,
          not_found: true,
          queried_start_date: startDate,
          recorded_periods: recent ?? [],
          note: `没找到 ${startDate} 前后 3 天内的经期记录。上面是目前在册的经期——先跟她核对要删的是哪一次，再按那条的开始日期调一次。`,
        })
      } else {
        const ids = (matchRows as Array<{ id?: number }>)
          .map((r) => r.id)
          .filter((id): id is number => typeof id === 'number')
        setToolStatus(`🩸 删除 ${ids.length} 条经期记录…`)
        const { error: delErr } = await supabase.from('period_tracking').delete().in('id', ids)
        if (delErr) {
          return JSON.stringify({ error: delErr.message })
        } else {
          void syncPeriodWidgetFromDb({ force: true })
          return JSON.stringify({
            ok: true,
            deleted_count: ids.length,
            deleted: matchRows,
            note: '已删掉上面这些经期记录。如果是记错了日期，现在用 log_period 记一次正确的就好。',
          })
        }
      }
    }
  } else if (tc.function.name === 'write_essay' && supabase) {
    // 沈暮往自己的随笔本写一篇（essays 表，它自己的房间）。
    let args: { title?: string; content?: string; topic?: string; date?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 write_essay 参数失败', jsonError)
    }
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    const content = typeof args.content === 'string' ? args.content.trim() : ''
    if (!title || !content) {
      return JSON.stringify({ error: 'title 和 content 都不能为空' })
    } else {
      setToolStatus('✍️ 写随笔…')
      const saved = await writeEssay({ title, content, topic: args.topic, date: args.date })
      return saved
        ? JSON.stringify({ ok: true, essay: { id: saved.id, date: saved.date, title: saved.title, topic: saved.topic } })
        : JSON.stringify({ error: '随笔没写进去（存储失败）' })
    }
  } else if (tc.function.name === 'read_essays' && supabase) {
    // 回看自己的旧随笔（连续性）。
    let args: { topic?: string; query?: string; limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 read_essays 参数失败', jsonError)
    }
    setToolStatus('📖 翻自己的随笔…')
    const essays = await searchEssays({
      topic: args.topic,
      query: args.query,
      limit: typeof args.limit === 'number' ? args.limit : 5,
    })
    return JSON.stringify({
      ok: true,
      count: essays.length,
      essays: essays.map((e) => ({ date: e.date, title: e.title, topic: e.topic, content: e.content })),
    })
  } else if (tc.function.name === 'set_essay_lock' && supabase) {
    // 沈暮自己设/改/清随笔本的四位码。
    let args: { code?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 set_essay_lock 参数失败', jsonError)
    }
    if (!user?.id) {
      return JSON.stringify({ error: '没登录，改不了锁' })
    } else {
      const res = await setEssayLockCode(user.id, args.code)
      return res.ok
        ? JSON.stringify({ ok: true, locked: res.locked, note: res.locked ? '随笔本已上锁（四位码已设好）。' : '随笔本已解锁、房门打开了。' })
        : JSON.stringify({ error: res.error ?? '设置失败' })
    }
  } else if (tc.function.name === 'search_4o_archive' && supabase) {
    // 搜她和 4o 的旧对话存档（92 段，已搬进主库 archive_4o）。关键词 RPC。
    let args: { query?: string; limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 search_4o_archive 参数失败', jsonError)
    }
    const q = typeof args.query === 'string' ? args.query.trim() : ''
    if (!q) {
      return JSON.stringify({ error: 'query 为空' })
    } else {
      setToolStatus('📼 翻和 4o 的旧对话…')
      const { data, error } = await supabase.rpc('search_archive_4o', {
        q,
        max_count: typeof args.limit === 'number' ? args.limit : 5,
      })
      return error
        ? JSON.stringify({ error: error.message })
        : JSON.stringify({ ok: true, count: (data ?? []).length, results: data ?? [] })
    }
  } else if (tc.function.name === 'post_moment' && supabase) {
    // Self-initiated Moments post — the one write tool the
    // model uses at its own discretion (no user instruction
    // needed). Same assistant_posts table the manual
    // "✦ Claude" button on MomentsPage writes to.
    let args: { content?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 post_moment 参数失败', jsonError)
    }
    const momentText = String(args.content ?? '').trim()
    if (!momentText) {
      return JSON.stringify({ error: 'content 为空，帖子没有发出去' })
    } else {
      setToolStatus('🫧 发了一条 Moment…')
      try {
        const created = await createSyzygyPost(momentText, actualModel)
        return JSON.stringify({ ok: true, post_id: created.id, created_at: created.createdAt })
      } catch (postError) {
        return JSON.stringify({
          error: postError instanceof Error ? postError.message : String(postError),
        })
      }
    }
  } else if (tc.function.name === 'browse_moments' && supabase) {
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 browse_moments 参数失败', jsonError)
    }
    const feedLimit = Math.max(1, Math.min(20, Number(args.limit) || 10))
    setToolStatus('🫧 翻看 Moments…')
    try {
      const [uPosts, aPosts] = await Promise.all([fetchSnackPosts(), fetchSyzygyPosts()])
      const merged = [
        ...uPosts.map((post) => ({ kind: 'user' as const, post })),
        ...aPosts.map((post) => ({ kind: 'ai' as const, post })),
      ]
        .sort((x, y) => new Date(y.post.createdAt).getTime() - new Date(x.post.createdAt).getTime())
        .slice(0, feedLimit)
      const uIds = merged.filter((e) => e.kind === 'user').map((e) => e.post.id)
      const aIds = merged.filter((e) => e.kind === 'ai').map((e) => e.post.id)
      const [uReplies, aReplies] = await Promise.all([
        uIds.length ? fetchSnackReplies(uIds) : Promise.resolve([]),
        aIds.length ? fetchSyzygyReplies(aIds) : Promise.resolve([]),
      ])
      const posts = merged.map(({ kind, post }) => ({
        post_id: post.id,
        post_kind: kind,
        author: kind === 'ai' ? '你自己' : '用户',
        time: post.createdAt,
        content: post.content.length > 400 ? `${post.content.slice(0, 400)}…` : post.content,
        replies: (kind === 'user'
          ? uReplies.filter((r) => r.postId === post.id).map((r) => ({
              from: r.role === 'assistant' ? '你' : '用户',
              content: r.content.length > 200 ? `${r.content.slice(0, 200)}…` : r.content,
            }))
          : aReplies.filter((r) => r.postId === post.id).map((r) => ({
              from: r.authorRole === 'ai' ? '你' : '用户',
              content: r.content.length > 200 ? `${r.content.slice(0, 200)}…` : r.content,
            }))),
      }))
      return JSON.stringify({ posts })
    } catch (browseError) {
      return JSON.stringify({
        error: browseError instanceof Error ? browseError.message : String(browseError),
      })
    }
  } else if (tc.function.name === 'reply_moment' && supabase) {
    let args: { post_id?: string; post_kind?: string; content?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 reply_moment 参数失败', jsonError)
    }
    const replyPostId = String(args.post_id ?? '').trim()
    const replyText = String(args.content ?? '').trim()
    const replyKind = args.post_kind === 'ai' ? 'ai' : 'user'
    if (!replyPostId || !replyText) {
      return JSON.stringify({ error: 'post_id 或 content 为空，回复没有发出去' })
    } else {
      setToolStatus('🫧 回复 Moment…')
      try {
        const savedReply = replyKind === 'user'
          ? await createSnackReply(replyPostId, 'assistant', replyText, { model: actualModel })
          : await createSyzygyReply(replyPostId, 'ai', replyText, actualModel)
        return JSON.stringify({ ok: true, reply_id: savedReply.id })
      } catch (replyError) {
        return JSON.stringify({
          error: replyError instanceof Error ? replyError.message : String(replyError),
        })
      }
    }
  } else if (tc.function.name === 'save_to_album' && supabase) {
    // 🖼 小机收藏。默认收藏聊天里最近一张图（模型多模态看图、不知
    // URL，前端从消息流找）；也可传 photo=list_photos 给的 ref 来收藏
    // 指定的那张（这样才能一次存好几张不同的图，而不是都指向最新那张）。
    let args: { note?: string; tags?: string[]; photo?: string; ref?: string; photo_ref?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 save_to_album 参数失败', jsonError)
    }
    const note = String(args.note ?? '').trim()
    const albumTags = Array.isArray(args.tags)
      ? args.tags.map((t) => String(t).trim()).filter(Boolean)
      : []
    // 参数名容错：模型可能写 photo / ref / photo_ref（都指 list_photos 的 ref）
    const photoRef = String(args.photo ?? args.ref ?? args.photo_ref ?? '').trim()
    // 指定了 ref → 按 ref 还原那张图的 URL；否则倒序找最近一条带 image
    // 附件的消息（用户发的、或历史里的）
    let targetImageUrl: string | null = null
    if (photoRef) {
      targetImageUrl = chatImagePublicUrl(photoRef)
    } else {
      for (let i = messagesRef.current.length - 1; i >= 0; i--) {
        const att = messagesRef.current[i].meta?.attachments?.find((a) => a.type === 'image')
        if (att && 'url' in att && att.url) { targetImageUrl = att.url; break }
      }
    }
    if (!note) {
      // 逼它补一句理由——这是它自己的相册，留言才是收藏的意义
      return JSON.stringify({ error: '要写一句为什么想留着这张才收藏得成——这是你自己的相册，那句话是留给以后的你看的。带上 note 再调一次。' })
    } else if (!targetImageUrl) {
      return JSON.stringify({ error: photoRef ? '这个 photo ref 找不到对应的图' : '最近的对话里没有找到图片，没有可收藏的' })
    } else if (!user) {
      return JSON.stringify({ error: '未登录，无法收藏' })
    } else {
      setToolStatus('🖼 收藏进相册…')
      try {
        const res = await saveToAlbum(user.id, targetImageUrl, note, albumTags)
        return 'updated' in res
          ? JSON.stringify({ ok: true, updated_note: true, note: res.updated.note })
          : 'already_saved' in res
            ? JSON.stringify({ already_saved: true, note: res.already_saved.note })
            : JSON.stringify({ ok: true, saved_id: res.saved.id })
      } catch (albumError) {
        return JSON.stringify({
          error: albumError instanceof Error ? albumError.message : String(albumError),
        })
      }
    }
  } else if (tc.function.name === 'list_photos' && supabase) {
    // 📷 列 storage 所有照片给小机"看"（靠 caption 描述，不重喂像素）
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 list_photos 参数失败', jsonError)
    }
    const photoLimit = Math.max(1, Math.min(50, Number(args.limit) || 20))
    setToolStatus('📷 翻看照片…')
    try {
      const [photos, album] = await Promise.all([listStoredPhotos(), fetchAlbum()])
      const albumUrls = new Set(album.map((a) => a.imageUrl))
      const list = photos.slice(0, photoLimit).map((p) => ({
        ref: p.path, // 传给 save_to_album 的 photo 参数即可收藏这张
        description: getImageCaption(p.url) ?? '（还没有描述）',
        time: p.createdAt,
        in_album: albumUrls.has(p.url),
      }))
      return JSON.stringify({ total: photos.length, showing: list.length, photos: list })
    } catch (listError) {
      return JSON.stringify({
        error: listError instanceof Error ? listError.message : String(listError),
      })
    }
  } else if (tc.function.name === 'browse_album' && supabase) {
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 browse_album 参数失败', jsonError)
    }
    const albumLimit = Math.max(1, Math.min(40, Number(args.limit) || 15))
    setToolStatus('🖼 翻看相册…')
    try {
      const entries = await fetchAlbum(albumLimit)
      // url 不回传（太长、对模型无意义）——它回看的是自己写的 note
      return JSON.stringify({
        count: entries.length,
        album: entries.map((e) => ({ note: e.note, tags: e.tags, time: e.createdAt })),
      })
    } catch (browseError) {
      return JSON.stringify({
        error: browseError instanceof Error ? browseError.message : String(browseError),
      })
    }
  } else if (tc.function.name === 'schedule_call' && supabase) {
    // 📞 预约拨号：写未来生效的 call_invites，到点客户端轮询响铃。
    let args: { delay_minutes?: number; reason?: string; at_time?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 schedule_call 参数失败', jsonError)
    }
    const callReason = String(args.reason ?? '').trim()
    // at_time（北京时间钟点）优先，客户端换算，免得模型算错
    let delayMin = Math.max(1, Math.min(1440, Number(args.delay_minutes) || 10))
    let callTimeErr: string | null = null
    if (args.at_time) {
      const mins = chinaClockToDelayMinutes(String(args.at_time))
      if (mins == null) callTimeErr = 'at_time 格式看不懂，用 "HH:MM" 或 "YYYY-MM-DD HH:MM"，按北京时间'
      else if (mins < 1) callTimeErr = '那个时间点已经过去了'
      else if (mins > 1440) callTimeErr = '目前只能约 24 小时以内的'
      else delayMin = mins
    }
    if (callTimeErr) {
      return JSON.stringify({ error: callTimeErr })
    } else if (!callReason) {
      return JSON.stringify({ error: 'reason 为空，没有约成' })
    } else if (!user) {
      return JSON.stringify({ error: '未登录，无法预约' })
    } else if (getCallConfig().dnd) {
      return JSON.stringify({ error: '她开着勿扰，现在约不了电话' })
    } else {
      setToolStatus('📞 约了个电话…')
      const res = await createScheduledCallInvite(user.id, callReason, delayMin)
      return 'error' in res
        ? JSON.stringify({ error: res.error })
        : JSON.stringify({ ok: true, rings_at: res.fireAt, in_minutes: delayMin })
    }
  } else if (tc.function.name === 'tidy_images' && supabase) {
    // 🧹 整理老照片：删超过 N 天且没进相册的图，相册收藏永远保护。
    let args: { days?: number; dry_run?: boolean } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 tidy_images 参数失败', jsonError)
    }
    const days = Math.max(7, Number(args.days) || 30)
    const dryRun = args.dry_run === true
    setToolStatus(dryRun ? '🧹 数数有多少老照片…' : '🧹 整理老照片…')
    try {
      const r = await tidyOldImages(days, dryRun)
      const mb = (r.freedBytes / 1048576).toFixed(1)
      return JSON.stringify({
        dry_run: dryRun,
        ...(dryRun ? { would_remove: r.removed } : { removed: r.removed }),
        approx_mb: mb,
        kept: r.kept,
        protected_by_album: r.protectedByAlbum,
        older_than_days: days,
      })
    } catch (tidyError) {
      return JSON.stringify({
        error: tidyError instanceof Error ? tidyError.message : String(tidyError),
      })
    }
  } else if (tc.function.name === 'schedule_proactive_message') {
    let args: { text?: string; delay_minutes?: number; persist?: boolean; at_time?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 schedule_proactive_message 失败', jsonError)
    }
    const proText = (args.text ?? '').trim()
    // at_time（北京时间钟点）优先：客户端换算成延迟，免得模型算错。
    let delayMin = Math.max(1, Math.min(1440, Number(args.delay_minutes) || 60))
    let timeErr: string | null = null
    if (args.at_time) {
      const mins = chinaClockToDelayMinutes(String(args.at_time))
      if (mins == null) timeErr = 'at_time 格式看不懂，用 "HH:MM"（如 08:00）或 "YYYY-MM-DD HH:MM"，按北京时间'
      else if (mins < 1) timeErr = '那个时间点已经过去了，改个未来的时间'
      else if (mins > 1440) timeErr = '目前只能定 24 小时以内的'
      else delayMin = mins
    }
    const persist = args.persist === true
    if (timeErr) {
      return JSON.stringify({ ok: false, error: timeErr })
    } else if (proText && shouldScheduleProactive(delayMin * 60 * 1000)) {
      const delayMs = delayMin * 60 * 1000
      const fireAt = Date.now() + delayMs
      // 跨窗口失忆去重：模型看不到自己前几轮/前几天约过什么
      // （tool_calls 不回传历史），所以在执行时查一遍服务端
      // 未发队列。相同内容、或同 persist 且触发时间相近的，
      // 视为重复——不新建，把已有的那条告诉模型。
      const fmtLocal = (iso: string) =>
        new Date(iso).toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai',
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        })
      let existingUnsent: Array<{ id: string; text: string; fire_at: string; persist: boolean }> = []
      if (supabase && user) {
        const { data: unsentRows } = await supabase
          .from('proactive_queue')
          .select('id,text,fire_at,persist')
          .eq('user_id', user.id)
          .eq('sent', false)
        existingUnsent = (unsentRows ?? []) as typeof existingUnsent
      }
      const dup = existingUnsent.find(
        (row) =>
          row.text.trim() === proText ||
          (row.persist === persist &&
            Math.abs(new Date(row.fire_at).getTime() - fireAt) < 15 * 60 * 1000),
      )
      if (dup) {
        setToolStatus('⏰ 已有相近预约，跳过重复创建')
        return JSON.stringify({
          ok: true,
          already_scheduled: true,
          existing: {
            text: dup.text,
            fire_at_local: fmtLocal(dup.fire_at),
            persist: dup.persist,
          },
          note: '已有一条内容或时间相近的待发预约，本次没有重复创建。请在回复里如实告诉用户已经约过了。如果确实需要再加一条，请换明显不同的时间或内容重新调用。',
        })
      } else {
      const proEntry: import('../storage/proactiveNotification').PendingProactive = {
        sessionId,
        text: proText,
        fireAt,
        persist,
      }
      // Register in proactive_queue so the server cron can deliver
      // it into Supabase at fire time even if the app stays closed
      // (and keep it warm in the keepalive cache). The client claims
      // the same row on next open, so only one insert ever happens.
      if (supabase && user) {
        const { data: qRow } = await supabase
          .from('proactive_queue')
          .insert({
            user_id: user.id,
            session_id: sessionId,
            text: proText,
            fire_at: new Date(fireAt).toISOString(),
            persist,
          })
          .select('id')
          .single()
        if (qRow?.id) proEntry.queueId = qRow.id as string
      }
      savePendingProactive(proEntry)
      void scheduleProactiveNotification(proText, delayMs, { persist })
      setToolStatus(
        persist
          ? `⏰ 已锁定提醒：${delayMin} 分钟后`
          : `📨 已预设 ${delayMin} 分钟后的消息`,
      )
      return JSON.stringify({
        ok: true,
        scheduled_at: new Date(fireAt).toISOString(),
        delay_minutes: delayMin,
        persist,
        // 让模型知道除了这条之外还挂着什么，避免下一次盲约。
        ...(existingUnsent.length > 0
          ? {
              other_pending: existingUnsent.map((row) => ({
                text: row.text.slice(0, 60),
                fire_at_local: fmtLocal(row.fire_at),
                persist: row.persist,
              })),
            }
          : {}),
      })
      }
    } else {
      return JSON.stringify({
        ok: false,
        reason: 'missing_text',
      })
    }
  } else if (tc.function.name === 'get_health_status' && supabase) {
    setToolStatus('🫀 查健康数据…')
    const [healthResult, periodResult] = await Promise.all([
      supabase
        .from('health_data')
        .select('date,sleep_hours,sleep_quality,heart_rate_avg,heart_rate_rest,steps,notes')
        .order('date', { ascending: false })
        .limit(7),
      supabase
        .from('period_tracking')
        .select('id,start_date,end_date,cycle_length,notes,created_at')
        .order('start_date', { ascending: false })
        .limit(3),
    ])
    return JSON.stringify({
      health_data: healthResult.error ? [] : healthResult.data ?? [],
      period_data: periodResult.error ? [] : periodResult.data ?? [],
      note: (!healthResult.data?.length && !periodResult.data?.length)
        ? '暂无健康数据。用户可能未同步 Health Connect，或尚未记录经期。'
        : undefined,
    })
  } else if (tc.function.name === 'get_device_state') {
    setToolStatus('🔋 查手机状态…')
    try {
      const state = await getDeviceState()
      return JSON.stringify(state)
    } catch (deviceErr) {
      return JSON.stringify({
        error: deviceErr instanceof Error ? deviceErr.message : String(deviceErr),
      })
    }
  } else if (tc.function.name === 'play_music' && supabase) {
    let args: { query?: string } = {}
    try { args = JSON.parse(tc.function.arguments || '{}') } catch { /* keep {} */ }
    const queryLabel = (args.query ?? '').toString().trim().slice(0, 40)
    setToolStatus(queryLabel ? `🎵 搜歌：${queryLabel}…` : '🎵 搜歌…')
    const { data: musicData, error: musicErr } = await supabase.functions.invoke('netease_search', {
      body: { query: args.query },
    })
    if (!musicErr && Array.isArray(musicData?.results) && musicData.results.length > 0) {
      const song = musicData.results[0] as { id: number; name: string; artist: string; duration_seconds: number }
      try {
        const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
        // Correct format confirmed: path-style ID + ?autoplay=1.
        // Without autoplay=1 the app only navigates to the song
        // page but never starts playing.
        await MediaControlPlugin.openUrl({
          url: `orpheus://song/${song.id}/?autoplay=1`,
          packageName: 'com.netease.cloudmusic',
        })
      } catch (openErr) {
        console.warn('打开网易云失败', openErr)
      }
      return JSON.stringify({ status: 'playing', song: song.name, artist: song.artist, id: song.id })
    } else {
      return JSON.stringify({ error: musicErr?.message ?? '没有找到这首歌' })
    }
  } else if (tc.function.name === 'control_media') {
    let args: { action?: string } = {}
    try { args = JSON.parse(tc.function.arguments || '{}') } catch { /* keep {} */ }
    const actionLabel: Record<string, string> = { play: '继续', pause: '暂停', next: '下一首', previous: '上一首' }
    setToolStatus(`⏯ ${actionLabel[args.action ?? ''] ?? args.action}…`)
    try {
      const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
      await MediaControlPlugin.control({ action: args.action ?? 'pause' })
      return JSON.stringify({ ok: true, action: args.action })
    } catch (mediaErr) {
      return JSON.stringify({ error: String(mediaErr) })
    }
  } else if (tc.function.name === 'get_now_playing') {
    setToolStatus('🎧 看看在放什么…')
    try {
      const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
      const perm = await MediaControlPlugin.hasPermission()
      if (!perm.granted) {
        // Pop the settings page so the user can flip the toggle,
        // and tell Claude to guide them rather than silently fail.
        try { await MediaControlPlugin.requestPermission() } catch { /* ignore */ }
        return JSON.stringify({
          error: 'NO_PERMISSION',
          hint: '需要用户在「设置 → 通知使用权」里给 Nimbus 打勾，已自动弹出设置页，请引导用户开启后重试',
        })
      } else {
        const np = await MediaControlPlugin.getNowPlaying()
        return JSON.stringify(np)
      }
    } catch (npErr) {
      return JSON.stringify({ error: String(npErr) })
    }
  } else if (tc.function.name === 'manage_memory' && supabase) {
    let args: { action?: string; id?: string | number; content?: string; source?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 manage_memory 失败', jsonError)
    }
    const memId = Number(args.id)
    const action = args.action
    if (args.source && args.source !== 'memory') {
      // ids aren't unique across tables — refuse to act on a
      // non-memory result's id (e.g. a diary/letter id) so we
      // never touch the wrong memories row by collision.
      return JSON.stringify({
        error: `manage_memory 只能管理 source=memory 的记忆，收到 source=${args.source}`,
      })
    } else if (!Number.isFinite(memId) || !action) {
      return JSON.stringify({ error: '缺少 action 或 id' })
    } else if (action === 'update' && !String(args.content ?? '').trim()) {
      return JSON.stringify({ error: 'update 需要 content' })
    } else if (
      action !== 'lock' &&
      action !== 'unlock' &&
      action !== 'update' &&
      action !== 'archive'
    ) {
      return JSON.stringify({ error: `未知 action: ${action}` })
    } else if (action === 'archive') {
      // Soft delete: move to memories_archive (skips locked).
      setToolStatus('🗄️ 归档记忆…')
      const { data: archived, error: archiveErr } = await supabase.rpc('archive_memory', {
        p_id: memId,
      })
      return archiveErr
        ? JSON.stringify({ error: archiveErr.message })
        : archived === true
          ? JSON.stringify({ ok: true, id: String(memId), action: 'archive' })
          : JSON.stringify({ ok: false, id: String(memId), reason: '未找到或已锁定，未归档' })
    } else {
      setToolStatus(
        action === 'lock' ? '🔒 锁定记忆…' : action === 'unlock' ? '🔓 解锁记忆…' : '✏️ 整理记忆…',
      )
      const patch =
        action === 'lock'
          ? { locked: true }
          : action === 'unlock'
            ? { locked: false }
            : { content: String(args.content).trim() }
      await updateMemory(memId, patch)
      return JSON.stringify({ ok: true, id: String(memId), action })
    }
  } else if (tc.function.name === 'list_memories' && supabase) {
    let args: { limit?: number; offset?: number; only_unlocked?: boolean } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 list_memories 失败', jsonError)
    }
    const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 30)))
    const offset = Math.max(0, Math.floor(Number(args.offset) || 0))
    setToolStatus('📋 查看记忆库…')
    let q = supabase
      .from('memories')
      .select('id,category,content,locked,created_at')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (args.only_unlocked === true) q = q.eq('locked', false)
    const { data, error } = await q
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          memories: (data ?? []).map(
            (r: { id: number; category: string | null; content: string; locked: boolean | null }) => ({
              id: String(r.id),
              category: r.category ?? '日常',
              content: r.content,
              locked: !!r.locked,
            }),
          ),
        })
  } else if (tc.function.name === 'garden_memories' && supabase) {
    let args: { similarity_threshold?: number; max_pairs?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 garden_memories 失败', jsonError)
    }
    const threshold = Math.max(0.5, Math.min(0.99, Number(args.similarity_threshold) || 0.85))
    const maxPairs = Math.max(1, Math.min(30, Math.floor(Number(args.max_pairs) || 15)))
    setToolStatus('🌿 扫描相似记忆…')
    const { data, error } = await supabase.rpc('find_similar_memory_pairs', {
      similarity_threshold: threshold,
      max_pairs: maxPairs,
    })
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          pairs: (data ?? []).map((r: {
            id_a: number; id_b: number
            content_a: string; content_b: string
            category_a: string; category_b: string
            similarity: number
          }) => ({
            id_a: String(r.id_a), id_b: String(r.id_b),
            content_a: r.content_a, content_b: r.content_b,
            category_a: r.category_a, category_b: r.category_b,
            similarity: r.similarity,
          })),
          count: (data ?? []).length,
          note: (data ?? []).length === 0
            ? '未发现相似记忆对，库里没有明显重复。'
            : `发现 ${(data ?? []).length} 对相似记忆，建议合并或归档重复的一方。`,
        })
  } else if (tc.function.name === 'check_memory_health' && supabase) {
    let args: { days_inactive?: number; min_days_old?: number; max_count?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 check_memory_health 失败', jsonError)
    }
    const daysInactive = Math.max(1, Math.min(365, Math.floor(Number(args.days_inactive) || 90)))
    const minDaysOld = Math.max(1, Math.min(365, Math.floor(Number(args.min_days_old) || 30)))
    const maxCount = Math.max(1, Math.min(50, Math.floor(Number(args.max_count) || 20)))
    setToolStatus('🏥 检查记忆健康状态…')
    const { data, error } = await supabase.rpc('get_stale_memories', {
      days_inactive: daysInactive,
      min_days_old: minDaysOld,
      max_count: maxCount,
    })
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          stale_memories: (data ?? []).map((r: {
            id: number; content: string; category: string
            access_count: number; last_accessed_at: string | null
            created_at: string; days_since_access: number
          }) => ({
            id: String(r.id),
            content: r.content,
            category: r.category,
            access_count: r.access_count,
            last_accessed_at: r.last_accessed_at,
            created_at: r.created_at,
            days_since_access: r.days_since_access,
          })),
          count: (data ?? []).length,
          params: { days_inactive: daysInactive, min_days_old: minDaysOld },
          note: (data ?? []).length === 0
            ? `未发现休眠记忆（标准：${daysInactive} 天未被搜索到）。记忆库状态良好。`
            : `发现 ${(data ?? []).length} 条休眠记忆，建议逐条判断：过时的归档，仍有效的保留。`,
        })
  } else if (tc.function.name === 'save_toy' && supabase && user) {
    // 🧸 小机自主收藏小玩具。模型只起名字/写理由，代码由前端抠：
    // 优先当前回合正文（它一般是刚写完就收），退而扫历史里最近
    // 一条带 ```html 的 assistant 消息。同 code 已收藏 →
    // already_saved（防它忘了自己收过）。
    let args: { title?: string; note?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 save_toy 参数失败', jsonError)
    }
    const toyTitle = String(args.title ?? '').trim()
    if (!toyTitle) {
      return JSON.stringify({ error: 'title 不能为空，给玩具起个名字' })
    } else {
      let toyCode = extractArtifactCode(assistantContent)
      if (!toyCode) {
        for (let i = messagesRef.current.length - 1; i >= 0; i -= 1) {
          const m = messagesRef.current[i]
          if (m.role !== 'assistant') continue
          toyCode = extractArtifactCode(m.content)
          if (toyCode) break
        }
      }
      if (!toyCode) {
        return JSON.stringify({
          error: '对话里没找到小玩具（```html 代码块）。先把玩具做出来再收藏。',
        })
      } else {
        setToolStatus('🧸 收进玩具库…')
        const res = await saveToy(
          user.id,
          toyTitle,
          toyCode,
          String(args.note ?? '').trim() || null,
        )
        return 'already_saved' in res
            ? JSON.stringify({
                already_saved: true,
                title: res.already_saved.title,
                note: '这个玩具之前已经收藏过了，玩具库里就是它。',
              })
            : JSON.stringify({
                saved: true,
                title: res.saved.title,
                note: '已收进玩具库（记忆库 → 🧸），她随时能翻出来玩。',
              })
      }
    }
  } else if (tc.function.name === 'pi_review' && isPiReviewEnabled()) {
    const { action, task, id } = JSON.parse(tc.function.arguments || '{}')
    if (action === 'start' && typeof task === 'string' && task.trim()) {
      setToolStatus('正在提交 Pi 代码检查…')
      const latestUserMessage = messagesRef.current.filter((message) => message.sessionId === sessionId && message.role === 'user').at(-1)
      const requestId = [sessionId, latestUserMessage?.clientId ?? latestUserMessage?.id, tc.id].join(':')
      const response = await vfetch('/api/pi-review/jobs', {
        method: 'POST',
        body: JSON.stringify({ task, requestId }),
        signal: AbortSignal.timeout(10_000),
      })
      return JSON.stringify(await response.json())
    }
    if (action === 'status' && typeof id === 'string' && id) {
      setToolStatus('正在查询 Pi 检查结果…')
      const response = await vfetch(`/api/pi-review/jobs/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
      return JSON.stringify(await response.json())
    }
    return JSON.stringify({ ok: false, error: '请提供检查任务，或用任务编号查询进度。' })
  } else if (tc.function.name === 'vps_browse' && isVpsConfigured()) {
    setToolStatus('🌐 Browsing…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/browser/fetch', {
      method: 'POST',
      body: JSON.stringify({ url: args.url, extractText: true, waitFor: args.waitFor }),
    })
    const data = await res.json()
    return JSON.stringify(res.ok ? data : { error: data.error || `Error ${res.status}` })
  } else if (tc.function.name === 'vps_status' && isVpsConfigured()) {
    setToolStatus('📊 Checking VPS…')
    const res = await vfetch('/api/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_exec_sql' && isVpsConfigured()) {
    setToolStatus('🗄 Running SQL…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/db/query', {
      method: 'POST',
      body: JSON.stringify({ sql: args.sql }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_file_read' && isVpsConfigured()) {
    setToolStatus('📄 Reading file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/read', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_git_status' && isVpsConfigured()) {
    setToolStatus('🔀 Git status…')
    const res = await vfetch('/api/git/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_file_write' && isVpsConfigured()) {
    setToolStatus('📝 Writing file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/write', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath, content: args.content }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_exec' && isVpsConfigured()) {
    setToolStatus('⚙️ Running command…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/exec', {
      method: 'POST',
      body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_service_restart' && isVpsConfigured()) {
    setToolStatus('♻️ Restarting service…')
    const args = JSON.parse(tc.function.arguments || '{}')
    try {
      const res = await vfetch('/api/service/restart', {
        method: 'POST',
        body: JSON.stringify({ name: args.name }),
      })
      return JSON.stringify(await res.json())
    } catch {
      // Connection drops as the service is replaced — that's expected/success.
      return JSON.stringify({ ok: true, message: 'Restart command sent; connection dropped as service restarts (expected).' })
    }
    } else if (tc.function.name === 'vps_exec_async' && isVpsConfigured()) {
   setToolStatus('🚀 Starting background task…')
   const args = JSON.parse(tc.function.arguments || '{}')
   const res = await vfetch('/api/exec/async', {
   method: 'POST',
   body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms, detach: args.detach }),
    })
  return JSON.stringify(await res.json())
 } else if (tc.function.name === 'vps_task_status' && isVpsConfigured()) {
   setToolStatus('📋 Checking task…')
   const args = JSON.parse(tc.function.arguments || '{}')
   const res = await vfetch(`/api/exec/status/${encodeURIComponent(args.id)}`)
   return JSON.stringify(await res.json())
 } else if (tc.function.name === 'vps_task_kill' && isVpsConfigured()) {
  setToolStatus('🛑 Killing task…')
  const args = JSON.parse(tc.function.arguments || '{}')
  const res = await vfetch(`/api/exec/kill/${encodeURIComponent(args.id)}`, { method: 'POST' })
  return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_llm_call' && isVpsConfigured()) {
    setToolStatus('🤖 Calling sub-model…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/llm/call', {
      method: 'POST',
      body: JSON.stringify({ prompt: args.prompt, model: args.model, system: args.system, max_tokens: args.max_tokens, temperature: args.temperature }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_create' && isVpsConfigured()) {
    setToolStatus('📅 Creating schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/create', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, cron: args.cron, task: args.task }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_list' && isVpsConfigured()) {
    setToolStatus('📋 Listing schedules…')
    const res = await vfetch('/api/schedule/list')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_delete' && isVpsConfigured()) {
    setToolStatus('🗑 Deleting schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/delete', {
      method: 'POST',
      body: JSON.stringify({ id: args.id }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_notify' && isVpsConfigured()) {
    setToolStatus('🔔 Sending notification…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/notify/send', {
      method: 'POST',
      body: JSON.stringify({ title: args.title, body: args.body, priority: args.priority }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_write' && isVpsConfigured()) {
    setToolStatus('📓 Writing journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/journal/write', {
      method: 'POST',
      body: JSON.stringify({ type: args.type, content: args.content, tags: args.tags }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_read' && isVpsConfigured()) {
    setToolStatus('📖 Reading journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const params = new URLSearchParams()
    if (args.type) params.set('type', args.type)
    if (args.tag) params.set('tag', args.tag)
    if (args.search) params.set('search', args.search)
    if (args.limit) params.set('limit', String(args.limit))
    const qs = params.toString()
    const res = await vfetch(`/api/journal/read${qs ? '?' + qs : ''}`)
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_search' && isVpsConfigured()) {
    setToolStatus('🔍 Searching code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/search', {
      method: 'POST',
      body: JSON.stringify({ pattern: args.pattern, path: args.path, glob: args.glob, context: args.context }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_find' && isVpsConfigured()) {
    setToolStatus('📂 Finding files…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/find', {
      method: 'POST',
      body: JSON.stringify({ pattern: args.pattern, searchPath: args.searchPath, type: args.type }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_edit' && isVpsConfigured()) {
    setToolStatus('✏️ Editing code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/edit', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath, oldString: args.oldString, newString: args.newString, replaceAll: args.replaceAll }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_list_tools' && isVpsConfigured()) {
    setToolStatus('🧰 读取 curwe 工具…')
    const res = await vfetch('/api/curwe/tools')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_tool' && isVpsConfigured()) {
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🧰 curwe: ${(args.name ?? '').slice(0, 40)}…`)
    const res = await vfetch('/api/curwe/call', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, arguments: args.arguments ?? {} }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name.startsWith('mcp__') && isVpsConfigured()) {
    // Route an MCP tool call back to its server via the backend.
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🔌 ${tc.function.name.replace(/^mcp__[^_]+__/, '')}…`)
    const res = await vfetch('/api/mcp/call', {
      method: 'POST',
      body: JSON.stringify({ name: tc.function.name, arguments: args }),
    })
    return JSON.stringify(await res.json())
  } else {
    return JSON.stringify({ error: `unsupported tool: ${tc.function.name}` })
  }
}
