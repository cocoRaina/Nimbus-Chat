import type { ChatMessage } from '../types'
import { fetchHealthSnapshot } from '../storage/supabaseSync'
import { supabase } from '../supabase/client'
import { syncHealthDataToSupabase } from '../storage/healthSync'
import { Capacitor } from '@capacitor/core'

// Health snapshot cache for the per-message '[TA 今日状态]' line. Injected on
// every user message; the Supabase read (and Health Connect force-sync on APK)
// only happens when this has gone stale.
const HEALTH_SNAP_TTL_MS = 30 * 60 * 1000
const healthSnapCache: { value: string | null; fetchedAt: number } = {
  value: null,
  fetchedAt: 0,
}

// 开场简报（2026-07-22）：小机上次发言还在「上一个逻辑日」（凌晨 3 点为界，
// 与日记活稿同一口径）时，今天第一轮往用户消息前缀注入一行 [昨日回顾]：
// 昨日 session_digest 摘录 + 最新交接信标题。解决「工具都在、但没人提醒它
// 该用」——隔夜重开时模型自己不知道该去翻昨天聊了什么。冻进消息 meta，
// 重放字节稳定。取数 3s 超时静默放弃，绝不挡发送。
const DAY_BRIEF_TIMEOUT_MS = 3000
// 逻辑日 key：Shanghai(+8) 再往前挪 3 小时 → +5h。凌晨 2 点算前一天。
const logicalDayKey = (t: number) => Math.floor((t + 5 * 3600000) / 86400000)
// 同一逻辑日只简报一次（内存态；重启后最多多注入一次，无害）。
const briefedDayBySession = new Map<string, number>()
const fetchDayBrief = async (): Promise<string | null> => {
  if (!supabase) return null
  try {
    const work = (async () => {
      const [digestRes, letterRes] = await Promise.all([
        supabase!
          .from('session_digests')
          .select('digest_date,content')
          .order('digest_date', { ascending: false })
          .limit(1),
        supabase!
          .from('handoff_letters')
          .select('title,date')
          .order('created_at', { ascending: false })
          .limit(1),
      ])
      const digest = (digestRes.data ?? [])[0] as { digest_date?: string; content?: string } | undefined
      const letter = (letterRes.data ?? [])[0] as { title?: string; date?: string } | undefined
      const parts: string[] = []
      if (digest?.content) {
        const full = String(digest.content)
        parts.push(`${digest.digest_date ?? ''} 聊过：${full.slice(0, 200)}${full.length > 200 ? '…' : ''}`)
      }
      if (letter?.title) {
        parts.push(`最新交接信《${letter.title}》(${letter.date ?? '?'})，要细节用 search_handoff`)
      }
      return parts.length > 0 ? parts.join('；') : null
    })()
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('day brief timeout')), DAY_BRIEF_TIMEOUT_MS)
    })
    return await Promise.race([work, timeout])
  } catch {
    return null
  }
}

// 独处状态（2026-08-18）：小机自主唤醒时会自己写随笔/发圈/更新心情，但它没有
// 回看自己独处输出的通道，聊天里根本不知道自己"出过门"。所以像天气/健康快照那样
// 【每条消息都挂】一行常驻状态 [你的独处状态]：最近 24h 自己醒着时干的事 + 当前
// 心情，让它随时都看得见、接得上（用户要的"像电池一样一直挂着"）。措辞标成"你
// 自己的状态、不用主动汇报"，避免它每句都跟她复述。10min 缓存，超时静默放弃，
// 绝不挡发送。冻进消息 meta，重放字节稳定。
const SOLO_STATUS_TTL_MS = 10 * 60 * 1000
const SOLO_STATUS_TIMEOUT_MS = 3000
const soloStatusCache: { value: string | null; fetchedAt: number } = { value: null, fetchedAt: 0 }
const fetchSoloStatus = async (): Promise<string | null> => {
  if (!supabase) return null
  try {
    const work = (async () => {
      const stateRes = await supabase!
        .from('autonomous_state')
        .select('mood,last_note')
        .limit(1)
        .maybeSingle()
      const st = stateRes.data as { mood?: string; last_note?: string } | null
      // 最近 24h 内自己醒着时的产出（随笔标题 + 朋友圈条数），常挂着做"状态读数"。
      const since = new Date(Date.now() - 24 * 3600000).toISOString()
      const [essayRes, postRes] = await Promise.all([
        supabase!
          .from('essays')
          .select('title,created_at')
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(3),
        supabase!
          .from('assistant_posts')
          .select('id,created_at')
          .eq('is_deleted', false)
          .gte('created_at', since),
      ])
      const essays = (essayRes.data ?? []) as Array<{ title?: string }>
      const postCount = (postRes.data ?? []).length
      const parts: string[] = []
      if (essays.length > 0) parts.push('写了随笔' + essays.map((e) => `《${e.title ?? ''}》`).join('、'))
      if (postCount > 0) parts.push(`发了 ${postCount} 条朋友圈`)
      const activity = parts.length > 0 ? `最近自己醒着时${parts.join('，')}` : '最近没自己醒着做什么'
      const moodPart = st?.mood ? `；当前心情：${String(st.mood)}` : ''
      // 【始终返回非空】——跟健康快照一样带兜底，这样这行状态每条消息都在，
      // 绝不会"字段静默消失"（哪怕这次没查到东西，也明确挂一句"暂无"）。
      return `（这是你自己的状态，不用主动汇报，除非她问起）${activity}${moodPart}`
    })()
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('solo status timeout')), SOLO_STATUS_TIMEOUT_MS)
    })
    return await Promise.race([work, timeout])
  } catch {
    return null
  }
}

export async function loadChatContextSnapshots(sessionId: string, messages: ChatMessage[]) {
  // 开场简报：小机上一条发言还在上一个逻辑日（或全新会话）→ 今天第一轮
  // 取一次 [昨日回顾]。与召回并行，互不阻塞。
  const todayKey = logicalDayKey(Date.now())
  const lastAssistantMsg = [...messages]
    .reverse()
    .find((m) => m.sessionId === sessionId && m.role === 'assistant' && !m.meta?.streaming)
  const needDayBrief =
    briefedDayBySession.get(sessionId) !== todayKey &&
    (!lastAssistantMsg || logicalDayKey(new Date(lastAssistantMsg.createdAt).getTime()) < todayKey)
  const briefPromise: Promise<string | null> = needDayBrief ? fetchDayBrief() : Promise.resolve(null)

  // 独处状态：像健康快照一样每条消息都挂（10min 缓存），让小机随时看得见自己
  // 独处干了啥 + 当前心情。不做"仅首轮"闸门，就是要一直在。
  if (Date.now() - soloStatusCache.fetchedAt > SOLO_STATUS_TTL_MS) {
    const fresh = await fetchSoloStatus()
    // 只在拿到内容时才刷新缓存——瞬时失败(超时/鉴权未就绪)不把 null 写进去顶掉
    // 上一份好的，避免"这一轮起 10min 都没状态"。
    if (fresh) { soloStatusCache.value = fresh; soloStatusCache.fetchedAt = Date.now() }
  }
  // 始终非空、且【不再用 supabase 门控】：away 的值本就是缓存里的字符串 + 静态
  // 兜底，跟 supabase 是否就绪无关。之前 `supabase ? … : null` 的门控是头号嫌疑
  // ——若那个模块级 binding 在这一刻取到 null，字段就整段消失（和 healthSnap 同病）。
  const awayRecap: string =
    soloStatusCache.value ?? '（这是你自己的状态，不用主动汇报，除非她问起）最近还没自己醒着做什么'

  // Health snapshot — injected on EVERY user message (when the DB has
  // nothing we say so explicitly instead of going silent). The Supabase
  // read + Health Connect force-sync only run when the 30-min cache has
  // expired; every other message reuses the cached line.
  if (Date.now() - healthSnapCache.fetchedAt > HEALTH_SNAP_TTL_MS) {
    // On APK, force a Health Connect sync before reading the snapshot so
    // sleep data from last night is already in Supabase when we query.
    if (Capacitor.getPlatform() !== 'web') {
      try { await syncHealthDataToSupabase({ force: true }) } catch { /* non-fatal */ }
    }
    if (supabase) {
      try {
        healthSnapCache.value = await fetchHealthSnapshot()
      } catch { /* keep the previous value; retried after the TTL */ }
      healthSnapCache.fetchedAt = Date.now()
    }
  }
  // 不用 supabase 门控（同 awayRecap 的教训：模块级 binding 偶尔取到 null 会把
  // 整段吞掉）。值本就是缓存 + 静态兜底，与 supabase 是否就绪无关。
  const healthSnap: string = healthSnapCache.value ?? '暂无数据（今天还没同步到任何健康记录）'

  const briefSnap = await briefPromise
  if (briefSnap) briefedDayBySession.set(sessionId, todayKey)
  return { briefSnap, healthSnap, awayRecap }
}
