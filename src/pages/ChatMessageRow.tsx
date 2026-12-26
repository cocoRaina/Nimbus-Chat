import { memo, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { fileByteLength, fileOnlyMessage } from '../chat/chatFiles'
import { saveChatFile } from '../native/chatFileSave'
import type { ChatFile, ChatMessage } from '../types'
import MarkdownRenderer from '../components/MarkdownRenderer'
import VoiceBubble from '../components/VoiceBubble'
import VoiceRecordBubble from '../components/VoiceRecordBubble'
import { findSticker } from '../storage/stickers'
import { extractReaction, stripReactionTokens, isUserReactionMessage } from '../storage/reactions'
import ReasoningPanel from '../components/ReasoningPanel'
import { ToolChain } from '../components/ToolCallCard'
import type { ToolCallRecord } from '../components/ToolCallCard'
import { extractDialRequest, extractDndMarker, isCallEventMessage, sanitizeForSpeech, stripCallMarkers } from '../storage/callConfig'

const attachmentIconPaths = {
  camera: 'M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z M15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
  gallery: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M4 16l5-5 4 4 3-3 4 4 M16.5 8h.01',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6',
} as const

export function AttachmentGlyph({ name }: { name: keyof typeof attachmentIconPaths }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={attachmentIconPaths[name]} />
    </svg>
  )
}

function ChatFileCard({ file }: { file: ChatFile }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setError('')
    setSaving(true)
    try {
      await saveChatFile(file)
    } catch {
      setError('文件保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="chat-file-card">
      <button
        type="button"
        className="chat-file-card__download"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => void save()}
        disabled={saving}
        aria-label={`保存 ${file.name}`}
      >
        <AttachmentGlyph name="file" />
        <span className="chat-file-card__copy">
          <strong>{file.name}</strong>
          <small>{fileByteLength(file.content).toLocaleString()} B</small>
        </span>
        <span>{saving ? '保存中…' : '保存'}</span>
      </button>
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

// Split an assistant message into multiple "WeChat-style" bubbles ONLY when
// Claude explicitly emits the [NEXT] marker. Paragraph breaks inside the
// reply stay as paragraphs within a single bubble — same behaviour as the
// Claude desktop/web app: long replies = one long bubble, short replies =
// one short bubble. If you want a multi-bubble feel, instruct Claude to
// drop [NEXT] between bubbles (case-insensitive).
// 引用回复：发送时把被引用的消息按 `> 每行` 前缀进正文（让 AI 也看到
// 上下文），正文再跟在空行之后。渲染时把开头这段 `> …` 拆出来，做成好看的
// 引用卡片，而不是让 `>` 裸露成文字。
const extractLeadingQuote = (text: string): { quote: string; body: string } | null => {
  if (!text.startsWith('>')) return null
  const lines = text.split('\n')
  const q: string[] = []
  let i = 0
  for (; i < lines.length; i++) {
    if (lines[i].startsWith('> ')) q.push(lines[i].slice(2))
    else if (lines[i].startsWith('>')) q.push(lines[i].slice(1))
    else break
  }
  if (q.length === 0) return null
  while (i < lines.length && lines[i].trim() === '') i++ // 跳过空行分隔
  return { quote: q.join('\n').trim(), body: lines.slice(i).join('\n') }
}

const splitAssistantContent = (content: string): string[] =>
  content
    .split(/\[NEXT\]/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

// Split an assistant reply into ordered text / voice segments. The model
// wraps spoken content in [voice]…[/voice]; those become WeChat-style voice
// bars (see VoiceBubble). Everything else is normal text, still subject to
// [NEXT] bubble splitting.
type MsgSegment = { type: 'text' | 'voice' | 'sticker'; text: string }

// Extract [sticker:名字] markers from a text chunk → sticker segments. Applies
// to both user and assistant messages (shared sticker set). `text` of a
// sticker segment is the sticker NAME.
const splitStickerSegments = (text: string): MsgSegment[] => {
  const re = /\[sticker:([^\]\n]{1,40})\]/gi
  if (!re.test(text)) return [{ type: 'text', text }]
  re.lastIndex = 0
  const out: MsgSegment[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(last, m.index)
    if (before.trim()) out.push({ type: 'text', text: before })
    out.push({ type: 'sticker', text: m[1].trim() })
    last = re.lastIndex
  }
  const tail = text.slice(last)
  if (tail.trim()) out.push({ type: 'text', text: tail })
  return out.length > 0 ? out : [{ type: 'text', text }]
}
const splitAssistantSegments = (content: string): MsgSegment[] => {
  const segs: MsgSegment[] = []
  const re = /\[voice\]([\s\S]*?)\[\/voice\]/gi
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    for (const t of splitAssistantContent(content.slice(last, m.index))) {
      if (t.trim()) segs.push({ type: 'text', text: t })
    }
    const vt = m[1].trim()
    if (vt) segs.push({ type: 'voice', text: vt })
    last = re.lastIndex
  }
  for (const t of splitAssistantContent(content.slice(last))) {
    if (t.trim()) segs.push({ type: 'text', text: t })
  }
  if (segs.length > 0) return segs
  // A message that contains nothing but [NEXT] markers (stored as a standalone
  // DB row) should be invisible rather than rendering "[NEXT]" as text. Require
  // at least one actual [NEXT] — an EMPTY string must NOT match here, or an
  // empty/streaming/tool-only assistant turn would get hidden entirely.
  if (/^\s*(\[NEXT\]\s*)+$/i.test(content)) return []
  return [{ type: 'text', text: content }]
}

// Memoised single-message renderer. The chat history can be hundreds of
// messages; without this, every keystroke in the composer re-runs the
// map over all of them. With stable handler refs from the parent, memo
// bails for every unaffected row.
type MessageRowProps = {
  message: ChatMessage
  groupWithPrevious: boolean
  avatar: string | null
  avatarLabel: string
  // Telegram 式表情回应：挂在这条（user）消息气泡上的 emoji，由 ChatPage 从
  // 后续 assistant 消息的 [react:…] 令牌归属而来。
  reaction?: string
  // 发送状态（仅最新一条 user 消息）：写云端期间显示转动的小时钟；
  // 落库后不再显示任何标记（✓✓ 已按用户要求移除）。
  tick?: 'sending' | 'failed' | 'sent' | 'accepted'
  onStartLongPress: (event: ReactPointerEvent<HTMLDivElement>, messageId: string) => void
  onCancelLongPress: () => void
  onContextMenuOpen: (event: ReactMouseEvent<HTMLDivElement>, messageId: string) => void
  // 📞 通话中的小机回复：整条当语音条渲染（通话里本来就是说出来的），
  // 而不是露出 [sighs] 这些标签的文字气泡。
  isCallTurn?: boolean
}

// 发送中的小时钟：两根指针绕表心转（SMIL，旋转中心写死 12,12，不依赖
// transform-box）。转 sent 后同位换成 ✓✓（Tidal Echo 的做法）。
const SendingClock = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.2" />
    <line x1="12" y1="12" x2="12" y2="7">
      <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.7s" repeatCount="indefinite" />
    </line>
    <line x1="12" y1="12" x2="15.2" y2="12">
      <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="2.1s" repeatCount="indefinite" />
    </line>
  </svg>
)

export const MessageRow = memo(function MessageRow({
  message,
  groupWithPrevious,
  avatar,
  avatarLabel,
  reaction,
  tick,
  onStartLongPress,
  onCancelLongPress,
  onContextMenuOpen,
  isCallTurn,
}: MessageRowProps) {
  // 用户的表情回应消息（`[react:…] 「摘录」`）不渲染成气泡——emoji 已经以
  // 角标贴在目标 assistant 气泡上（见 ChatPage reactionByMessageId）。
  if (message.role === 'user' && isUserReactionMessage(message.content)) return null
  // 📞 通话事件行（未接/拒接/已接通/通话记录）：居中小灰条，不是用户气泡。
  if (message.role === 'user' && isCallEventMessage(message.content)) {
    return (
      <div className="call-event">
        <span>{message.content}</span>
      </div>
    )
  }
  const reasoningText =
    message.meta?.reasoning_text?.trim() ?? message.meta?.reasoning?.trim()
  // 📞 通话标记（[call:理由] / [hangup] / [dnd:…]）从正文剥掉；拨号和勿扰
  // 切换在气泡下方留一个小注，标记本体只给通话系统消费。
  const dialReason = message.role === 'assistant' ? extractDialRequest(message.content) : null
  const dndMark = message.role === 'assistant' ? extractDndMarker(message.content) : null
  // [react:…] 令牌原样存在 assistant content 里（模型重放历史能看到自己
  // 上轮的回应），但绝不作为文字渲染——emoji 以角标形式贴在目标 user 气泡上。
  // react-only 回复剥掉令牌后为空 → 整行隐藏：AI 这轮选择了不开口。
  const assistantText =
    message.role === 'assistant'
      ? stripCallMarkers(stripReactionTokens(message.content))
      : message.content
  // 📞 通话中的小机回复：整条清洗成"说出口的话"，当一条语音条渲染（复用
  // [voice] 语音条那套），而不是露标签的文字气泡。TTS 没配时 VoiceBubble
  // 自动降级回文字。
  const callSpoken =
    message.role === 'assistant' && isCallTurn ? sanitizeForSpeech(message.content) : ''
  const segments: MsgSegment[] = (
    message.role === 'assistant'
      ? callSpoken
        ? [{ type: 'voice' as const, text: callSpoken }]
        : assistantText.trim()
          ? splitAssistantSegments(assistantText)
          : []
      : [{ type: 'text' as const, text: message.content }]
  ).flatMap((seg) => (seg.type === 'text' ? splitStickerSegments(seg.text) : [seg]))
  const attachments = message.meta?.attachments ?? []
  const images = attachments.filter((attachment) => attachment.type === 'image')
  const recordings = attachments.filter((attachment) => attachment.type === 'voice')
  const files = attachments.filter((attachment) => attachment.type === 'file')
  const isFileOnly = files.length > 0 && (!message.content.trim() || message.content === fileOnlyMessage)
  const isImageOnly = images.length > 0 && recordings.length === 0 &&
    (!message.content.trim() || (message.role === 'user' && message.content.trim() === '（已附图）'))
  const displaySegments = [
    ...(images.length ? [{ type: 'images' as const, text: '' }] : []),
    ...(files.length ? [{ type: 'files' as const, text: '' }] : []),
    ...(isImageOnly || isFileOnly ? [] : segments),
  ]
  const isOut = message.role === 'user'
  // 只贴表情的 AI 回复（剥掉令牌后没正文、但确实带了 [react:…]）：整条彻底
  // 隐藏。emoji 已经贴到目标 user 气泡上了，这条不该再占任何空间——连它这轮
  // 的思考链空壳也一并藏掉，否则两条消息之间会撑出一片「✦ thinking」空白。
  if (
    message.role === 'assistant' &&
    !assistantText.trim() &&
    files.length === 0 &&
    !!extractReaction(message.content)
  ) {
    return null
  }
  // Only fully hide the row when there's genuinely nothing to show — i.e. a
  // standalone [NEXT] marker. If the turn still carries tool calls, reasoning,
  // or attachments, keep rendering so those aren't swallowed.
  const hasExtras =
    !!reasoningText ||
    (message.meta?.tool_calls?.length ?? 0) > 0 ||
    message.meta?.flow?.some((event) => event.type === 'thinking' && event.content.trim()) ||
    (message.meta?.attachments?.length ?? 0) > 0 ||
    !!dialReason ||
    !!dndMark
  if (segments.length === 0 && !hasExtras) return null
  return (
    <div
      className={`message ${isOut ? 'out' : 'in'} ${groupWithPrevious ? 'group-with-previous' : ''}`}
    >
      {/* Thinking chain + tool chain — rendered OUTSIDE the reply bubble, as a
          standalone section above it, so long agent runs get full width and the
          bubble holds only 小机's actual words. */}
      {message.role === 'assistant' && (() => {
        const flow = message.meta?.flow
        const toolCalls = (message.meta?.tool_calls as ToolCallRecord[] | undefined) ?? []
        // Aggregate ALL thinking into one "thinking" row, ALL tools into one
        // "tools" row — two quiet folds above the bubble, nothing else.
        const thinkingText = (flow && flow.length > 0)
          ? flow.filter((e) => e.type === 'thinking').map((e) => e.content).join('\n\n').trim()
          : (reasoningText || '')
        if (!thinkingText && toolCalls.length === 0) return null
        return (
          <div className="message-flow message-flow--outer">
            {thinkingText ? <ReasoningPanel reasoning={thinkingText} /> : null}
            {toolCalls.length > 0 ? <ToolChain calls={toolCalls} /> : null}
          </div>
        )
      })()}
      {displaySegments.map((seg, chunkIdx) => {
        const isFirst = chunkIdx === 0
        const isImageRow = seg.type === 'images'
        const isFileRow = seg.type === 'files'
        const attachmentRows = Number(images.length > 0) + Number(files.length > 0)
        const hasRecordings = chunkIdx === attachmentRows && recordings.length > 0
        const themedBubble = seg.type === 'text' || seg.type === 'voice' || hasRecordings
        const chunk = seg.text
        return (
          <div
            key={`${message.id}-${chunkIdx}`}
            className={`bubble ${displaySegments.length > 1 ? 'bubble-stacked' : ''} ${seg.type === 'sticker' ? 'is-sticker' : ''} ${isImageRow ? 'bubble-images' : ''} ${themedBubble ? 'theme-message-bubble' : ''}`}
            onPointerDown={(event) => onStartLongPress(event, message.id)}
            onPointerUp={onCancelLongPress}
            onPointerLeave={onCancelLongPress}
            onPointerCancel={onCancelLongPress}
            onPointerMove={onCancelLongPress}
            onContextMenu={(event) => onContextMenuOpen(event, message.id)}
          >
            {isFirst && (
              <span className="message-avatar" role="img" aria-label={avatarLabel}>
                {avatar ? <img src={avatar} alt="" loading="lazy" /> : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <circle cx="12" cy="8" r="3.4" />
                    <path d="M5 20v-1a7 7 0 0 1 14 0v1" strokeLinecap="round" />
                  </svg>
                )}
              </span>
            )}
            {isImageRow && <div className="message-image-list">
              {images.map((image, index) => (
                <a key={index} href={image.url} target="_blank" rel="noopener noreferrer"
                  className="message-attachment-image">
                  <img src={image.url} alt="附件图片" loading="lazy" />
                </a>
              ))}
            </div>}
            {isFileRow && files.map((file, index) => <ChatFileCard key={index} file={file} />)}
            {hasRecordings && <div className="message-attachments">
              {recordings.map((recording, index) => (
                <VoiceRecordBubble key={index} url={recording.url} duration={recording.duration}
                  transcription={recording.transcription} emotion={recording.emotion} waveform={recording.waveform} />
              ))}
            </div>}
            {isImageRow || isFileRow ? null : seg.type === 'sticker' ? (
              (() => {
                const st = findSticker(chunk)
                return st ? (
                  <img className="chat-sticker" src={st.dataUrl} alt={`[${chunk}]`} loading="lazy" />
                ) : (
                  <p className="sticker-missing">[贴纸:{chunk}]</p>
                )
              })()
            ) : seg.type === 'voice' ? (
              <VoiceBubble text={chunk} />
            ) : message.role === 'assistant' ? (
              <div className="assistant-markdown">
                <MarkdownRenderer
                  content={chunk}
                  artifactsLive={message.meta?.streaming !== true}
                />
              </div>
            ) : recordings.length > 0 ? null : (
              (() => {
                // 引用回复：内容开头的 `> …` 块渲染成 Telegram 式引用卡片
                // （左侧色条 + 淡底），下面才是正文，而不是裸露的 > 符号。
                const q = extractLeadingQuote(chunk)
                if (!q) return <p>{chunk}</p>
                return (
                  <>
                    <div className="msg-quote">{q.quote}</div>
                    {q.body.trim() ? <p>{q.body}</p> : null}
                  </>
                )
              })()
            )}
          </div>
        )
      })}
      {dialReason ? (
        <div className="call-note">📞 想给你打电话：{dialReason}</div>
      ) : null}
      {dndMark ? (
        <div className="call-note">{dndMark === 'on' ? '🔕 已开启勿扰' : '🔔 已关闭勿扰'}</div>
      ) : null}
      {reaction ? (
        <div className="bubble-reaction" aria-label={`表情回应 ${reaction}`}>
          {reaction}
        </div>
      ) : null}
      {tick === 'sending' ? (
        <span className="msg-tick sending" aria-label="发送中">
          <SendingClock />
        </span>
      ) : tick === 'sent' || tick === 'accepted' ? (
        <span className={'msg-tick ' + tick} role="img"
          aria-label={tick === 'accepted' ? '后台已接收这条消息，可以退出' : '消息已发出，尚未确认后台接手'}
          title={tick === 'accepted' ? '后台已接收这条消息，可以退出' : '消息已发出，尚未确认后台接手'}>
          <svg width="18" height="13" viewBox="0 0 20 14" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M1.5 7.5 5 11 13 3" />
            {tick === 'accepted' && <path d="M9.5 10 10.5 11 18.5 3" />}
          </svg>
        </span>
      ) : tick === 'failed' ? (
        <span className="msg-tick failed" aria-label="发送失败" style={{ color: '#e74c3c', fontSize: '0.7rem', opacity: 0.85 }}>
          ⚠ 发送失败
        </span>
      ) : null}
    </div>
  )
})

// Day/time separator shown above a message when there's a significant
// gap since the previous one. Centred and light, like WeChat.
const formatSeparatorTime = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const hhmm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (sameDay(d, now)) return hhmm
  if (sameDay(d, yesterday)) return `昨天 ${hhmm}`
  // Within the last week (2-6 days ago): show "星期X HH:MM", like WeChat.
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayGap = Math.round((startOfDay(now) - startOfDay(d)) / 86400000)
  if (dayGap >= 2 && dayGap <= 6) {
    return `星期${['日', '一', '二', '三', '四', '五', '六'][d.getDay()]} ${hhmm}`
  }
  // Within the same calendar year: show "M月D日 HH:MM". Otherwise prepend year.
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hhmm}`
}

export function getChatListPreview(message: ChatMessage): string | undefined {
  if (message.pending || message.meta?.streaming || isUserReactionMessage(message.content)) return
  const attachment = message.meta?.attachments?.[0]
  if (attachment) return attachment.type === 'file' ? attachment.name : attachment.type === 'image' ? '［图片］' : '［语音］'
  if (isCallEventMessage(message.content)) return '［通话］'
  const content = stripCallMarkers(stripReactionTokens(message.content))
    .replace(/<(?:think|thinking|reasoning)>[\s\S]*?(?:<\/(?:think|thinking|reasoning)>|$)/gi, '')
  const segment = splitAssistantSegments(content)
    .flatMap((entry) => entry.type === 'text' ? splitStickerSegments(entry.text) : [entry])[0]
  if (segment?.type === 'text') return segment.text.trim().replace(/\s+/g, ' ').slice(0, 100) || undefined
  if (segment) return segment.type === 'voice' ? '［语音］' : '［贴纸］'
}

export const TimeSeparator = memo(function TimeSeparator({ timestamp }: { timestamp: string }) {
  return <div className="time-separator">{formatSeparatorTime(timestamp)}</div>
})
