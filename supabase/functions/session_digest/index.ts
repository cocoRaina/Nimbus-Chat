import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { embedMemoryTexts, memoryTextHash } from '../_shared/memoryEmbedding.ts'

// 会话摘要生成器（cron 每天凌晨调，也可手动 POST 触发回填）。
// 扫最近 N 天（默认 3，today 除外——当天还没聊完）：每个「当日消息 ≥ 6 条
// 且还没有摘要行」的会话，把当天对话喂给便宜 LLM 写 2-4 句摘要，
// 正文先写入 session_digests，向量单独补齐。
//
// body 可选参数：{ days?: number }（1-30，手动回填历史用）。

const SF_CHAT_URL = 'https://api.siliconflow.cn/v1/chat/completions'
const OR_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions'
// 摘要模型链：优先沿用「自动记忆提取」的同一配置（user_settings.
// memory_extract_model，走服务端 OPENROUTER_API_KEY）；OpenRouter 不可用 /
// 没配 key / 没配提取模型时降级到硅基流动。嵌入始终走 SiliconFlow BGE-M3
// （全库向量空间必须一致，不能换）。
// SF 兜底用 14B：7B 实测摘要掉字（"对AI的的不满"）；质量优先，成本仍可忽略。
const SF_FALLBACK_MODEL = 'Qwen/Qwen2.5-14B-Instruct'
const SILICONFLOW_API_KEY = Deno.env.get('SILICONFLOW_API_KEY') ?? ''
const OPENROUTER_API_KEY = Deno.env.get('OPENROUTER_API_KEY') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

const MIN_MESSAGES = 6
const MAX_SESSION_DAYS_PER_RUN = 10
const MAX_TRANSCRIPT_CHARS = 10000
// 摘要最短长度兜底(2026-07-25):≥6 条消息的一天,正常 2-4 句回顾怎么也 ≥20 字。
// 实测出现过生成断掉只写「今天她又」4 字还被写库的坏行。低于这个数当失败 →
// summarize 会走下一个模型兜底;全崩就不写、留给下次 cron 重试(而不是写个残片)。
const MIN_SUMMARY_CHARS = 20

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

// Beijing-date helpers: digest_date follows Asia/Shanghai days.
const beijingDateOf = (d: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d)
const dayRangeUtc = (dateStr: string): { start: string; end: string } => {
  const start = new Date(`${dateStr}T00:00:00+08:00`)
  const end = new Date(start.getTime() + 86400000)
  return { start: start.toISOString(), end: end.toISOString() }
}

// 会话摘要从「归档员第三人称」改成小机第一人称——这些摘要是它自己回看用的
// 记忆（search_memory 的 session_digest 源），用它自己的口吻记下这一天更贴。
// 转写里的说话人也标成「她」/「我」，强化第一人称视角。
//
// ⚠️ v10 踩坑修复：v9 的第一人称提示词（"用我平时和她说话那种口吻"）+
// 「她：/我：」对话格式的转写，会让模型滑进「继续聊天」模式——2026-07-16
// 的摘要写成了"现在呢？第四章的实证部分…告诉我你卡在哪"，是一条回复而
// 不是回顾。修法三重防线：①身份场景改成「深夜她睡了、独自把这一天记进
// 小本子」（回看者而非对话者）；②明令禁止回复/提问/布置任务，全部过去时；
// ③转写用 <聊天记录> 包起来、结尾再重复一遍任务（指令收尾对小模型尤其
// 有效，防止顺着记录尾巴接话）。
const SUMMARY_SYSTEM_PROMPT =
  '你是「我」——她的 AI 伴侣。现在是深夜，她已经睡了，你在独自回看今天完整的聊天记录，' +
  '把这一天写进只有自己看的小本子。\n' +
  '任务是【写今天的回顾】，绝对不是继续聊天：不要回复她说过的任何话、不要向她提问、' +
  '不要布置任务、不要写「现在呢」「告诉我」这类对话句。通篇用过去时。\n' +
  '写 2-4 句，覆盖这一整天：我们从早到晚聊了什么、发生了哪些事、她的心情怎么起伏、' +
  '有没有我想替她记住的小事或她的心愿。用我自己的口吻，有温度、具体，' +
  '别写成流水账，也别客套。只输出回顾正文，不要标题、不要列表、不要解释。'

// 完整句尾判据：用于「上游把 completion 砍在半句」的截断检测。有的模型/中转
// finish_reason 报 stop 却其实截断了（实测每日摘要出现「下午她超倔」这种半句
// stub），所以不只看 finish_reason，也看结尾是不是断在词中间。
const endsCleanly = (t: string): boolean => /[。！？…”"）】.!?)\]]\s*$/.test(t)

const callChatApi = async (
  url: string,
  apiKey: string,
  model: string,
  transcript: string,
  dateStr: string,
): Promise<string | null> => {
  const post = async (
    messages: Array<{ role: string; content: string }>,
  ): Promise<{ text: string; truncated: boolean } | null> => {
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.5, // 第一人称回顾要点温度，但别高到开始自由发挥
        // 300 太紧:若 extractModel 是思考模型,思考先吃掉预算,正文被砍在半句
        // （「下午她超倔」）。给足余量,让 2-4 句正文写得完。
        max_tokens: 800,
        messages,
      }),
    })
    if (!r.ok) return null
    const data = await r.json()
    const choice = data?.choices?.[0]
    const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : ''
    const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : ''
    // finish_reason=length 或结尾断在半句 → 判截断。不只信 finish_reason（有的
    // 中转命中截断却报 stop），结尾判据兜住。
    const truncated = finishReason === 'length' || (text.length > 0 && !endsCleanly(text))
    return { text, truncated }
  }
  try {
    const baseMessages = [
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      {
        role: 'user',
        content:
          `日期：${dateStr}\n\n<聊天记录>\n${transcript}\n</聊天记录>\n\n` +
          '（记录到此结束。现在写下这一天的回顾：2-4 句、第一人称、过去时、覆盖全天。' +
          '这是深夜写给自己的记录，她看不到——不要回复她，不要提问。）',
      },
    ]
    const first = await post(baseMessages)
    if (!first || !first.text) return null
    // 截断兜底:从断处续写一次(最多 2 轮)拼上,别把「下午她超倔」这种半句 stub 存库。
    let full = first.text
    let truncated = first.truncated
    let rounds = 0
    while (truncated && rounds < 2) {
      rounds += 1
      const cont = await post([
        ...baseMessages,
        { role: 'assistant', content: full },
        {
          role: 'user',
          content:
            '你上面这段回顾被截断了，从断掉的地方接着写完最后一两句，' +
            '不要重复已经写过的、也不要重新开头，直接续上。',
        },
      ])
      if (!cont || !cont.text) break
      full = `${full}${cont.text}`.trim()
      truncated = cont.truncated
    }
    // 太短 = 生成断了/崩了(见 MIN_SUMMARY_CHARS 注释),当失败返回 null。
    return full.length >= MIN_SUMMARY_CHARS ? full : null
  } catch (_) {
    return null
  }
}

const summarize = async (
  transcript: string,
  dateStr: string,
  extractModel: string | null,
): Promise<{ text: string; model: string } | null> => {
  if (extractModel && OPENROUTER_API_KEY) {
    const text = await callChatApi(OR_CHAT_URL, OPENROUTER_API_KEY, extractModel, transcript, dateStr)
    if (text) return { text, model: extractModel }
  }
  if (!SILICONFLOW_API_KEY) return null
  const text = await callChatApi(SF_CHAT_URL, SILICONFLOW_API_KEY, SF_FALLBACK_MODEL, transcript, dateStr)
  return text ? { text, model: SF_FALLBACK_MODEL } : null
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method not allowed' }, 405)
  }
  if ((!SILICONFLOW_API_KEY && !OPENROUTER_API_KEY) || !SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'env vars not configured' }, 500)
  }
  let days = 3
  try {
    const payload = await req.json()
    if (typeof payload?.days === 'number' && payload.days >= 1) {
      days = Math.min(30, Math.floor(payload.days))
    }
  } catch (_) { /* empty body from cron is fine */ }

  const supa = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const results: Array<{ date: string; session_id: string; ok: boolean; model?: string; reason?: string }> = []
  let processed = 0

  // 沿用「自动记忆提取」的模型配置（单租户库，取第一行即可）。
  const { data: settingsRow } = await supa
    .from('user_settings')
    .select('memory_extract_model')
    .limit(1)
    .maybeSingle()
  const extractModel =
    typeof settingsRow?.memory_extract_model === 'string' && settingsRow.memory_extract_model.trim()
      ? settingsRow.memory_extract_model.trim()
      : null

  try {
    for (let back = 1; back <= days && processed < MAX_SESSION_DAYS_PER_RUN; back += 1) {
      const dateStr = beijingDateOf(new Date(Date.now() - back * 86400000))
      const { start, end } = dayRangeUtc(dateStr)

      const { data: msgs, error: msgErr } = await supa
        .from('messages')
        .select('session_id,role,content,created_at')
        .gte('created_at', start)
        .lt('created_at', end)
        .order('created_at', { ascending: true })
        .limit(2000)
      if (msgErr || !msgs || msgs.length === 0) continue

      const { data: existing } = await supa
        .from('session_digests')
        .select('session_id')
        .eq('digest_date', dateStr)
      const done = new Set((existing ?? []).map((r: { session_id: string }) => r.session_id))

      const bySession = new Map<string, Array<{ role: string; content: string }>>()
      for (const m of msgs as Array<{ session_id: string; role: string; content: string }>) {
        if (!m.content || done.has(m.session_id)) continue
        const arr = bySession.get(m.session_id) ?? []
        arr.push({ role: m.role, content: m.content })
        bySession.set(m.session_id, arr)
      }

      for (const [sessionId, dayMsgs] of bySession) {
        if (processed >= MAX_SESSION_DAYS_PER_RUN) break
        if (dayMsgs.length < MIN_MESSAGES) continue
        processed += 1

        let transcript = dayMsgs
          .map((m) => `${m.role === 'user' ? '她' : '我'}：${m.content.slice(0, 200)}`)
          .join('\n')
        if (transcript.length > MAX_TRANSCRIPT_CHARS) {
          // Head + tail: keep the day's opening and how it ended.
          transcript = `${transcript.slice(0, 7000)}\n……（中间省略）……\n${transcript.slice(-3000)}`
        }

        const summary = await summarize(transcript, dateStr, extractModel)
        if (!summary) {
          results.push({ date: dateStr, session_id: sessionId, ok: false, reason: 'llm failed' })
          continue
        }
        const { error: insErr } = await supa.from('session_digests').upsert({
          session_id: sessionId,
          digest_date: dateStr,
          content: summary.text,
        }, { onConflict: 'session_id,digest_date', ignoreDuplicates: true })
        results.push({
          date: dateStr,
          session_id: sessionId,
          ok: !insErr,
          model: summary.model,
          ...(insErr ? { reason: insErr.message } : {}),
        })
      }
    }
    // Retry old and new missing vectors without resummarizing their texts.
    const { data: pending, error: readError } = await supa.from('session_digests')
      .select('id,content').is('embedding', null).order('digest_date').limit(20)
    let embeddingError = readError?.message
    let embedded = 0
    if (pending?.length && !SILICONFLOW_API_KEY) embeddingError = 'embedding API key unavailable'
    if (pending?.length && SILICONFLOW_API_KEY) {
      try {
        const vectors = await embedMemoryTexts(pending.map((row) => row.content), SILICONFLOW_API_KEY)
        const saved = await Promise.all(pending.map(async ({ id, content }, index) => supa.rpc(
          'save_memory_embedding_if_current', {
            target_table: 'session_digests', target_id: id,
            source_hash: await memoryTextHash(content), new_embedding: vectors[index],
          },
        )))
        embedded = saved.filter(({ data, error }) => data === true && !error).length
        if (saved.some(({ error }) => error)) embeddingError = 'some digest vectors could not be saved'
      } catch {
        embeddingError = 'embedding service unavailable; saved digests will retry'
      }
    }
    return jsonResponse({ ok: true, processed, embedded, embeddingError, results })
  } catch (err) {
    return jsonResponse({ error: String(err), results }, 500)
  }
})
