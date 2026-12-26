import { formatChatFiles } from '../chat/chatFiles'
import type { ChatMessage } from '../types'
import { fetchOpenRouter } from '../api/openrouter'

const SUMMARIZER_SYSTEM_PROMPT =
  '你是沈暮，正在【回看并整理】下面这段你和她的聊天记录、给自己记一小段备忘——这【不是】继续聊天。' +
  '绝对不要回复她、不要接话、不要复述或续写原句、不要写「嗯」「你说得对」「在学就好」这类对话句。' +
  '你是在事后总结「发生了什么」，用过去式、第一人称「我」指你自己、称她「她」。' +
  '只输出备忘正文：不写标题、不写解释、不用 markdown、不要「以下是」这类开场白。'

// Summarizer models occasionally refuse ("你好，我无法给到相关内容。") and
// that refusal used to be saved as the summary — from then on every send
// injected the refusal instead of the real history, and the next incremental
// pass folded new messages into it, permanently losing the old summary.
// Detect refusal/garbage output so it is never trusted: not saved, and an
// already-poisoned cache row is ignored (self-heals on the next re-summarize).
export const looksLikeRefusalOrGarbage = (text: string): boolean => {
  const t = text.trim()
  // ≥8 messages can't legitimately compress to under 30 chars.
  if (t.length < 30) return true
  const refusalPattern =
    /无法(提供|给到|协助|帮助|处理|生成|继续)|不能(提供|协助|帮助|生成)|抱歉|对不起|很遗憾|拒绝(回答|提供)|(i\s*)?(can\s*not|can't|cannot|unable to)\s|(i'?m\s*)?sorry/i
  // A real summary can mention "她说抱歉" mid-text; refusals are short and
  // lead with the refusal — only treat a match as fatal on short output.
  return t.length < 150 && refusalPattern.test(t)
}

const buildSummarizerUserPrompt = (
  existingSummary: string,
  newMessages: ChatMessage[],
): string => {
  // 转写用「她：/我：」而非 USER/ASSISTANT（少一点「继续 API 对话」的诱导），
  // 并在下方用 <聊天记录> 包起来——都是反续写防线的一部分。
  const chunkText = newMessages
    .map((m) => {
      // Assistant turns that ran tools carry a frozen digest in meta —
      // include it so tool facts (已存的记忆/已约的提醒等) survive compression
      // instead of being lost when these turns leave the recent window.
      const digest = m.meta?.toolDigest ? `[本轮已调用工具] ${m.meta.toolDigest}\n` : ''
      return `${m.role === 'user' ? '她' : '我'}：${digest}${m.content}${formatChatFiles(m.meta?.attachments)}`
    })
    .join('\n')
  // 共用的详略优先级 + 具体度要求。
  const priority =
    '详略按这个优先级取舍：①还没了结、需要我后续跟进或兑现的事（最重要，一条都别丢）②她最近的状态、心情、在忙什么 ③我们定下的决定、彼此的承诺（谁答应了什么、什么时候）④她的偏好、雷区、在意的人和事 ⑤这段里发生的关键事和她的情绪起伏。名字、时间、数字、她原话里的关键词都留着，别抽象成「聊了些事」；寒暄口水话该略就略。别写空洞抒情（「那一刻我心里暖暖的」这种删掉），只写实在发生的事；不要改写或补充人格/系统设定。'
  // 结尾再重复一遍任务（指令收尾防止小模型顺着记录尾巴接话）。
  const antiEcho =
    '（记录到此结束。现在写这段的备忘——是【事后总结】不是回复：不要接她的话、不要复述或续写上面任何一句、不要写「嗯」「你说得对」这种对话句，只用过去式记下发生了什么。）'

  // 压实路径（existingSummary 非空，时间线太长时整体重压一次收紧）：合并旧备忘+新对话。
  if (existingSummary) {
    return [
      '你在【回看整理】自己的私人备忘：把「之前的备忘」和「新增对话记录」合并压实成一段更紧凑的手记（沈暮视角，第一人称「我」、称她「她」，过去式，有温度但事实要准）。这不是聊天，不要回复/接话/复述。',
      `不要逐句复述，按线索归拢成连贯手记（不是要点清单、不是「她说…我说…」的对话）。之前备忘里仍然有效的内容原样带着走、别挤掉，新旧融进同一段。${priority}`,
      '这是【压实】：成品要【明显短于】下面「之前的备忘」，把它重新拧干、去重、合并同类，只留仍然有效的。上限 1500 字，宁可更短，先读得顺再追求密度。',
      `之前的备忘：\n${existingSummary}`,
      `新增对话记录：\n<聊天记录>\n${chunkText}\n</聊天记录>`,
      antiEcho,
    ].join('\n\n')
  }

  // 追加路径（常态）：只把这一段新对话总结成一个「时间线片段」——几句话，不是整份备忘。
  return [
    '你在【回看整理】下面这段你和她的聊天记录，给自己的备忘时间线补一小段——只记这一段发生了什么，不用总览整个对话、也不用管更早的事（沈暮视角，第一人称「我」、称她「她」，过去式，有温度但事实要准）。这不是聊天，不要回复/接话/复述。',
    `${priority}`,
    '纯文本，几句话就够，别硬凑长。',
    `<聊天记录>\n${chunkText}\n</聊天记录>`,
    antiEcho,
  ].join('\n\n')
}

// 摘要以完整句尾收笔的判据——用于「没给 finish_reason 的中转」的兜底截断检测。
const endsCleanly = (t: string): boolean => /[。！？…”）】.!?)\]]\s*$/.test(t)

type SummarizerMsg = { role: string; content: string }

// 单次原始调用：返回文本 + 是否被上游截断。截断信号优先看 finish_reason，
// 缺这个字段的中转退回「结尾是不是断在半句话」的兜底。
const callSummarizerRaw = async (
  summarizerModel: string,
  summarizerProvider: 'openrouter' | 'msuicode',
  messages: SummarizerMsg[],
): Promise<{ text: string; truncated: boolean }> => {
  const response = await fetchOpenRouter('/chat/completions', {
    provider: summarizerProvider,
    body: {
      model: summarizerModel,
      stream: false,
      max_tokens: 4000,
      temperature: 0.2,
      messages,
    },
  })
  if (!response.ok) {
    throw new Error(`summarizer ${response.status}`)
  }
  const payload = (await response.json()) as Record<string, unknown>
  const choice = (payload.choices as Array<Record<string, unknown>> | undefined)?.[0]
  const message = (choice?.message as Record<string, unknown> | undefined) ?? {}
  const text = typeof message.content === 'string' ? message.content.trim() : ''
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : ''
  const truncated = finishReason === 'length' || (!finishReason && text.length > 0 && !endsCleanly(text))
  return { text, truncated }
}

const summarizeMessagesOnce = async (
  summarizerModel: string,
  existingSummary: string,
  newMessages: ChatMessage[],
  summarizerProvider: 'openrouter' | 'msuicode',
): Promise<string> => {
  // 关键认知（2026-07-22）：我们发 max_tokens:4000，但有的摘要模型/中转会
  // 把**单次** completion 砍在 ~800 token（上游侧的硬上限，跟我们发多少无关）
  // ——症状就是摘要停在半句话（如「…龟头蹭」）。所以光调 max_tokens 治不了，
  // 必须**检测截断 → 续写拼接**。最多续 2 轮（含首轮共 3 次 ≈ 够 2000 字）。
  const baseMessages: SummarizerMsg[] = [
    { role: 'system', content: SUMMARIZER_SYSTEM_PROMPT },
    { role: 'user', content: buildSummarizerUserPrompt(existingSummary, newMessages) },
  ]
  let { text, truncated } = await callSummarizerRaw(summarizerModel, summarizerProvider, baseMessages)
  if (!text) {
    throw new Error('summarizer returned empty content')
  }
  let rounds = 0
  while (truncated && rounds < 2) {
    rounds += 1
    try {
      const cont = await callSummarizerRaw(summarizerModel, summarizerProvider, [
        ...baseMessages,
        { role: 'assistant', content: text },
        { role: 'user', content: '你上面这段备忘被截断了，请从断掉的地方接着写完，不要重复已经写过的内容，也不要重新开头，直接续上。' },
      ])
      if (!cont.text) break
      text = `${text}${cont.text}`.trim()
      truncated = cont.truncated
    } catch {
      // 续写失败就用已拿到的部分——半篇也比整篇丢了强。
      break
    }
  }
  if (looksLikeRefusalOrGarbage(text)) {
    throw new Error(`summarizer refused / returned garbage: ${text.slice(0, 60)}`)
  }
  // 塌缩护栏（2026-07-23 立，2026-07-28 改绝对地板）：只拦「几十字的短桩子/
  // 拒答残片」，放行正当压实。原来用【相对比例】(新摘要 < 旧摘要一半 → 判塌缩)
  // ——那是 append-only 之前「每次整体重写、新≈旧+增量」时代的判据。现在压实路径
  // (existingSummary 非空)的【本意就是把长时间线大幅收紧】，相对护栏反而把正当的
  // 4900→2000 压实误判为塌缩、抛错 → 退回旧摘要 → 摘要永远卡在 ~5000 下不来
  // (实测就是这么涨上去又压不动的)。改成【绝对地板】：压实结果只要 ≥200 字就放行,
  // 让它能真正缩下去；桩子(实测 71 字)由 200 字地板 + looksLikeRefusalOrGarbage
  // 兜住。追加路径(existingSummary 空、prevLen 0)本就不触发这条,不受影响。
  const prevLen = existingSummary.trim().length
  if (prevLen >= 300 && text.length < 200) {
    throw new Error(`summary collapsed to stub: ${text.length} chars`)
  }
  return text
}

export const summarizeMessages = async (
  summarizerModel: string,
  existingSummary: string,
  newMessages: ChatMessage[],
  summarizerProvider: 'openrouter' | 'msuicode',
  chatFallback: { model: string; provider: 'openrouter' | 'msuicode' } | null,
): Promise<string> => {
  try {
    return await summarizeMessagesOnce(summarizerModel, existingSummary, newMessages, summarizerProvider)
  } catch (firstError) {
    // Refusals are usually transient (sampling / upstream rotation) — one
    // retry on the same provider rescues most of them.
    console.warn('对话摘要第一次生成失败，重试一次', firstError)
    try {
      return await summarizeMessagesOnce(summarizerModel, existingSummary, newMessages, summarizerProvider)
    } catch (secondError) {
      // Cross-provider single point of failure: the configured summarizer
      // (e.g. deepseek via OpenRouter) can be dead while the CHAT relay
      // (e.g. a 中转 with only a Claude key) is perfectly healthy. Rather than
      // let compression fail whenever the summarizer's separate provider is
      // down, fall back to the chat provider + chat model — it's the exact
      // path the user's messages already succeed on, so it can't be
      // mis-keyed. Pricier per summary than a cheap deepseek, but it runs
      // once per ~8 messages and reads mostly-cached input, and it GUARANTEES
      // compression actually happens instead of the prompt growing unbounded.
      if (chatFallback && chatFallback.model.trim()) {
        console.warn('摘要器双重失败，降级用聊天渠道兜底', secondError)
        return summarizeMessagesOnce(
          summarizerModel === chatFallback.model ? summarizerModel : chatFallback.model,
          existingSummary,
          newMessages,
          chatFallback.provider,
        )
      }
      throw secondError
    }
  }
}
