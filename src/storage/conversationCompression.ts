import { formatChatFiles } from '../chat/chatFiles'
import { isToolCapableModel } from '../chat/chatRequest'
import type { ApiFormat } from './apiProvider'
import type { ChatMessage } from '../types'

import { loadCompressionCache, saveCompressionCache } from './compressionCache'
export { clearCompressionCache } from './compressionCache'
import { summarizeMessages, looksLikeRefusalOrGarbage } from './summarizer'
const DEFAULT_SUMMARIZER_MODEL = 'deepseek/deepseek-chat-v3.1'
const DEFAULT_CONTEXT_LIMIT = 128_000
const GEMINI_CONTEXT_LIMIT = 1_000_000
const MIN_KEEP_RECENT = 4
const MIN_EXTRA_OLD_FOR_COMPRESSION = 4
const MIN_NEW_MESSAGES_BEFORE_RESUMMARIZE = 8
// Hard cap on the anchored recent window — a safety fuse so a wedged
// compression cursor can't let the window grow without bound. Normal
// steady-state never reaches this (compression re-fires well before it).
const RECENT_WINDOW_HARD_CAP = 120
// 游标第二推动条件（2026-07-22，用户查账实锤）：锚定窗口条数一超过这个数
// 就强制重摘要，不再只认 token 阈值。之前唯一的触发条件是「上一条真实
// prompt ≥ 0.35×200k = 70k」，而 120 条满窗口的肥版 prompt 实测 68,994 /
// 68,674——**恰好卡在线下一千 token**，游标就永远差一口气不挪，每条消息
// 白付 ~35k（还全是冷写）。条数是游标自己的账，跟 token 估算/中转虚报
// 都无关，推得动就推。60 ≈ 稳态(keepRecent 20 + 每 8 条一压)的三倍，
// 正常聊天摸不到；120 硬上限继续当最后保险丝。
const FORCE_RESUMMARIZE_WINDOW_MESSAGES = 60

// Token estimate, CJK-aware. Claude's tokenizer is very inefficient for CJK:
// a Chinese/Japanese/Korean character is ~1.5–2 tokens, whereas Latin text is
// ~4 chars/token. A flat chars/3 therefore badly UNDER-counts Chinese-heavy
// chats — e.g. a 72k-char / 62%-CJK conversation reads as ~24k here while
// Anthropic actually sees ~100k. That made the compression trigger (0.35 ×
// 200k = 70k) never fire, so the entire history rode every request: invisible
// while the prompt cache hit, but a brutal full-price cold write the moment the
// relay rotated upstream keys and the cache missed (every turn re-writing
// ~108k instead of a compressed ~20k). Count CJK at ~1.5 tokens and the rest at
// ~1/4, erring high so we compress in time.
export const estimateTokens = (text: string): number => {
  if (!text) return 0
  let cjk = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (
      (c >= 0x3000 && c <= 0x9fff) || // CJK punctuation, kana, Unified Ideographs
      (c >= 0xac00 && c <= 0xd7af) || // Hangul syllables
      (c >= 0xf900 && c <= 0xfaff) || // CJK compatibility ideographs
      (c >= 0xff00 && c <= 0xffef)    // full-width forms
    ) cjk++
  }
  return Math.ceil(cjk * 1.5 + (text.length - cjk) / 4)
}

// A full-size image is roughly 1.6k tokens; err high (like estimateTokens)
// so image-heavy chats trigger compression early rather than blowing past
// the context limit / paying a big cold request first.
const IMAGE_TOKEN_FALLBACK = 1600

const estimateImageTokens = (att: { width?: number; height?: number }): number => {
  if (att.width && att.height) {
    // Anthropic's vision cost ≈ (width × height) / 750 tokens, clamped to a
    // sane ceiling so a bogus dimension can't dominate the estimate.
    return Math.min(Math.ceil((att.width * att.height) / 750), 4800)
  }
  return IMAGE_TOKEN_FALLBACK
}

const estimateMessagesTokens = (messages: ChatMessage[]): number => {
  let total = 0
  for (const msg of messages) {
    total += estimateTokens(msg.content + formatChatFiles(msg.meta?.attachments))
    // Image attachments cost real tokens but carry no text — count them so
    // the trigger fires on time for chats with lots of images.
    for (const att of msg.meta?.attachments ?? []) {
      if (att.type === 'image') total += estimateImageTokens(att)
    }
  }
  // overhead per message for role + formatting
  total += messages.length * 4
  return total
}

const MODEL_CONTEXT_LIMITS: Array<[RegExp, number]> = [
  [/gpt-5|gpt-4\.1|gpt-4o/i, 128_000],
  [/claude.*(4\.[6-9]|opus|sonnet|haiku)/i, 200_000],
  [/claude/i, 200_000],
  [/grok/i, 128_000],
  [/deepseek/i, 128_000],
]

const estimateModelContextLimit = (modelId: string): number => {
  for (const [pattern, limit] of MODEL_CONTEXT_LIMITS) {
    if (pattern.test(modelId)) return limit
  }
  return DEFAULT_CONTEXT_LIMIT
}

export const getCompressionTriggerTokens = (
  model: string,
  triggerRatio: number,
  format: ApiFormat,
): number => {
  const isGemini = format === 'gemini' || /gemini/i.test(model)
  const contextLimit = isGemini ? GEMINI_CONTEXT_LIMIT : estimateModelContextLimit(model)
  const maxRatio = isGemini ? 0.12 : isToolCapableModel(model) ? 0.35 : 0.95
  return Math.floor(contextLimit * Math.max(0.1, Math.min(maxRatio, triggerRatio)))
}

export type CompressionSettings = {
  enabled: boolean
  triggerRatio: number
  apiFormat: ApiFormat
  keepRecentMessages: number
  summarizerModel: string | null
  summarizerProvider: 'openrouter' | 'msuicode'
  // Real server prompt_tokens from the previous turn (0 if unknown). Ground
  // truth for the trigger — the client-side estimateTokens sum only sees
  // systemPromptText + raw message text and silently omits the tool schemas
  // (~27k) and per-message injections, so on tool-enabled Claude chats it can
  // read ~40k while the model actually processed 86k, keeping the session
  // permanently under the trigger. When this exceeds the trigger we compress
  // regardless of the estimate. See App.tsx lastServerPromptTokensRef.
  lastServerPromptTokens?: number
  // Chat provider + model, used ONLY as a last-resort summarizer fallback
  // when the configured summarizer (which may live on a different provider,
  // e.g. deepseek via OpenRouter) fails twice. The chat path is known-good
  // (the user's messages succeed on it), so it guarantees compression can
  // always complete instead of the prompt growing unbounded.
  chatModel?: string
  chatProvider?: 'openrouter' | 'msuicode'
  // When true, bypass the enabled flag and the token-ratio threshold.
  // Used by the manual "压缩对话" button in the chat header — still
  // respects the minimum-messages-for-compression guard because there's
  // no point summarising 3 messages.
  force?: boolean
  // 压缩前挖矿（2026-07-22）：游标真的要前进时，把即将被揉进散文摘要的
  // 那段消息（旧游标 → 新游标之间）交给调用方先抽一遍结构化记忆——保证
  // 内容离开上下文之前被挖过矿。只在重摘要成功、游标确实要动时调用；
  // fire-and-forget，回调自己兜异常，不阻塞压缩。
  onCursorAdvance?: (foldedMessages: ChatMessage[]) => void
}

export type CompressionResult = {
  systemPromptText: string
  recentMessages: ChatMessage[]
  summaryText: string | null
  didCompress: boolean
  // Set when an over-trigger summarization was attempted but failed (after
  // retries + chat-provider fallback). Lets the caller surface the failure
  // in 用量统计 instead of it being an invisible console.warn — the same
  // silent-failure class as the keepalive/upsert bugs. When true, the result
  // degrades to the best available (cached summary if any, else full history).
  summarizerFailed?: boolean
}

// 追加式时间线的压实阈值:摘要超过这个字数,下次折叠就整体重压一次收紧
// (唯一会「重写旧内容」的路径,罕见触发,失真被限制在此)。平时都是「旧的
// 冻结、只追加新段」→ 零累积失真。
const COMPACT_THRESHOLD_CHARS = 3000

// 段落日期标签:取这批被折叠消息里最后一条的日期,给时间线分段(「几月几日」)。
const segmentDateLabel = (messages: ChatMessage[]): string => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const iso = messages[i]?.createdAt
    if (!iso) continue
    const d = new Date(iso)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' })
    }
  }
  return ''
}

export const compressIfNeeded = async (
  conversationId: string,
  fullHistory: ChatMessage[],
  systemPromptText: string,
  model: string,
  settings: CompressionSettings,
): Promise<CompressionResult> => {
  const baseResult: CompressionResult = {
    systemPromptText,
    recentMessages: fullHistory,
    summaryText: null,
    didCompress: false,
  }
  if (fullHistory.length === 0) {
    return baseResult
  }
  if (!settings.force && !settings.enabled) {
    return baseResult
  }
  const keepRecent = Math.max(MIN_KEEP_RECENT, settings.keepRecentMessages)
  if (fullHistory.length <= keepRecent + MIN_EXTRA_OLD_FOR_COMPRESSION) {
    return baseResult
  }

  // The trigger gate only decides whether to do the EXPENSIVE work of
  // generating / refreshing a summary. Reusing a summary that already exists
  // is free, so once the user has compressed a conversation we honour it on
  // every send regardless of this estimate — otherwise a manual "压缩对话" got
  // silently ignored at send time and the full history rode along anyway.
  //
  // 估算对象是「实际要发送的形状」（2026-07-22 修）：有摘要+游标时是
  // system+摘要+锚定窗口，没有时才是全史。以前一律对全史估——长会话
  // （上千条）估算永远爆表，triggerRatio 旋钮完全失真。因此这里只定
  // 触发线，估算推迟到查完 compression_cache、知道会发什么之后再做。
  const triggerTokens = getCompressionTriggerTokens(model, settings.triggerRatio, settings.apiFormat)
  // Prefer the real server prompt size (counts tool schemas + injections the
  // estimate can't see); fall back to the client estimate when we have no
  // server reading yet (first turn of a session). Whichever crosses the
  // trigger wins — the estimate can only ever UNDER-count the true prompt,
  // so using it as a floor never suppresses a needed compression.
  const crossesTrigger = (estimatedSentTokens: number): boolean =>
    Math.max(estimatedSentTokens, settings.lastServerPromptTokens ?? 0) >= triggerTokens
  let overTrigger = settings.force === true

  const oldEndIdx = fullHistory.length - keepRecent - 1
  const oldMessages = fullHistory.slice(0, oldEndIdx + 1)
  const recentMessages = fullHistory.slice(oldEndIdx + 1)
  const boundaryMessageId = fullHistory[oldEndIdx].id

  let cachedSummary = ''
  let newOldMessages = oldMessages
  // When we're RE-summarizing an existing summary, this holds the graceful
  // degradation target: reuse the last good summary + anchored window. If the
  // re-summarize then fails, we return THIS instead of dumping the full
  // uncompressed history (which threw away a perfectly valid summary — the
  // old behaviour that turned a transient summarizer blip into an 86k prompt).
  let cachedFallback: CompressionResult | null = null
  try {
    const cache = await loadCompressionCache(conversationId)
    // A cache row that is itself a refusal (poisoned before the guard in
    // summarizeMessages existed) is worse than no cache: treat it as absent
    // so the next over-trigger regenerates the summary from the full old
    // history instead of reusing / building on the refusal.
    if (cache?.summary_text && looksLikeRefusalOrGarbage(cache.summary_text)) {
      console.warn('compression cache 内容疑似拒答，忽略并等待重新生成')
      cache.summary_text = ''
    }
    if (cache?.summary_text && cache.compressed_up_to_message_id) {
      const cacheIdx = oldMessages.findIndex(
        (m) => m.id === cache.compressed_up_to_message_id,
      )
      if (cacheIdx >= 0) {
        const messagesSinceCache = oldMessages.length - cacheIdx - 1
        // Anchor the recent window to the compression cursor instead of a
        // sliding "last N" slice. Two wins:
        //   1) Cache: the window's first message stays put until the cursor
        //      advances (next re-summarize), so the BP4/HEAD prefix is byte-
        //      stable across sends instead of shifting one message per turn.
        //   2) Continuity: the window starts exactly where the summary ends
        //      (cursor + 1), so the messages between the old summary boundary
        //      and a "last N" start can't fall into a gap that's neither
        //      summarised nor shown. Hard cap is a safety fuse only.
        const anchored = fullHistory.slice(cacheIdx + 1)
        const cappedRecent =
          anchored.length > RECENT_WINDOW_HARD_CAP
            ? anchored.slice(-RECENT_WINDOW_HARD_CAP)
            : anchored
        // 触发估算：按这条请求实际要发的「system+摘要+锚定窗口」算。
        if (!overTrigger) {
          overTrigger = crossesTrigger(
            estimateTokens(systemPromptText) +
              estimateTokens(cache.summary_text) +
              estimateMessagesTokens(cappedRecent),
          )
        }
        // 窗口条数超限 → 强制过触发线，逼游标前进（见常量处注释）。
        if (anchored.length >= FORCE_RESUMMARIZE_WINDOW_MESSAGES) {
          overTrigger = true
        }
        // Use the existing summary as-is when there's little new to fold in,
        // OR whenever we're below the trigger — i.e. don't pay to refine a
        // summary for a small context, but still SEND the one we already have.
        if (messagesSinceCache < MIN_NEW_MESSAGES_BEFORE_RESUMMARIZE || !overTrigger) {
          return {
            systemPromptText,
            recentMessages: cappedRecent.length > 0 ? cappedRecent : recentMessages,
            summaryText: cache.summary_text,
            didCompress: true,
          }
        }
        cachedSummary = cache.summary_text
        newOldMessages = oldMessages.slice(cacheIdx + 1)
        // Precompute the graceful-degradation result (same shape as the
        // reuse-cache path above) in case the re-summarize below fails.
        cachedFallback = {
          systemPromptText,
          recentMessages: cappedRecent.length > 0 ? cappedRecent : recentMessages,
          summaryText: cache.summary_text,
          didCompress: true,
        }
      }
    }
  } catch (error) {
    console.warn('compression cache 读取失败，按未压缩处理', error)
  }

  // 没有可用摘要/游标：实际会发送的就是全史，对全史估算。
  if (!overTrigger) {
    overTrigger = crossesTrigger(
      estimateTokens(systemPromptText) + estimateMessagesTokens(fullHistory),
    )
  }
  // No usable summary yet, and the context is still small (and not forced) —
  // leave history uncompressed rather than paying to summarise prematurely.
  if (!overTrigger) {
    return baseResult
  }

  const summarizerModel = settings.summarizerModel?.trim() || DEFAULT_SUMMARIZER_MODEL
  const chatFallback =
    settings.chatModel && settings.chatModel.trim()
      ? { model: settings.chatModel, provider: settings.chatProvider ?? settings.summarizerProvider }
      : null
  let summary: string
  try {
    if (cachedSummary.length > COMPACT_THRESHOLD_CHARS) {
      // 时间线太长 → 整体重压一次收紧(旧摘要 + 新段一起揉)。这是唯一会
      // 「重写旧内容」的路径,罕见触发,累积失真被限制在此。
      summary = await summarizeMessages(
        summarizerModel,
        cachedSummary,
        newOldMessages,
        settings.summarizerProvider,
        chatFallback,
      )
    } else {
      // 常态(追加式):只总结「新增这批消息」→ 盖日期戳 → 拼到旧摘要后面。
      // 旧摘要冻结不动 → 没有「反复重写→传话游戏」的累积失真,且天然长成一条
      // 带日期的时间线。传空 existingSummary,让 summarizer 只写这一段新的。
      const seg = await summarizeMessages(
        summarizerModel,
        '',
        newOldMessages,
        settings.summarizerProvider,
        chatFallback,
      )
      const label = segmentDateLabel(newOldMessages)
      const dated = label ? `【${label}】${seg}` : seg
      summary = cachedSummary ? `${cachedSummary}\n\n${dated}` : dated
    }
  } catch (error) {
    // Every rescue path exhausted (2× summarizer + chat-provider fallback).
    // Degrade to the last good summary + anchored window if we have one;
    // only dump full history when there's genuinely no prior summary. Either
    // way flag it so the caller can surface the failure in 用量统计 — this
    // must never be an invisible console.warn again.
    console.warn('对话摘要生成失败（含兜底），降级处理', error)
    return { ...(cachedFallback ?? baseResult), summarizerFailed: true }
  }

  void saveCompressionCache(conversationId, summary, boundaryMessageId)
  // 游标已确定前进：newOldMessages 正是这次被揉进摘要、即将离开上下文的
  // 消息段，交给调用方挖矿（抽结构化记忆）。
  if (settings.onCursorAdvance && newOldMessages.length > 0) {
    try {
      settings.onCursorAdvance(newOldMessages)
    } catch (error) {
      console.warn('压缩挖矿回调失败（不影响压缩本身）', error)
    }
  }

  return {
    systemPromptText,
    recentMessages,
    summaryText: summary,
    didCompress: true,
  }
}
