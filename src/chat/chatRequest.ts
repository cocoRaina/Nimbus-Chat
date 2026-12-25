import type { UserSettings } from '../types'
import { vfetch, isVpsConfigured, isPiReviewEnabled } from '../storage/vpsConfig'
import { supabase } from '../supabase/client'
import { getActiveProvider, getMsuicodeFormat, getRelayNoBreakpoints } from '../storage/apiProvider'
import {
  TOOL_SEARCH_MEMORY,
  TOOL_MEMORY_BOOKMARK,
  TOOL_SEARCH_HANDOFF,
  TOOL_WEB_SEARCH,
  TOOL_WEB_FETCH,
  TOOL_READ_REPO_FILE,
  TOOL_SEARCH_REPO_CODE,
  TOOL_ADD_MEMORY,
  TOOL_WRITE_DIARY,
  TOOL_WRITE_LETTER,
  TOOL_ADD_TIMELINE,
  TOOL_BROWSE_MOMENTS,
  TOOL_SEARCH_CHAT_HISTORY,
  TOOL_LOG_PERIOD,
  TOOL_DELETE_PERIOD,
  TOOL_WRITE_ESSAY,
  TOOL_READ_ESSAYS,
  TOOL_SET_ESSAY_LOCK,
  TOOL_SEARCH_4O_ARCHIVE,
  TOOL_LOG_HEALTH,
  TOOL_POST_MOMENT,
  TOOL_REPLY_MOMENT,
  TOOL_RUN_CODE,
  TOOL_WRITE_CHAT_FILE,
  TOOL_MANAGE_CHECKLIST,
  TOOL_SCHEDULE_PROACTIVE,
  TOOL_GET_DEVICE_STATE,
  TOOL_MANAGE_MEMORY,
  TOOL_LIST_MEMORIES,
  TOOL_GARDEN_MEMORIES,
  TOOL_CHECK_MEMORY_HEALTH,
  TOOL_GET_HEALTH_STATUS,
  TOOL_PLAY_MUSIC,
  TOOL_CONTROL_MEDIA,
  TOOL_GET_NOW_PLAYING,
  TOOL_SEARCH_STICKERS,
  TOOL_SAVE_TO_ALBUM,
  TOOL_BROWSE_ALBUM,
  TOOL_LIST_PHOTOS,
  TOOL_SCHEDULE_CALL,
  TOOL_TIDY_IMAGES,
  TOOL_SAVE_TOY,
  TOOL_PI_REVIEW,
  TOOL_VPS_BROWSE,
  TOOL_VPS_STATUS,
  TOOL_VPS_EXEC_SQL,
  TOOL_VPS_FILE_READ,
  TOOL_VPS_GIT_STATUS,
  TOOL_VPS_FILE_WRITE,
  TOOL_VPS_EXEC, TOOL_VPS_SERVICE_RESTART, TOOL_VPS_EXEC_ASYNC, TOOL_VPS_TASK_STATUS, TOOL_VPS_TASK_KILL,
  TOOL_VPS_LLM_CALL, TOOL_VPS_SCHEDULE_CREATE, TOOL_VPS_SCHEDULE_LIST, TOOL_VPS_SCHEDULE_DELETE,
  TOOL_VPS_NOTIFY, TOOL_VPS_JOURNAL_WRITE, TOOL_VPS_JOURNAL_READ,
  TOOL_VPS_CODE_SEARCH, TOOL_VPS_CODE_FIND, TOOL_VPS_CODE_EDIT,
  TOOL_CURWE_LIST_TOOLS, TOOL_CURWE_TOOL,
} from '../tools/definitions'
import { Capacitor } from '@capacitor/core'

// MCP tools discovered from the VPS backend (each MCP server's tools/list),
// merged into 小机's tool list. Named mcp__<serverId>__<tool>; calls route back
// via /api/mcp/call. Cached briefly so the tool loop doesn't refetch each round.
type McpTool = { type: 'function'; function: { name: string; description: string; parameters: unknown } }
let mcpToolsCache: { at: number; tools: McpTool[] } = { at: 0, tools: [] }
const getMcpToolsCached = async (): Promise<McpTool[]> => {
  if (Date.now() - mcpToolsCache.at < 60_000) return mcpToolsCache.tools
  try {
    const res = await vfetch('/api/mcp/tools')
    if (res.ok) {
      const data = await res.json()
      mcpToolsCache = { at: Date.now(), tools: Array.isArray(data?.tools) ? data.tools : [] }
    }
  } catch { /* keep stale cache on failure */ }
  return mcpToolsCache.tools
}

export type StreamingToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  extra_content?: unknown
}

type CacheControlMarker = { type: 'ephemeral'; ttl?: string }

export type RequestContentBlock =
  | { type: 'text'; text: string; cache_control?: CacheControlMarker }
  | { type: 'image_url'; image_url: { url: string } }

type SystemTextBlock = { type: 'text'; text: string; cache_control?: CacheControlMarker }

export type ReplayThinkingBlock =
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string }

export type ChatRequestMessage =
  | { role: 'system'; content: string | SystemTextBlock[] }
  | { role: 'user'; content: string | RequestContentBlock[] }
  | {
      role: 'assistant'
      content: string | null
      tool_calls?: StreamingToolCall[]
      gemini_parts?: unknown[]
      extra_content?: unknown
      // Native thinking blocks (verbatim, with signature) — consumed by
      // convertOpenAiRequestToAnthropic, ignored on the OpenAI-compat path.
      thinking_blocks?: ReplayThinkingBlock[]
    }
  | { role: 'tool'; tool_call_id: string; content: string }


// For Claude / Anthropic models on OpenRouter, mark up to two cache_control
// breakpoints on the last two user-role messages. Anthropic's cache lookup
// walks bottom-up from each breakpoint, so two anchors lets us:
//   1. WRITE a new cache at the latest user turn (the "head" anchor)
//   2. HIT the cache that was written by the previous turn (the "tail"
//      anchor — what was the head in the previous request)
// AND it survives tool iterations: when Claude calls a tool, the next
// iteration appends asst_tool_call + tool_result messages but the
// "last user message" position stays put, so the breakpoint at that
// position stays fixed across all tool rounds within a single user turn.
// Result: tool loops read the cache instead of cold-writing 89K tokens
// every iteration (the 2026-06-02 07:43 chat paid $0.56 for what should
// have been $0.07 because of this).
//
// We tried top-level cache_control (OR's "automatic" mode) for a while;
// it places exactly one breakpoint on the literal last message, which
// rolls forward to tool_result during tool loops — Anthropic then has no
// anchor matching the previously cached prefix and re-writes everything.
// Manual two-anchor breakpoints are the only reliable shape we've found.
export const applyClaudeCaching = (
  messages: ChatRequestMessage[],
  model: string,
): ChatRequestMessage[] => {
  if (!isClaudeModel(model)) return messages
  // cache_control markers only do anything on the native Anthropic
  // /v1/messages path. That's OpenRouter (we auto-route Claude there) and
  // the msuicode slot WHEN it's set to Anthropic format (e.g. pointing at
  // 金瓜瓜/PumpkinAPI). On an OpenAI-format relay the markers ride along
  // uselessly, so bail. This used to be hard-gated to OpenRouter only,
  // which is why caching silently did nothing on 金瓜瓜.
  const cacheProvider = getActiveProvider()
  const nativeAnthropic =
    cacheProvider === 'openrouter' ||
    (cacheProvider === 'msuicode' && getMsuicodeFormat() === 'anthropic')
  if (!nativeAnthropic) return messages
  // 「中转自研缓存·不打点」逃生阀：逆向中转分组（camel 的 kiro 档）有服务端
  // 自研缓存,却对我们挂的 messages 层 cache_control 断点乱计费(整包正文按全价
  // 重数塞进 input,~2x 虚高)。开了这个开关就一个断点都不打——BP0 也会因
  // requestHasCacheMarkers=false 在 anthropic.ts 里自动跳过——把缓存全交给中转
  // 自己。实测(2026-07-23 cache_probe)零断点时 kiro 自研缓存照样满命中且无幽灵。
  if (getRelayNoBreakpoints()) return messages
  // App 层一律乐观地打 1h：TTL 的「能不能兑现」交给传输层(anthropic.ts)按目的地
  // 决定——OpenRouter bearer 透传 1h 是 GA、直接生效;x-api-key 中转要发得出
  // extended-cache-ttl beta 票才算 1h,发不出(某些旧上游/Bedrock 拒票)时传输层会
  // 把 body 的 ttl 剥成 5m,保证「头有票才有 1h」头体一致,否则会撞 Anthropic 的
  // 「1h 不能排在 5m 后」mix 400。所以这里两档都给 1h,别在这层按 provider 分叉
  // (分叉过、又都写成 1h,只剩个误导注释;真正的降级点在 anthropic.ts)。
  const marker: CacheControlMarker = { type: 'ephemeral', ttl: '1h' }
  // BP1: the FIRST system message (the foundational character + tool
  // schema layer). Marking it gives Anthropic a stable last-resort
  // anchor that survives every higher-level miss — including the
  // tool-iteration scenario where BP4 has been seen to silently miss
  // on OR despite a byte-identical prefix. Reading 8-15k tokens at BP1
  // is still a big win over a 90k cold write.
  let firstSystemIdx = -1
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].role === 'system') {
      firstSystemIdx = i
      break
    }
  }
  // BP4 + HEAD: last two user messages. Found bottom-up; we need the
  // last user index anyway for the tool-block check below.
  const userIndices: number[] = []
  for (let i = messages.length - 1; i >= 0 && userIndices.length < 2; i -= 1) {
    if (messages[i].role === 'user') {
      userIndices.push(i)
    }
  }
  // Tool-iteration handling: if there are tool_use / tool_result blocks
  // *after* the last user message, mark BP1 (system) + the last user
  // message — see the branch below for the full rationale.
  //
  // HISTORY (why this used to be "only mark BP1"): an earlier version
  // stripped tool iterations down to BP1 only, after observing
  // cached_tokens=0 + a wasteful ~77k cache write on tool turns. The
  // conclusion at the time ("Anthropic doesn't cache during tool use,
  // so marking HEAD just burns a 2x write") was an OVER-correction: it
  // conflated "mark the last user message" (whose prefix ends BEFORE
  // the tool blocks) with "mark a position that pulls the tool blocks
  // into the cached prefix" (which is what actually caused the $2
  // waste). Marking the last user message reuses the prefix already
  // written when that message was HEAD — a read, not a write. Per
  // Anthropic docs (cache_control is valid on tool_result; walk-up has
  // a 20-block window; our MAX_TOOL_ITERATIONS=4 stays well under it)
  // the history cache hits cleanly. The old behavior silently re-read
  // tens of thousands of history tokens at full price on every tool
  // turn (search_memory fires almost every turn → main cost sink).
  //
  // Detection is structural — we look for tool_use / tool_result in
  // messages after the last user message — not based on a caller-
  // provided iteration counter. The earlier iteration-based check
  // missed the MAX_TOOL_ITERATIONS finalizer call site (App.tsx:2168)
  // which legitimately has tool blocks but isn't inside the loop, and
  // future code paths that load a tool-mid-flow session from storage
  // would have hit the same trap.
  const lastUserIdx = userIndices[0] ?? -1
  let hasToolBlocksAfterLastUser = false
  for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
    const m = messages[i]
    if (m.role === 'tool') {
      hasToolBlocksAfterLastUser = true
      break
    }
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      hasToolBlocksAfterLastUser = true
      break
    }
    if (Array.isArray(m.content)) {
      if ((m.content as Array<{ type?: string }>).some((b) => b?.type === 'tool_result')) {
        hasToolBlocksAfterLastUser = true
        break
      }
    }
  }
  if (hasToolBlocksAfterLastUser) {
    if (firstSystemIdx === -1) return messages
    // Mark BP1 (system) + the last user message.
    // The cache prefix ends at the user message — before any tool blocks —
    // so it IS reusable by the next turn's BP4 walk-up (within the 20-block
    // window per Anthropic docs). We deliberately skip marking the
    // tool_result itself: that would extend the cache prefix to include
    // transient tool blocks that won't appear at the start of any future
    // request, wasting 2× write cost for zero future reads.
    const toolIterTargets = new Set<number>()
    if (firstSystemIdx >= 0) toolIterTargets.add(firstSystemIdx)
    if (lastUserIdx >= 0) toolIterTargets.add(lastUserIdx)
    return messages.map((msg, idx) => {
      if (!toolIterTargets.has(idx)) return msg
      if (msg.role === 'user') return markUserMessageForCaching(msg, marker)
      if (msg.role === 'system') return markSystemMessageForCaching(msg, marker)
      return msg
    })
  }
  if (userIndices.length === 0 && firstSystemIdx === -1) return messages
  // HEAD = last user message (userIndices[0]). If HEAD contains an image block,
  // skip caching it: the image bytes will be replaced by a text caption on the
  // very next turn, invalidating the cached prefix and forcing a full cold write.
  // By leaving HEAD un-cached, the next turn's BP4 walk-up finds the previous
  // BP4 still in cache and only needs to write a small extension (caption text +
  // new HEAD), instead of rewriting the entire ~31k token context.
  const headIdx = userIndices[0] ?? -1
  const headHasImage =
    headIdx >= 0 &&
    Array.isArray(messages[headIdx]?.content) &&
    (messages[headIdx].content as Array<{ type?: string }>).some(
      (b) => b?.type === 'image_url' || b?.type === 'image',
    )
  const targets = new Set<number>(headHasImage ? userIndices.slice(1) : userIndices)
  if (firstSystemIdx >= 0) targets.add(firstSystemIdx)
  return messages.map((msg, idx) => {
    if (!targets.has(idx)) return msg
    if (msg.role === 'user') return markUserMessageForCaching(msg, marker)
    if (msg.role === 'system') return markSystemMessageForCaching(msg, marker)
    return msg
  })
}

const CACHE_CONTROL_MARKER = { type: 'ephemeral' as const, ttl: '1h' as const }

// cache_control sits on a content block (Anthropic requires array-form
// content for the marker — top-level message cache_control doesn't pass
// through OR cleanly). Shared between markUserMessageForCaching and
// markSystemMessageForCaching to avoid drift; returns the new block
// array with cache_control attached to the last text block, or null
// if no text block exists. Caller decides whether to append an empty
// text-block anchor as fallback.
const attachCacheControlToLastTextBlock = <T extends { type: string; text?: string; cache_control?: CacheControlMarker }>(
  blocks: readonly T[],
  marker: CacheControlMarker = CACHE_CONTROL_MARKER,
): T[] | null => {
  const out = [...blocks]
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i].type === 'text') {
      out[i] = { ...out[i], cache_control: marker }
      return out
    }
  }
  return null
}

const markSystemMessageForCaching = (
  msg: ChatRequestMessage,
  marker: CacheControlMarker = CACHE_CONTROL_MARKER,
): ChatRequestMessage => {
  if (msg.role !== 'system') return msg
  if (typeof msg.content === 'string') {
    return {
      ...msg,
      content: [{ type: 'text', text: msg.content, cache_control: marker }],
    }
  }
  const marked = attachCacheControlToLastTextBlock(msg.content, marker)
  return marked ? { ...msg, content: marked } : msg
}

const markUserMessageForCaching = (
  msg: ChatRequestMessage,
  marker: CacheControlMarker = CACHE_CONTROL_MARKER,
): ChatRequestMessage => {
  if (msg.role !== 'user') return msg
  if (typeof msg.content === 'string') {
    return {
      ...msg,
      content: [{ type: 'text', text: msg.content, cache_control: marker }],
    }
  }
  const marked = attachCacheControlToLastTextBlock(msg.content, marker)
  if (marked) return { ...msg, content: marked }
  // 图片-only 消息(没有 text 块):以前往 content 追加一个**空 text 块**当
  // 锚点挂 cache_control——但 a 社文档明确「Empty text blocks cannot be
  // cached」,这个 marker 一直被静默丢弃(锚点从没生效),还平白多塞一个空
  // 块(部分后端会因「text 块不能为空」直接 400)。图片块本身是可缓存的,但
  // 历史图片下一轮就会被换成文字 caption、缓存必然失效,在图片块上打点是浪费
  // (这也是 applyClaudeCaching 里 headHasImage 直接跳过 HEAD 的原因)。所以
  // 正确做法是**这条不打点**,把断点让给能稳定命中的 text 消息。
  return msg
}


export const isToolCapableModel = (model: string) =>
  /claude|anthropic|gemini|gpt-4|gpt-5|openai\//i.test(model)

export const isClaudeModel = (model: string) => /claude|anthropic/i.test(model)

// Models whose relay route can't take the native thinking param (`reasoning`).
// opus-5 / opus-5-5 via the current 中转 400s / hangs the whole request when
// `reasoning` is sent, so the chat only replies with thinking OFF. We skip the
// native param for these and rely on the hand-written <thinking> tag path
// (THINKING_OUTPUT_REMINDER + the stream parser) instead — that still gives a
// folded thinking chain without breaking the reply. Add ids here if a new
// model shows the same "must turn thinking off to get a reply" symptom.
const NO_NATIVE_THINKING = /opus-5/i
export const supportsNativeThinking = (model: string) =>
  isClaudeModel(model) && !NO_NATIVE_THINKING.test(model)


type ChatRequestOptions = {
  effectiveModel: string
  sessionId: string
  cachedMessages: ChatRequestMessage[]
  paramsSnapshot: { temperature: number; top_p: number; max_tokens: number }
  isFirstMessageInSession: boolean
  userId?: string
  toolsEnabled: boolean
  cloudToolsEnabled: boolean
  reasoningEnabled: boolean
  geminiNative: boolean
  activeSettings: UserSettings
  iteration: number
  maxToolIterations: number
}

export async function buildChatRequest({
  effectiveModel, sessionId, cachedMessages, paramsSnapshot, isFirstMessageInSession,
  userId, toolsEnabled, cloudToolsEnabled, reasoningEnabled, geminiNative, activeSettings, iteration, maxToolIterations,
}: ChatRequestOptions) {
  const requestBody: Record<string, unknown> = {
    model: effectiveModel,
    modelId: effectiveModel,
    module: 'chitchat',
    conversationId: sessionId,
    messages: cachedMessages,
    temperature: paramsSnapshot.temperature,
    top_p: paramsSnapshot.top_p,
    max_tokens: paramsSnapshot.max_tokens,
    stream: true,
    usage: { include: true },
    isFirstMessage: isFirstMessageInSession,
  }
  // Per-message cache_control breakpoints (BP1 + BP4 + HEAD)
  // are placed inside cachedMessages by applyClaudeCaching above.
  // Here we add the provider-level routing hints that make those
  // markers actually land cache hits.
  //
  // `user` field — sticky-route this user's requests to the same
  // upstream backend node. Required for cache reads to land on
  // the node that did the previous write. Anthropic native (via
  // our msuicode adapter) maps this to metadata.user_id; OR
  // ignores it for its own routing (which is hash-based on the
  // system + first message), but it's harmless there.
  //
  // OR-specific: pin to Anthropic direct (skip Bedrock / Vertex),
  // since per-message cache_control only works on the native
  // Anthropic upstream. 1h TTL: writes 2x, reads 0.1x.
  if (isClaudeModel(effectiveModel)) {
    if (userId) {
      requestBody.user = userId
    }
    if (getActiveProvider() === 'openrouter') {
      requestBody.provider = {
        order: ['Anthropic'],
        allow_fallbacks: false,
      }
    }
  }
  if (cloudToolsEnabled) {
    requestBody.tools = [
      TOOL_WRITE_CHAT_FILE,
      TOOL_MANAGE_CHECKLIST,
      TOOL_SEARCH_MEMORY,
      TOOL_MEMORY_BOOKMARK,
      TOOL_SEARCH_CHAT_HISTORY,
      TOOL_SEARCH_HANDOFF,
      TOOL_WEB_SEARCH,
      TOOL_WEB_FETCH,
      TOOL_READ_REPO_FILE,
      TOOL_SEARCH_REPO_CODE,
      TOOL_ADD_MEMORY,
      TOOL_MANAGE_MEMORY,
      TOOL_LIST_MEMORIES,
      TOOL_GARDEN_MEMORIES,
      TOOL_CHECK_MEMORY_HEALTH,
      TOOL_GET_HEALTH_STATUS,
      TOOL_WRITE_DIARY,
      TOOL_WRITE_LETTER,
      TOOL_ADD_TIMELINE,
      TOOL_LOG_PERIOD,
      TOOL_DELETE_PERIOD,
      TOOL_LOG_HEALTH,
      TOOL_RUN_CODE,
      ...(supabase ? [TOOL_SEARCH_STICKERS, TOOL_POST_MOMENT, TOOL_BROWSE_MOMENTS, TOOL_REPLY_MOMENT, TOOL_SAVE_TO_ALBUM, TOOL_BROWSE_ALBUM, TOOL_LIST_PHOTOS, TOOL_SCHEDULE_CALL, TOOL_TIDY_IMAGES, TOOL_SAVE_TOY, TOOL_WRITE_ESSAY, TOOL_READ_ESSAYS, TOOL_SET_ESSAY_LOCK, TOOL_SEARCH_4O_ARCHIVE] : []),
      ...(Capacitor.getPlatform() !== 'web' ? [TOOL_GET_DEVICE_STATE, TOOL_SCHEDULE_PROACTIVE, TOOL_PLAY_MUSIC, TOOL_CONTROL_MEDIA, TOOL_GET_NOW_PLAYING] : []),
      ...(isPiReviewEnabled() ? [TOOL_PI_REVIEW] : []),
      ...(isVpsConfigured() ? [TOOL_VPS_BROWSE, TOOL_VPS_STATUS, TOOL_VPS_EXEC_SQL, TOOL_VPS_FILE_READ, TOOL_VPS_GIT_STATUS, TOOL_VPS_FILE_WRITE, TOOL_VPS_EXEC, TOOL_VPS_SERVICE_RESTART, TOOL_VPS_EXEC_ASYNC, TOOL_VPS_TASK_STATUS, TOOL_VPS_TASK_KILL, TOOL_VPS_LLM_CALL, TOOL_VPS_SCHEDULE_CREATE, TOOL_VPS_SCHEDULE_LIST, TOOL_VPS_SCHEDULE_DELETE, TOOL_VPS_NOTIFY, TOOL_VPS_JOURNAL_WRITE, TOOL_VPS_JOURNAL_READ, TOOL_VPS_CODE_SEARCH, TOOL_VPS_CODE_FIND, TOOL_VPS_CODE_EDIT, TOOL_CURWE_LIST_TOOLS, TOOL_CURWE_TOOL] : []),
    ]
    // Merge in tools from the VPS's configured MCP servers (fetched
    // live from each server's tools/list, cached ~60s).
    if (isVpsConfigured()) {
      const mcpTools = await getMcpToolsCached()
      if (mcpTools.length) (requestBody.tools as unknown[]).push(...mcpTools)
    }
  } else if (toolsEnabled) {
    requestBody.tools = [TOOL_WRITE_CHAT_FILE, TOOL_MANAGE_CHECKLIST]
  }
  if (toolsEnabled) requestBody.tool_choice = 'auto'
  // Keep thinking ON for ALL iterations (not just iteration 1).
  //
  // Why: thinking ON vs OFF shifts the Anthropic cache key by exactly
  // 22 tokens (measured 2026-06-17: thinking-ON chat = 65931,
  // thinking-OFF ping = 65909 — disjoint entries). Iteration 2+
  // with thinking OFF therefore ALWAYS cold-writes its own separate
  // chain (~¥1.43 per tool exchange) instead of reading iteration 1's
  // cache. Keeping thinking ON for all iterations makes the cache key
  // identical across the tool loop: iteration 2+ reads from iteration
  // 1's cache (¥0.01 cache-read) + outputs ≤ budget thinking tokens.
  //
  // Cost: 2000-token budget for a "look at tool result, decide what
  // to do next" turn is a ceiling, not a target. The model typically
  // emits far fewer thinking tokens for these simple continuations
  // (~100–400). Even at worst case (2000 tokens) the per-iteration
  // cost (~¥0.10) is far below the cold-write cost (~¥1.43) it
  // replaces. Quality also improves: intermediate tool-decision turns
  // and the final reply both now get extended reasoning.
  // 固定 2000 思考预算（2026-07-22 删掉 Claude 深度思考档）：实测把
  // 预算顶到 12000 会让带工具的轮次滚雪球式放大思考、且改预算破坏缓存
  // key——单条 prompt 从 30k 全命中涨到 67k 半价重付。日常聊天不需要
  // 深想，2000 足够，缓存也稳。chatHighReasoningEnabled 只保留给非
  // Claude 模型（effort:high），不再影响 Claude。
  const toolThinkingBudget = 2000
  const thinkingActive =
    reasoningEnabled &&
    !activeSettings.manualThinkingOnly &&
    !geminiNative && supportsNativeThinking(effectiveModel)
  if (geminiNative) {
    if (reasoningEnabled && !activeSettings.manualThinkingOnly) requestBody.reasoning = { includeThoughts: true }
  } else if (thinkingActive) {
    requestBody.reasoning = { max_tokens: toolThinkingBudget }
    const currentMaxTokens =
      typeof requestBody.max_tokens === 'number' ? requestBody.max_tokens : 0
    requestBody.max_tokens = Math.max(currentMaxTokens, toolThinkingBudget + 1024)
    delete requestBody.temperature
    delete requestBody.top_p
  } else if (
    reasoningEnabled &&
    !activeSettings.manualThinkingOnly &&
    activeSettings.chatHighReasoningEnabled &&
    iteration === 1 &&
    !NO_NATIVE_THINKING.test(effectiveModel)
  ) {
    // NO_NATIVE_THINKING models get no `reasoning` param at all — not
    // even effort:'high' — since that's what breaks their reply.
    requestBody.reasoning = { effort: 'high' }
  }

  // Tool-selection iterations (2-3) only need to output a short
  // function-call JSON blob — cap tokens to avoid verbose preambles.
  // Iteration 4 keeps full tokens (last loop pass, likely final reply).
  // The force-final-text path below always restores paramsSnapshot.max_tokens.
  //
  // When thinking is active the cap MUST stay above the thinking
  // budget: extended thinking requires max_tokens > budget_tokens.
  // Capping to 512 with a 2000-token budget would 400 the request —
  // or make OR silently drop thinking, which flips the cache key back
  // to thinking-off and re-introduces the exact cold write the
  // all-iterations-thinking fix above just removed. So cap to
  // budget + 512 when thinking is on.
  if (iteration > 1 && iteration < maxToolIterations) {
    // Was 512 — fine for "pick a tool" JSON, but FATAL for code tools:
    // vps_file_write / vps_code_edit carry the whole file/patch INSIDE
    // the tool-call arguments, so a file over ~512 tokens got cut off
    // mid-code (the "跑代码总是截断" bug). Raise to a code-safe cap so
    // the tool_use JSON isn't truncated, while still saving vs full
    // max_tokens for the common short-tool case.
    const TOOL_ITER_OUTPUT_CAP = 8192
    const outputCap = thinkingActive ? toolThinkingBudget + TOOL_ITER_OUTPUT_CAP : TOOL_ITER_OUTPUT_CAP
    requestBody.max_tokens = Math.min(
      typeof requestBody.max_tokens === 'number' ? requestBody.max_tokens : outputCap,
      outputCap,
    )
  }
  return requestBody
}
