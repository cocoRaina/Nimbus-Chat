import { ChatHeader } from './chat/ChatHeader'
import { StickerDialogs } from './chat/StickerDialogs'
import { SavedItemDialogs } from './chat/SavedItemDialogs'
import { StickerPanel } from './chat/StickerPanel'
import { AttachmentPanel } from './chat/AttachmentPanel'
import { CameraDialog } from './chat/CameraDialog'
import { MessageMenu } from './chat/MessageMenu'
import { useComposer } from './chat/useComposer'
import { useSavedItems } from './chat/useSavedItems'
import { useRecording } from './chat/useRecording'
import { useChatCall } from './chat/useChatCall'
import { useStickerLibrary } from './chat/useStickerLibrary'
import { useAttachments } from './chat/useAttachments'
import { useMessageMenu } from './chat/useMessageMenu'
import { useChatAppearance } from './chat/useChatAppearance'
import { useHeaderMenu } from './chat/useHeaderMenu'
import { useChatHistory } from './chat/useChatHistory'
import { getSavedChatDisplayLimit, useChatScroll } from '../chat/useChatScroll'
import { useSearchParams } from 'react-router-dom'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { useAppBack } from '../navigation/useAppBack'
import { Share } from '@capacitor/share'
import { Clipboard } from '@capacitor/clipboard'
import { Network } from '@capacitor/network'
import { getAssistantName, setAssistantName } from '../storage/assistantPersona'
import MoodOverlay from '../components/MoodOverlay'
import { chatFileAccept } from '../chat/chatFiles'
import type { ChatMessage, ChatSession, MessageAttachment } from '../types'
import type { SessionHistoryCursor } from '../storage/supabaseSync'
import ConfirmDialog from '../components/ConfirmDialog'
import { type RemotePackMap } from '../storage/stickers'
import { extractReaction, stripReactionTokens, isUserReactionMessage } from '../storage/reactions'
import { WALLPAPERS } from '../storage/chatFeel'
import CallOverlay from '../components/CallOverlay'
import { isCallEventMessage } from '../storage/callConfig'
import { AttachmentGlyph, MessageRow, TimeSeparator } from './ChatMessageRow'
export { getChatListPreview } from './ChatMessageRow'

import './ChatPage.css'

import { buzz } from './chat/buzz'

export type ChatPageProps = {
  session: ChatSession
  messages: ChatMessage[]
  onLoadHistory?: (
    before: SessionHistoryCursor | null,
    signal: AbortSignal
  ) => Promise<SessionHistoryCursor | null>
  onOpenDrawer: () => void
  onSendMessage: (
    text: string,
    options?: {
      attachments?: MessageAttachment[]
      voiceEmotion?: string
      // 📞 通话（callhome）：callMode 标记这句是电话里说的；silent 只落库不触发
      // 回复；tones = 语调标签（轻声/停顿多/语速慢），拼进语气标注
      callMode?: boolean
      silent?: boolean
      tones?: string[]
    }
  ) => Promise<void>
  onDeleteMessage: (messageId: string) => void | Promise<void>
  onRegenerate: (assistantMessageId: string) => void | Promise<void>
  onEditUserMessage: (userMessageId: string, newContent: string) => Promise<boolean>
  // Telegram 式双向表情回应：用户长按 AI 消息 → 快捷 emoji 行 → 贴/换/撤回应。
  onReactToMessage: (messageId: string, emoji: string) => void | Promise<void>
  isStreaming: boolean
  onStopStreaming: () => void
  acceptedMessageIds: ReadonlySet<string>
  backgroundJobText?: string
  onStopBackgroundReply?: () => void
  // 连发：用户在输入框打字时调用，用来推后「自动回复」定时器，避免还在
  // 打下一条时 AI 就抢着回复（见 App.tsx queueUserMessage）。
  onComposerActivity?: () => void
  enabledModels: string[]
  defaultModel: string
  onSelectModel: (model: string | null) => void
  defaultReasoning: boolean
  highReasoningEnabled: boolean
  manualThinkingOnly: boolean
  onToggleManualThinking: (value: boolean) => void
  onSelectReasoning: (reasoning: boolean | null) => void
  onManualCompress: () => Promise<{ ok: boolean; message: string }>
  onClearCompression: () => Promise<{ ok: boolean; message: string }>
  // Real context fill for the active session: last turn's server prompt_tokens
  // (current) vs the auto-compression trigger (trigger). Drives the capacity
  // bar under the manual-compress button. current=0 until the first reply lands.
  contextUsage?: { current: number; trigger: number }
  keepaliveEnabled: boolean
  onToggleKeepalive: () => void
  user: User | null
  toolStatus?: string
  autonomousBusy?: boolean
  remoteStickerPacks?: RemotePackMap
  // Batch sticker import: refresh App's remote pack cache after upload/delete.
  onRefreshStickers?: () => Promise<void>
  shareDraft?: string
  onConsumeShare?: () => void
}

const ChatPage = ({
  session,
  messages,
  onLoadHistory,
  onOpenDrawer,
  onSendMessage,
  onDeleteMessage,
  onRegenerate,
  onEditUserMessage,
  onReactToMessage,
  isStreaming,
  onStopStreaming,
  acceptedMessageIds,
  backgroundJobText,
  onStopBackgroundReply,
  onComposerActivity,
  enabledModels,
  defaultModel,
  onSelectModel,
  defaultReasoning,
  highReasoningEnabled,
  manualThinkingOnly,
  onToggleManualThinking,
  onSelectReasoning,
  onManualCompress,
  onClearCompression,
  contextUsage,
  keepaliveEnabled,
  onToggleKeepalive,
  toolStatus,
  autonomousBusy,
  remoteStickerPacks,
  onRefreshStickers,
  shareDraft,
  onConsumeShare,
  user,
}: ChatPageProps) => {
  const [moodOpen, setMoodOpen] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const messagesRef = useRef<HTMLElement | null>(null)
  const sessionOverride = session.overrideModel?.trim() || null
  const selectedModel = sessionOverride ?? defaultModel
  const menu = useMessageMenu()
  const { openActionsId, setOpenActionsId, cancelLongPress, startLongPress, handleContextMenuOpen } = menu
  const savedItems = useSavedItems({ user })
  // Native Network plugin → small "已离线" banner above the composer.
  // Defaulted to true; the effect below flips it false if we boot offline.
  const [online, setOnline] = useState(true)
  const headerMenu = useHeaderMenu()
  const { openHeaderMenu, setOpenHeaderMenu } = headerMenu
  // The "+" composer button used to be the model picker; per user
  // request it's now an attachment menu (拍照 / 从相册). State drives
  // the small popup that appears above the button.
  const [openAttachMenu, setOpenAttachMenu] = useState(false)
  // Read once on mount; the chat header reflects this for the title +
  // the proactive notification title. Renaming via the settings menu
  // updates both state and localStorage in one step.
  const [assistantName, setAssistantNameState] = useState<string>(() => getAssistantName())
  // Assistant avatar — pulled from the Claude / syzygy homepage where
  // the user can upload one. localStorage is read once; if it
  // changes mid-session (uploaded in another tab) the user can re-
  // enter chat to refresh.
  const assistantAvatar = useMemo(() => {
    if (typeof window === 'undefined') return null
    return window.localStorage.getItem('syzygy-homepage-avatar')
  }, [])
  const [myAvatar] = useState(() => window.localStorage.getItem('my-homepage-avatar'))
  const [pendingDelete, setPendingDelete] = useState<ChatMessage | null>(null)
  const [compressionDialog, setCompressionDialog] = useState<string | null>(null)
  const [uploadErrorDialog, setUploadErrorDialog] = useState(false)
  const [renameDialog, setRenameDialog] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const attachments = useAttachments({ setOpenAttachMenu, setUploadErrorDialog })
  const {
    pendingAttachments,
    uploading,
    fileError,
    fileInputRef,
    documentInputRef,
    cameraInputRef,
    handleFilePick,
    handleDocumentPick,
    removePendingAttachment,
  } = attachments
  const { draft, setDraft, quoted, setQuoted, editingMessageId, handleEdit, cancelEdit, submit } =
    useComposer({ user, session, shareDraft, onConsumeShare, onSendMessage, onEditUserMessage }, attachments)
  const stickerLibrary = useStickerLibrary({
    onSendMessage,
    remoteStickerPacks,
    onRefreshStickers,
    user,
    draft,
    setDraft,
    selectedModel,
  })
  const { showStickerTray, setShowStickerTray, stickerInputRef, handleImportSticker } = stickerLibrary
  // Lazy load: only render the last N messages on entry. The full
  // history is in the prop, but rendering 500+ bubbles + their
  // markdown was the source of the "进入会卡" the user reported.
  const PAGE_SIZE = 30
  const [displayLimit, setDisplayLimit] = useState(() => getSavedChatDisplayLimit(session.id) ?? PAGE_SIZE)
  // Close sticky overlays on Android hardware back button before navigating away.
  useEffect(() => {
    const handler = (e: Event) => {
      if (e.defaultPrevented) return
      if (openActionsId) {
        setOpenActionsId(null)
        e.preventDefault()
        return
      }
      if (openHeaderMenu) {
        setOpenHeaderMenu(false)
        e.preventDefault()
        return
      }
      if (showStickerTray) {
        setShowStickerTray(false)
        e.preventDefault()
        return
      }
      if (openAttachMenu) {
        setOpenAttachMenu(false)
        e.preventDefault()
        return
      }
    }
    window.addEventListener('nimbus:backbutton', handler)
    return () => window.removeEventListener('nimbus:backbutton', handler)
  }, [showStickerTray, openHeaderMenu, openActionsId, openAttachMenu])
  const [chatParams] = useSearchParams()
  const savedMessageId = chatParams.get('message')
  const scrolledToBookmark = useRef<string | null>(null)
  const [bookmarkNotice, setBookmarkNotice] = useState('')
  const [recallText, setRecallText] = useState('')
  useEffect(() => {
    if (!bookmarkNotice) return
    const timer = window.setTimeout(() => setBookmarkNotice(''), 3000)
    return () => window.clearTimeout(timer)
  }, [bookmarkNotice])
  useLayoutEffect(() => {
    if (!savedMessageId || scrolledToBookmark.current === savedMessageId) return
    const index = messages.findIndex((message) => message.id === savedMessageId)
    if (index < 0) return
    const required = messages.length - index
    if (required > displayLimit) {
      setDisplayLimit(required)
      return
    }
    const anchor = document.getElementById('chat-message-' + savedMessageId)
    const container = messagesRef.current
    if (!anchor || !container) return
    scrolledToBookmark.current = savedMessageId
    nearBottomRef.current = false
    container.scrollTop +=
      anchor.getBoundingClientRect().top -
      container.getBoundingClientRect().top -
      container.clientHeight * 0.25
  }, [displayLimit, messages, savedMessageId])

  const displayedMessages = useMemo(
    () => (messages.length > displayLimit ? messages.slice(-displayLimit) : messages),
    [messages, displayLimit]
  )
  const hiddenCount = messages.length - displayedMessages.length
  // Telegram 式表情回应归属（双向）。基于完整 messages 算，窗口裁剪不影响：
  // - AI → 用户：带 [react:…] 令牌的 assistant 消息，emoji 挂到它前面最近
  //   一条**有文字**的 user 消息上（连发批次 = 批次最后一条；她的纯回应行
  //   不算目标，AI 的回贴才能落到她真正说话的那条上）。
  // - 用户 → AI：`[react:…] 「摘录」` 的 user 消息按 meta.reactTo.id 定位目标
  //   assistant 行（id/clientId 双匹配）；meta 缺失时兜底挂到前面最近一条
  //   有文字的 assistant 消息。
  // 同一条消息被多次回应时后者覆盖前者。
  const reactionByMessageId = useMemo(() => {
    const map = new Map<string, string>()
    const rowIdByKey = new Map<string, string>()
    for (const m of messages) {
      rowIdByKey.set(m.id, m.id)
      if (m.clientId) rowIdByKey.set(m.clientId, m.id)
    }
    let lastUserId: string | null = null
    let lastAssistantId: string | null = null
    for (const m of messages) {
      if (m.role === 'user') {
        if (isUserReactionMessage(m.content)) {
          const emoji = extractReaction(m.content)
          const targetId =
            (m.meta?.reactTo?.id ? rowIdByKey.get(m.meta.reactTo.id) : undefined) ?? lastAssistantId
          if (emoji && targetId) map.set(targetId, emoji)
        } else {
          lastUserId = m.id
        }
      } else {
        const emoji = extractReaction(m.content)
        const targetId = (m.meta?.reactTo?.id ? rowIdByKey.get(m.meta.reactTo.id) : undefined) ?? lastUserId
        if (emoji && targetId && !m.meta?.streaming) map.set(targetId, emoji)
        if (stripReactionTokens(m.content).trim()) lastAssistantId = m.id
      }
    }
    return map
  }, [messages])
  // 📞 通话回合归属：`📞 已接通` 到 `📞 通话结束` 之间的小机回复算"通话中"，
  // 整条渲染成语音条。走消息流一遍算 inCall 状态，稳、不靠单条标记。
  const callTurnIds = useMemo(() => {
    const set = new Set<string>()
    let inCall = false
    for (const m of messages) {
      if (m.role === 'user' && isCallEventMessage(m.content)) {
        if (m.content.startsWith('📞 已接通')) inCall = true
        else if (m.content.startsWith('📞 通话结束')) inCall = false
        continue
      }
      if (inCall && m.role === 'assistant') set.add(m.id)
    }
    return set
  }, [messages])
  // 氛围偏好：聊天壁纸 + 消息音效（storage/chatFeel.ts，localStorage 持久化）。
  const appearance = useChatAppearance({ user })
  const { chatTheme, themeStyle, themedWallpaper, wallpaper } = appearance
  // 只有发送中的时钟限最新一条消息。单勾和双勾按各自的 clientId 判断。
  const lastUserMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role === 'user' && !isUserReactionMessage(m.content)) return m.id
    }
    return null
  }, [messages])
  // "正在输入…" should show from the instant the user sends — not only once
  // streaming actually starts. The optimistic assistant bubble is empty +
  // pending during the async pre-flight (compression / request build) before
  // isStreaming flips; show the indicator (and keep that empty bubble hidden)
  // for that whole window so there's no blank-bubble gap.
  const awaitingReply = useMemo(() => {
    if (isStreaming) return true
    const last = displayedMessages[displayedMessages.length - 1]
    return Boolean(last && last.role === 'assistant' && last.pending && !last.content?.trim())
  }, [isStreaming, displayedMessages])
  // Preserve the user's visible content when "加载更早" expands the window
  // upward — without this, the new older messages would shove the scroll
  // position downward and the user's current view would jump.
  const { historyLoading, historyError, historyCursor, handleLoadEarlier } = useChatHistory({
    onLoadHistory,
    PAGE_SIZE,
    setDisplayLimit,
    displayedMessages,
    hiddenCount,
    messagesRef,
  })
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null)

  const {
    voiceMode,
    setVoiceMode,
    recordState,
    recordDurationMs,
    inCancelZone,
    setInCancelZone,
    pointerStartXRef,
    startRecording,
    stopAndSend,
    cancelRecording,
  } = useRecording({ onSendMessage, user, setUploadErrorDialog })
  const {
    call,
    callReady,
    handleAcceptCall,
    handleDeclineCall,
    handleMissedCall,
    handleEndCall,
    handleUserDial,
    handleCallVoiceTurn,
  } = useChatCall({ messages, onSendMessage, user })
  // Composer height → drives the message list's bottom padding so the floating
  // composer never overlaps messages, however tall it grows (multi-line, photo
  // tray, quote/edit). Measured by a ResizeObserver below.
  const composerFormRef = useRef<HTMLFormElement | null>(null)
  const goBack = useAppBack('/chats')

  // Grow the composer textarea to fit its content (reset to auto first so it
  // also shrinks back when text is deleted or the draft is cleared on send).
  // The visible cap comes from CSS max-height; past that it scrolls.
  useLayoutEffect(() => {
    const el = composerInputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])

  const submitDraft = () =>
    submit(() => {
      buzz()
      // 自己发消息永远回到底部——即使刚才翻在旧记录里。
      nearBottomRef.current = true
      setShowNewMsgPill(false)
      setShowStickerTray(false)
      if (!editingMessageId) setOpenAttachMenu(false)
    })

  const handleShareMessage = useCallback(async (message: ChatMessage) => {
    setOpenActionsId(null)
    try {
      await Share.share({ text: message.content })
    } catch {
      // User canceled the sheet, or web with no Web Share — ignore.
    }
  }, [])

  const handleQuote = (message: ChatMessage) => {
    setQuoted({ role: message.role, content: message.content })
    setOpenActionsId(null)
  }

  const handleRegenerate = (message: ChatMessage) => {
    setOpenActionsId(null)
    void onRegenerate(message.id)
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    await submitDraft()
  }

  const handleCopy = async (message: ChatMessage) => {
    // Native Clipboard plugin first — navigator.clipboard is unreliable in the
    // Android WebView (silently no-ops without a real secure context / gesture),
    // which is why copy "didn't reach the clipboard". Fall back to the web API.
    try {
      await Clipboard.write({ string: message.content })
      buzz()
    } catch {
      try {
        await navigator.clipboard.writeText(message.content)
        buzz()
      } catch (error) {
        console.warn('Unable to copy message', error)
      }
    } finally {
      setOpenActionsId(null)
    }
  }

  const handleDelete = (message: ChatMessage) => {
    setPendingDelete(message)
    setOpenActionsId(null)
  }

  const handleConfirmDelete = () => {
    if (!pendingDelete) {
      return
    }
    onDeleteMessage(pendingDelete.id)
    setPendingDelete(null)
  }

  const { composerHeight, nearBottomRef, showNewMsgPill, setShowNewMsgPill, scrollToLatest } = useChatScroll({
    messagesRef,
    composerFormRef,
    sessionId: session.id,
    displayLimit,
    messageCount: messages.length,
    streamingMessages: isStreaming ? messages : null,
    hasSavedMessage: Boolean(savedMessageId && messages.some((message) => message.id === savedMessageId)),
  })

  useEffect(() => {
    document.body.classList.add('chat-page-active')
    return () => {
      document.body.classList.remove('chat-page-active')
    }
  }, [])

  // Keep the latest message visible when the composer expands, but preserve
  // the position of anyone reading earlier messages.
  useEffect(() => {
    if ((!showStickerTray && !openAttachMenu) || !nearBottomRef.current) return
    scrollToLatest(false)
    const timer = window.setTimeout(() => {
      if (nearBottomRef.current) scrollToLatest(false)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [showStickerTray, openAttachMenu, nearBottomRef, scrollToLatest])

  // Network status banner. getStatus is one-shot (boot value); listener
  // covers transitions. We treat any connected:true as online, even
  // captive-portal'd wifi, because the only thing we use this for is
  // "should the user trust that send will work" — and the chat path
  // already retries on failure.
  useEffect(() => {
    let cancelled = false
    void Network.getStatus()
      .then((status) => {
        if (!cancelled) setOnline(status.connected)
      })
      .catch(() => {})
    const listenerPromise = Network.addListener('networkStatusChange', (status) => {
      setOnline(status.connected)
    })
    return () => {
      cancelled = true
      void listenerPromise.then((handle) => handle.remove()).catch(() => {})
    }
  }, [])

  // Panels (emoji / attach) dock the composer into flow as a solid bottom
  // drawer that pushes the chat up. Everything else (multi-line typing, photo
  // tray, quote/edit preview) keeps the composer FLOATING — the message list's
  // bottom padding tracks the composer's real height (see the ResizeObserver
  // below), so the chat always clears it no matter how tall it grows.
  const composerDocked = showStickerTray || openAttachMenu
  return (
    <div
      className={`chat-page ${
        themedWallpaper ? 'chat-theme-wallpaper' : WALLPAPERS.find((w) => w.id === wallpaper)?.className ?? ''
      }${chatTheme ? ' chat-theme-surface' : ''}${composerDocked ? ' has-panel' : ''}`}
      style={{ ...themeStyle, '--composer-h': `${composerHeight}px` } as CSSProperties}
    >
      <ChatHeader
        menu={headerMenu}
        appearance={appearance}
        {...{
          session,
          enabledModels,
          defaultModel,
          defaultReasoning,
          highReasoningEnabled,
          onSelectModel,
          onSelectReasoning,
          manualThinkingOnly,
          onToggleManualThinking,
          keepaliveEnabled,
          onToggleKeepalive,
          onManualCompress,
          onClearCompression,
          contextUsage,
          toolStatus,
          autonomousBusy,
          onOpenDrawer,
          selectedModel,
          sessionOverride,
          goBack,
          assistantAvatar,
          assistantName,
          awaitingReply,
          callReady,
          handleUserDial,
          setMoodOpen,
          setRenameDraft,
          setRenameDialog,
          setCompressionDialog,
        }}
      />
      <main
        className="chat-messages glass-panel"
        ref={messagesRef}
        onClick={() => {
          // Tap the chat area to dismiss an open panel (WeChat-style). onClick
          // fires only on a tap, not a scroll drag, so scrolling with the panel
          // open still works. Long-press message actions use pointer events, so
          // they're unaffected.
          if (showStickerTray || openAttachMenu) {
            setShowStickerTray(false)
            setOpenAttachMenu(false)
          }
        }}
      >
        {historyLoading ? (
          <div className="load-earlier" role="status">
            正在加载聊天记录…
          </div>
        ) : historyError || hiddenCount > 0 || historyCursor ? (
          <button type="button" className="load-earlier" onClick={() => void handleLoadEarlier()}>
            {historyError ? '聊天记录加载失败，点此重试' : '加载更早'}
          </button>
        ) : null}
        {displayedMessages.length === 0
          ? !historyLoading &&
            !historyError && (
              <div className="empty-state">
                <p>暂无消息，开始聊点什么吧。</p>
              </div>
            )
          : displayedMessages.map((message, index) => {
              const prev = index > 0 ? displayedMessages[index - 1] : null
              const gapMs = prev
                ? new Date(message.createdAt).getTime() - new Date(prev.createdAt).getTime()
                : Infinity
              // Show a centred timestamp when the very first displayed message
              // arrives or when there's a noticeable gap (>5min) from previous.
              const showSeparator =
                !prev ||
                gapMs > 5 * 60 * 1000 ||
                new Date(prev.createdAt).toDateString() !== new Date(message.createdAt).toDateString()
              // Same-sender messages within 1 min hug each other tight.
              const groupWithPrevious =
                !!prev && prev.role === message.role && !showSeparator && gapMs < 60 * 1000
              // Skip empty streaming placeholders — the typing indicator
              // handles this state visually. Keyed off the placeholder's
              // OWN streaming/pending flags, not just the global isStreaming:
              // the optimistic assistant bubble is inserted the moment you hit
              // send, but isStreaming only flips true after the async pre-flight
              // (compression, request build) finishes — so relying on isStreaming
              // alone left a blank bubble showing during that gap.
              // NOT limited to the last message: with 连发批处理, a user message
              // sent while a reply is already generating lands AFTER the pending
              // placeholder, which then sat mid-list as a naked empty bubble for
              // the whole generation (the "发了表情包之后有个空气泡" bug).
              if (
                message.role === 'assistant' &&
                !message.content?.trim() &&
                !message.meta?.tool_calls?.length &&
                !message.meta?.flow?.some((event) => event.type === 'thinking' && event.content.trim()) &&
                (message.meta?.streaming ||
                  message.pending ||
                  (isStreaming && index === displayedMessages.length - 1))
              ) {
                return showSeparator ? (
                  <TimeSeparator key={message.clientId || message.id} timestamp={message.createdAt} />
                ) : null
              }
              return (
                <Fragment key={message.clientId || message.id}>
                  {showSeparator ? <TimeSeparator timestamp={message.createdAt} /> : null}
                  {savedMessageId === message.id && (
                    <span
                      id={'chat-message-' + message.id}
                      className="chat-bookmark-anchor"
                      aria-hidden="true"
                    />
                  )}
                  <MessageRow
                    message={message}
                    groupWithPrevious={groupWithPrevious}
                    avatar={message.role === 'user' ? myAvatar : assistantAvatar}
                    avatarLabel={message.role === 'user' ? '我的头像' : `${assistantName}的头像`}
                    reaction={reactionByMessageId.get(message.id)}
                    tick={
                      message.role !== 'user'
                        ? undefined
                        : message.meta?.sendFailed
                        ? 'failed'
                        : !user || !message.clientId
                        ? undefined
                        : acceptedMessageIds.has(message.clientId)
                        ? 'accepted'
                        : message.pending || message.id === message.clientId
                        ? message.id === lastUserMessageId
                          ? 'sending'
                          : undefined
                        : 'sent'
                    }
                    onStartLongPress={startLongPress}
                    onCancelLongPress={cancelLongPress}
                    onContextMenuOpen={handleContextMenuOpen}
                    isCallTurn={callTurnIds.has(message.id)}
                  />
                </Fragment>
              )
            })}
        {/* Typing indicator moved to header subtitle (.chat-typing-subtitle)
            so the message stream stays clean. The same isStreaming + empty
            assistant skip above already prevents an empty bubble from
            appearing while we wait for the first token. */}
        <div ref={bottomRef} />
        {/* 「回到最新消息」胶囊：零高 sticky 锚点钉在滚动容器可视区底部
            （不占消息流空间），翻旧消息时来了新消息才浮出，点了平滑回底。 */}
        <div className="newmsg-pill-anchor" aria-hidden={!showNewMsgPill}>
          <button
            type="button"
            className={`newmsg-pill${showNewMsgPill ? ' show' : ''}`}
            tabIndex={showNewMsgPill ? 0 : -1}
            onClick={() => scrollToLatest(true)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12l7 7 7-7" />
            </svg>
            回到最新消息
          </button>
        </div>
      </main>
      {/* tool status now shows in the header subtitle (same slot as 正在输入),
          so it never collides with the floating composer */}
      <form
        ref={composerFormRef}
        className={`chat-composer glass-card${composerDocked ? ' composer-docked' : ''}`}
        onSubmit={handleSubmit}
      >
        {backgroundJobText && (
          <div className="chat-background-job" role="status">
            <span>{backgroundJobText}</span>
            {onStopBackgroundReply && (
              <button type="button" onClick={onStopBackgroundReply}>
                停止
              </button>
            )}
          </div>
        )}
        {editingMessageId ? (
          <div className="quote-preview">
            <span className="quote-preview-label">✏️ 编辑中</span>
            <span className="quote-preview-content">提交后会重新生成此条之后的全部回复</span>
            <button type="button" className="quote-preview-close" aria-label="取消编辑" onClick={cancelEdit}>
              ✕
            </button>
          </div>
        ) : null}
        {quoted ? (
          <div className="quote-preview">
            <span className="quote-preview-label">{quoted.role === 'assistant' ? assistantName : '我'}</span>
            <span className="quote-preview-content">{quoted.content}</span>
            <button
              type="button"
              className="quote-preview-close"
              aria-label="取消引用"
              onClick={() => setQuoted(null)}
            >
              ✕
            </button>
          </div>
        ) : null}
        {pendingAttachments.length > 0 ? (
          <div className="attachment-preview-row">
            {pendingAttachments.map((att, index) => (
              <div
                key={index}
                className={`attachment-preview-item${
                  att.type === 'file' ? ' attachment-preview-item--file' : ''
                }`}
              >
                {att.type === 'file' ? (
                  <>
                    <AttachmentGlyph name="file" />
                    <span title={att.name}>{att.name}</span>
                  </>
                ) : (
                  <img src={att.url} alt="待发送图片" />
                )}
                <button
                  type="button"
                  className="attachment-preview-remove"
                  aria-label={att.type === 'file' ? `移除 ${att.name}` : '移除图片'}
                  onClick={() => removePendingAttachment(index)}
                >
                  ✕
                </button>
              </div>
            ))}
            {uploading ? <div className="attachment-preview-uploading">上传中…</div> : null}
          </div>
        ) : uploading ? (
          <div className="attachment-preview-row">
            <div className="attachment-preview-uploading">上传中…</div>
          </div>
        ) : null}
        {fileError && (
          <p className="chat-file-error" role="alert">
            {fileError}
          </p>
        )}
        <input
          ref={documentInputRef}
          type="file"
          accept={chatFileAccept}
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
            void handleDocumentPick(files)
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(event) => void handleFilePick(event.target.files)}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(event) => void handleFilePick(event.target.files)}
        />
        <input
          ref={stickerInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(event) => {
            void handleImportSticker(event.target.files)
            event.target.value = ''
          }}
        />
        {!online ? (
          <div className="offline-banner" role="status">
            📡 已离线 — 发送会等到网络恢复后再尝试
          </div>
        ) : null}
        <div className="composer-row composer-line-row">
          {/* 左侧：语音/文字模式切换 */}
          <button
            type="button"
            className="composer-icon-btn"
            aria-label={voiceMode ? '切换到文字输入' : '切换到语音输入'}
            title={voiceMode ? '切换到文字' : '切换到语音'}
            onClick={() => {
              setVoiceMode((v) => !v)
              setShowStickerTray(false)
              setOpenAttachMenu(false)
            }}
            disabled={recordState !== 'idle'}
          >
            {voiceMode ? (
              <svg
                className="ci-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="6" width="18" height="12" rx="2.5" />
                <path d="M7 10h.01M11 10h.01M15 10h.01M17.5 10h.01M7 13.5h10" />
              </svg>
            ) : (
              <svg
                className="ci-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M6 11a6 6 0 0 0 12 0" />
                <path d="M12 17v3.2M9 20.2h6" />
              </svg>
            )}
          </button>
          {/* 中间：按住说话条（语音模式）或文字输入框（文字模式） */}
          {voiceMode ? (
            // 保持同一个 div 不销毁，只换 class 和内容，确保 pointer capture 不断。
            // 事件函数始终挂着（不做条件赋值），避免 Android WebView re-render 时
            // 浏览器移除 listener 导致 pointerup/touchend 丢失。
            <div
              className={`composer-hold-bar${
                recordState === 'recording'
                  ? inCancelZone
                    ? ' composer-hold-bar--cancel'
                    : ' composer-hold-bar--recording'
                  : recordState === 'sending'
                  ? ' composer-hold-bar--sending'
                  : ''
              }`}
              onPointerDown={(e) => {
                if (recordState === 'idle') {
                  pointerStartXRef.current = e.clientX
                  setInCancelZone(false)
                  void startRecording()
                }
              }}
              onPointerMove={(e) => {
                if (recordState === 'recording') {
                  setInCancelZone(e.clientX - pointerStartXRef.current < -60)
                }
              }}
              onPointerUp={() => {
                if (recordState === 'recording') {
                  if (inCancelZone) {
                    setInCancelZone(false)
                    cancelRecording()
                  } else stopAndSend()
                }
              }}
              onPointerCancel={() => {
                if (recordState === 'recording') {
                  setInCancelZone(false)
                  cancelRecording()
                }
              }}
              role="button"
              aria-label={
                recordState === 'idle'
                  ? '按住说话'
                  : recordState === 'recording'
                  ? inCancelZone
                    ? '松开取消'
                    : '松手发送'
                  : '发送中'
              }
              tabIndex={0}
            >
              {recordState === 'recording' ? (
                <>
                  <span className="composer-recording-dot" aria-hidden="true" />
                  <span className="composer-hold-bar-text">
                    {inCancelZone ? '← 松开取消' : `${Math.floor(recordDurationMs / 1000)}″ · 松手发送`}
                  </span>
                </>
              ) : recordState === 'sending' ? (
                <span className="composer-hold-bar-text">发送中…</span>
              ) : (
                <span className="composer-hold-bar-text">按住说话 · 左滑取消</span>
              )}
            </div>
          ) : (
            <textarea
              ref={composerInputRef}
              className="composer-line-input"
              placeholder="Say something to Daddy…"
              rows={1}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                onComposerActivity?.()
              }}
              onFocus={() => {
                // 微信式换位:点输入框准备打字 = 键盘要上来了,贴纸/附件
                // 面板让位收起(它们本来就占的是键盘的位置)。
                setShowStickerTray(false)
                setOpenAttachMenu(false)
                // 和开面板一致:键盘弹起后顶到最新消息(键盘有动画,延时再滚一次)。
                scrollToLatest(false)
                window.setTimeout(() => scrollToLatest(false), 320)
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) {
                  return
                }
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  void submitDraft()
                }
              }}
            />
          )}
          {/* 贴纸按钮仅文字模式显示 */}
          {!voiceMode && (
            <button
              type="button"
              className={`composer-icon-btn${showStickerTray ? ' composer-icon-btn--active' : ''}`}
              aria-label="表情包"
              title="表情包"
              onClick={() => {
                setShowStickerTray((v) => !v)
                setOpenAttachMenu(false)
              }}
            >
              <svg
                className="ci-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M8.5 14.5a4 4 0 0 0 7 0" />
                <circle cx="9" cy="10" r="1.05" fill="currentColor" stroke="none" />
                <circle cx="15" cy="10" r="1.05" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}
          {!voiceMode && !editingMessageId && !isStreaming && (
            <button
              type="button"
              className={`composer-icon-btn${openAttachMenu ? ' composer-icon-btn--active' : ''}`}
              aria-label="添加附件"
              aria-expanded={openAttachMenu}
              title="添加附件"
              onClick={() => {
                setOpenAttachMenu((v) => !v)
                setShowStickerTray(false)
              }}
              disabled={uploading}
            >
              <svg
                className="ci-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          )}
          {/* 右侧：AI停止 > 取消录音 > 发送中 > 发送 */}
          {isStreaming ? (
            <button
              type="button"
              className="composer-send-btn composer-send-btn--stop"
              aria-label="停止生成"
              onClick={onStopStreaming}
            >
              <span aria-hidden="true">■</span>
            </button>
          ) : recordState === 'recording' ? (
            <button
              type="button"
              className="composer-icon-btn"
              aria-label="取消录音"
              onClick={cancelRecording}
            >
              <span aria-hidden="true">✕</span>
            </button>
          ) : recordState === 'sending' ? (
            <button type="button" className="composer-send-btn" disabled aria-label="发送中">
              <span aria-hidden="true">⌛</span>
            </button>
          ) : !voiceMode && (draft.trim().length > 0 || pendingAttachments.length > 0) ? (
            <button type="submit" className="composer-send-btn" aria-label="发送" disabled={uploading}>
              <svg
                className="ci-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4.5 12l15-7-6.2 15.3-2.6-6.2-6.2-2.1z" />
              </svg>
            </button>
          ) : null}
        </div>
        {/* 微信式：面板在输入框正下方展开（占键盘的位置），聊天区自动上移 */}
        <StickerPanel {...stickerLibrary} {...{ user, remoteStickerPacks }} />
        <AttachmentPanel {...attachments} {...{ openAttachMenu, setOpenAttachMenu }} />
      </form>
      {bookmarkNotice && (
        <div className="chat-bookmark-notice" role="status">
          {bookmarkNotice}
        </div>
      )}
      <ConfirmDialog
        open={!!recallText}
        title="这轮召回"
        cancelLabel=""
        confirmLabel="关闭"
        onCancel={() => setRecallText('')}
        onConfirm={() => setRecallText('')}
      >
        <p className="chat-recall-text">{recallText}</p>
      </ConfirmDialog>
      <MessageMenu
        {...menu}
        chatTheme={chatTheme}
        {...{
          messages,
          reactionByMessageId,
          onReactToMessage,
          handleCopy,
          setBookmarkNotice,
          setRecallText,
          handleQuote,
          handleShareMessage,
          handleRegenerate,
          handleEdit,
          handleDelete,
          savedItems,
        }}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除这条消息？"
        description="此操作会从当前会话中移除这条消息。"
        confirmLabel="删除"
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
      <SavedItemDialogs {...savedItems} />
      <ConfirmDialog
        open={compressionDialog !== null}
        className="chat-summary-dialog"
        title="对话摘要"
        description={compressionDialog ?? ''}
        confirmLabel="确定"
        cancelLabel=""
        onConfirm={() => setCompressionDialog(null)}
        onCancel={() => setCompressionDialog(null)}
      />
      <ConfirmDialog
        open={uploadErrorDialog}
        title="上传失败"
        description="发送失败，请检查网络或 Supabase 配置后重试"
        confirmLabel="确定"
        cancelLabel=""
        onConfirm={() => setUploadErrorDialog(false)}
        onCancel={() => setUploadErrorDialog(false)}
      />
      <ConfirmDialog
        open={renameDialog}
        title="修改名称"
        confirmLabel="确认"
        onConfirm={() => {
          const t = renameDraft.trim()
          if (t) {
            setAssistantName(t)
            setAssistantNameState(t)
          }
          setRenameDialog(false)
        }}
        onCancel={() => setRenameDialog(false)}
      >
        <input
          type="text"
          className="rename-input"
          value={renameDraft}
          onChange={(e) => setRenameDraft((e.target as HTMLInputElement).value)}
          autoFocus
        />
      </ConfirmDialog>
      <StickerDialogs {...stickerLibrary} />
      <MoodOverlay open={moodOpen} onClose={() => setMoodOpen(false)} userId={user?.id ?? null} />

      {call ? (
        <CallOverlay
          phase={call.phase}
          reason={call.reason}
          startedAt={call.startedAt}
          assistantName={assistantName}
          assistantAvatar={assistantAvatar}
          userId={user?.id ?? null}
          messages={messages}
          isStreaming={isStreaming}
          onAccept={handleAcceptCall}
          onDecline={handleDeclineCall}
          onMissed={handleMissedCall}
          onEnd={handleEndCall}
          onSendVoiceTurn={handleCallVoiceTurn}
        />
      ) : null}

      <CameraDialog {...attachments} />
    </div>
  )
}

export default ChatPage
