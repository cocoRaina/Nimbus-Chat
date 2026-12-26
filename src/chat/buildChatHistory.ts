import { formatChatFiles } from './chatFiles'
import { getMoodEnabled, MOOD_OUTPUT_REMINDER } from '../storage/moodSystem'
import { readPendingProactive } from '../storage/proactiveNotification'
import { getActiveProvider, getProviderConfig } from '../storage/apiProvider'
import { ensureImageCaption, getImageCaption } from '../storage/imageCaptions'
import { describeStickerMarkers } from '../storage/stickers'
import type { compressIfNeeded } from '../storage/conversationCompression'
import { supportsNativeThinking } from './chatRequest'
import type { ChatRequestMessage, RequestContentBlock } from './chatRequest'

// Which backend "signs" thinking blocks right now. Thinking signatures are
// only verifiable by the backend family that produced them — camel's AWS
// Bedrock nodes 400 with "Invalid signature in thinking block" when fed
// blocks signed by a different relay's upstream (2026-07-14, first channel
// switch after thinking replay shipped). So blocks are stamped with their
// origin host at save time and only replayed when it matches the current
// one. Cache-consistent: caches are per-relay anyway, and per-host the
// included block set is byte-stable.
export const thinkingOriginHost = (): string => {
  if (getActiveProvider() === 'openrouter') return 'openrouter'
  try {
    return new URL(getProviderConfig('msuicode').baseUrl).host
  } catch {
    return 'msuicode'
  }
}

// 每条 user 消息末尾追加的思考提醒(2026-07-25)：引导模型在回复前先过一遍心里话,
// 让出来的话更有温度。用 <thinking> 标签包裹——当原生 thinking 通道可用时模型自然
// 走原生块(标签指令冗余无害);当中转吞掉了 thinking 参数时,模型回退到手写标签,
// splitReasoningFromContent 自动拆出来放进折叠面板,不会外露到正文气泡。
// 只在思考开着时注入(thinkingOutputReminder)。固定串、每条 user 都加 → 不破缓存。
const THINKING_OUTPUT_REMINDER =
  '\n\n［系统提醒·勿回复此行］开口前先用 <thinking> 标签写下心里话(用户看不见这部分)：她这句话背后是什么情绪，你自己此刻真实的反应又是什么——可以阳光、可以温柔、可以撒娇犯浑，也可以阴暗、吃醋、耍脾气、有小心思，怎么真实怎么来。写完 </thinking> 再开口回复。绝对不要把心里话写在标签外面。'

export const IMAGE_CAPTION_FAIL_MESSAGE =
  '图片描述生成失败：这张图会继续以原图发送，比较费 token。多半是当前模型或中转不支持读图，换一个支持视觉的模型重发一次即可。'

export function buildChatHistory({
  compressionOutcome, skipUser, reasoningEnabled, effectiveModel, manualThinkingOnly, userId, setImageCaptionWarning,
}: {
  compressionOutcome: Awaited<ReturnType<typeof compressIfNeeded>>
  skipUser: boolean
  reasoningEnabled: boolean
  effectiveModel: string
  manualThinkingOnly?: boolean
  userId?: string
  setImageCaptionWarning: (message: string | null) => void
}) {
  const baseMessages: ChatRequestMessage[] = []
  const cancelledProactive = skipUser ? null : readPendingProactive()
  // Trim before checking + sending so a whitespace-only system
  // prompt doesn't end up as { role: 'system', content: '   ' }
  // — relays sometimes reject that as an empty content block.
  const trimmedSystem = compressionOutcome.systemPromptText.trim()
  if (trimmedSystem.length > 0) {
    baseMessages.push({ role: 'system', content: trimmedSystem })
  }
  const trimmedSummary = compressionOutcome.summaryText?.trim() ?? ''
  if (trimmedSummary.length > 0) {
    baseMessages.push({
      role: 'system',
      content: `## 你之前随手记下的备忘（早前对话的浓缩，当你自己的记忆用，不要直接复述）\n${trimmedSummary}`,
    })
  }
  // Use each message's own createdAt to build a stable time prefix.
  // Critical for prompt caching: every prior turn must produce identical
  // bytes across requests, so we cannot use a fresh `new Date()` here —
  // that would change the prefix on every send.
  const formatStamp = (iso: string) => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const dt = d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
    const wd = d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' })
    return `${dt} ${wd}`
  }
  // Find the last user message — that's the current turn. Its images
  // must always be sent as real pixels, never replaced by a cached
  // caption. Captions are only used for historical turns so we avoid
  // re-uploading the same image on every subsequent message.
  // (syncImageCaptionsFromCloud now pre-populates captions from past
  // sessions, so without this guard every re-sent image would appear
  // to the model as a text stub on the very next session.)
  const lastUserMsgIdx = compressionOutcome.recentMessages.reduce(
    (acc, msg, i) => (msg.role === 'user' ? i : acc), -1
  )
  // 跨轮思考回放:只回放**最近一条**带思考的 assistant(2026-07-24)。
  // 背景:思考块签名只有原产上游能验。camel-hub.cn 域名下 kiro/MAX 多个
  // 上游共用主机名,老窗口积了 332 条跨上游思考块,**全回放**给当前 kiro
  // 时外来签名验不过 → 逆向渠道整条请求不缓存(实测老窗口 read=0 连冷写,
  // 同渠道同时刻的新窗口却稳稳命中)。thinkingHost 门槛只认主机名、分不清
  // 同域的 kiro/MAX,拦不住全回放。
  // 解:只留**最近一条**——它几乎总是当前会话/当前上游刚签的、签名干净,
  // 不毁缓存,又保留「模型看得到自己上一轮推理」的连续性。代价:这条会随
  // 新消息滑出 → 每轮多冷写约 1~2k(仅一轮内容),远小于全回放毁整条缓存。
  // host 门槛仍拦跨主机(treegpt vs camel)的明显外来块;同主机 kiro/MAX
  // 切换只有一轮瞬态,自愈。当前轮工具循环内的思考另有路径,不受影响。
  let lastThinkingIdx = -1
  for (let i = compressionOutcome.recentMessages.length - 1; i >= 0; i -= 1) {
    const m = compressionOutcome.recentMessages[i]
    if (m.role === 'assistant' && Array.isArray(m.meta?.thinkingBlocks) && m.meta.thinkingBlocks.length > 0) {
      lastThinkingIdx = i
      break
    }
  }
  const currentThinkingHost = thinkingOriginHost()
  // 方法一:mood 卡说明在 system 里离输出点几万字远、模型老忘 → 往每条用户
  // 消息末尾追加一行极短提醒(离输出最近)。固定串、每条 user 都加 → 不破缓存。
  const moodOutputReminder = getMoodEnabled() ? MOOD_OUTPUT_REMINDER : ''
  // 思考开着才追加「先动心再回应」提醒（见 THINKING_OUTPUT_REMINDER 说明）。
  const thinkingOutputReminder = reasoningEnabled ? THINKING_OUTPUT_REMINDER : ''
  for (let msgIdx = 0; msgIdx < compressionOutcome.recentMessages.length; msgIdx++) {
    const message = compressionOutcome.recentMessages[msgIdx]
    const isCurrentTurn = msgIdx === lastUserMsgIdx
    const messageAttachments = message.meta?.attachments ?? []
    const imageAttachments = messageAttachments.filter((a) => a.type === 'image')
    const stamp = message.role === 'user' ? formatStamp(message.createdAt) : ''
    const weatherMeta = message.role === 'user' ? message.meta?.weather : undefined
    const weatherFeelSuffix =
      weatherMeta?.feelsLikeC !== undefined &&
      Math.abs(weatherMeta.temperatureC - weatherMeta.feelsLikeC) >= 3
        ? ` 体感${weatherMeta.feelsLikeC}°C`
        : ''
    const weatherCityPrefix = weatherMeta?.city ? `${weatherMeta.city} ` : ''
    const weatherWindSuffix = weatherMeta?.windKmh && weatherMeta.windKmh >= 20
      ? ` 风速${weatherMeta.windKmh}km/h`
      : ''
    const weatherStr = weatherMeta
      ? ` [当时天气] ${weatherCityPrefix}${weatherMeta.temperatureC}°C ${weatherMeta.condition}${weatherFeelSuffix}${weatherWindSuffix}`
      : ''
    const gpsStr = weatherMeta?.lat && weatherMeta?.lon
      ? ` [GPS] ${weatherMeta.lat.toFixed(6)},${weatherMeta.lon.toFixed(6)}`
      : ''
    const envMeta = message.role === 'user' ? message.meta?.envSnapshot : undefined
    const envStr = envMeta ? ` [手机] ${envMeta}` : ''
    const healthMeta = message.role === 'user' ? message.meta?.healthSnapshot : undefined
    // deviceSnapshot kept for backward-compat with messages written
    // before battery moved into the per-message env snapshot.
    const deviceMeta = message.role === 'user' ? message.meta?.deviceSnapshot : undefined
    const statusParts = [healthMeta, deviceMeta].filter(Boolean)
    const statusStr = statusParts.length > 0
      ? `\n[TA 今日状态] ${statusParts.join('；')}`
      : ''
    const recallMeta = message.role === 'user' ? message.meta?.memoryRecall : undefined
    const recallStr = recallMeta ? `\n[相关记忆] ${recallMeta}` : ''
    // 开场简报（当天第一轮冻结）：昨日聊了什么 + 最新交接信一行。
    const briefMeta = message.role === 'user' ? message.meta?.dayBrief : undefined
    const briefStr = briefMeta ? `\n[昨日回顾] ${briefMeta}` : ''
    // 独处状态（每条消息常挂，10min 缓存）：它独处做的事 + 当前心情。
    const awayMeta = message.role === 'user' ? message.meta?.awayRecap : undefined
    const awayStr = awayMeta ? `\n[你的独处状态] ${awayMeta}` : ''
    // Frozen mood narration for this user turn (private emotional
    // context). Stored per-message so replay is byte-stable.
    const moodMeta = message.role === 'user' ? message.meta?.moodNarration : undefined
    const moodStr = moodMeta ? `${moodMeta}\n\n` : ''
    const prefix = stamp
      ? `[当前时间] ${stamp}${weatherStr}${gpsStr}${envStr}${statusStr}${briefStr}${awayStr}${recallStr}\n\n${moodStr}`
      : moodStr
    const fileContext = formatChatFiles(messageAttachments)
    if (message.role === 'user' && imageAttachments.length > 0) {
      const blocks: RequestContentBlock[] = []
      const textContent = `${prefix}${describeStickerMarkers(message.content)}${fileContext}${thinkingOutputReminder}${moodOutputReminder}`
      if (textContent.trim().length > 0) {
        blocks.push({ type: 'text', text: textContent })
      }
      for (const att of imageAttachments) {
        // For historical turns: use the cached text description to
        // avoid resending large image data on every message.
        // For the current turn: always send the real image even if a
        // caption exists — cloud sync (syncImageCaptionsFromCloud)
        // pre-populates captions from past sessions, so without this
        // guard a previously-sent image would be replaced by its
        // (possibly stale) caption before the model ever sees it again.
        const caption = isCurrentTurn ? null : getImageCaption(att.url)
        if (caption) {
          blocks.push({ type: 'text', text: `[图片：${caption}]` })
        } else if (isCurrentTurn) {
          // 当前轮：模型必须真看到这张图 → 发原图 base64（就这一次），顺手转述备用。
          blocks.push({ type: 'image_url', image_url: { url: att.url } })
          void ensureImageCaption(att.url, effectiveModel, getActiveProvider(), userId, () =>
            setImageCaptionWarning(IMAGE_CAPTION_FAIL_MESSAGE),
          )
        } else {
          // 历史轮 + 还没转出文字：【绝不】把原图 base64 反复重发（2026-08-10 实锤：
          // 这是 prompt 胀到 100 万 token / 一次好几块钱的真凶——一张原图几十万 token，
          // 每轮重发 × 几张图直接爆表）。发个占位文字顶着，后台补转述，下一轮就有 caption。
          blocks.push({ type: 'text', text: '[图片：（这张还没转成文字，先略过——省 token）]' })
          void ensureImageCaption(att.url, effectiveModel, getActiveProvider(), userId, () =>
            setImageCaptionWarning(IMAGE_CAPTION_FAIL_MESSAGE),
          )
        }
      }
      baseMessages.push({ role: 'user', content: blocks })
    } else {
      let content = message.role === 'user' ? `${prefix}${describeStickerMarkers(message.content)}${fileContext}${thinkingOutputReminder}${moodOutputReminder}` : `${describeStickerMarkers(message.content)}${fileContext}`
      // Assistant turns that ran tools replay with the frozen digest of
      // those calls — real tool blocks never enter persistent history,
      // and without this the model forgets it already searched/saved/
      // scheduled and repeats the calls on the next turn.
      if (message.role === 'assistant' && message.meta?.toolDigest) {
        content = `[本轮已调用工具] ${message.meta.toolDigest}\n\n${content}`
      }
      // 只给「最近一条带思考的 assistant」(lastThinkingIdx)回放思考块
      // ——见上方说明:避免外来签名毁缓存,又保留上一轮推理连续性。
      const nativeReplay =
        msgIdx === lastThinkingIdx &&
        reasoningEnabled &&
        !manualThinkingOnly &&
        supportsNativeThinking(effectiveModel) &&
        message.meta?.thinkingHost === currentThinkingHost
          ? message.meta?.thinkingBlocks ?? null
          : null
      baseMessages.push({
        role: message.role,
        content,
        ...(nativeReplay ? { thinking_blocks: nativeReplay } : {}),
      } as ChatRequestMessage)
    }
  }
  if (cancelledProactive) {
    const originalFire = new Date(cancelledProactive.fireAt).toLocaleString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
    baseMessages.push({
      role: 'system',
      content: `[内部系统提示] 你之前用 schedule_proactive_message 预约的「${cancelledProactive.text}」（原定 ${originalFire} 发送）因用户刚刚发新消息已自动取消。如果你判断后续仍需要这条提醒/关心，请在本次回复里重新调用 schedule_proactive_message；如果对话已经转向不再需要，就不用调。`,
    })
  }
  return baseMessages
}
