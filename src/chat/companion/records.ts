import type { StreamingToolCall } from '../chatRequest'
import type { CompanionServices } from '../companionServices'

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

export async function records(tc: StreamingToolCall, { supabase, setToolStatus, onPeriodChange }: CompanionServices): Promise<string | undefined> {
  if (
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
      onPeriodChange()
    }
    return duplicateResult
      ?? (insertErr
        ? JSON.stringify({ error: insertErr.message })
        : JSON.stringify({ ok: true, table, inserted }))
  }
  return undefined
}
