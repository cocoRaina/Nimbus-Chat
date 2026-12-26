import { mergeMessages } from './chat/messageState'
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { User } from '@supabase/supabase-js'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import ChatPage, { type ChatPageProps } from './pages/ChatPage'
import SessionsDrawer from './components/SessionsDrawer'
import type { ChatMessage, ChatSession, MessageAttachment } from './types'
import { usePendingShare } from './hooks/useShareReceiver'
import { type SessionHistoryCursor } from './storage/supabaseSync'
import { type RemotePackMap } from './storage/stickers'

export const selectMostRecentSession = (sessions: ChatSession[]) => {
  const active = sessions.filter((s) => !s.isArchived)
  const pool = active.length > 0 ? active : sessions
  if (pool.length === 0) {
    return null
  }
  return pool.reduce<ChatSession>((latest, session) => {
    const latestTime = new Date(latest.updatedAt ?? latest.createdAt).getTime()
    const sessionTime = new Date(session.updatedAt ?? session.createdAt).getTime()
    return sessionTime > latestTime ? session : latest
  }, pool[0])
}

export const RequireAuth = ({
  ready,
  user,
  configured,
  children,
}: {
  ready: boolean
  user: User | null
  configured: boolean
  children: ReactNode
}) => {
  if (!configured) {
    return <Navigate to="/auth" replace />
  }
  if (!ready) {
    return (
      <div className="loading-state">
        <p>正在检查登录状态...</p>
      </div>
    )
  }
  if (!user) {
    return <Navigate to="/auth" replace />
  }
  return children
}

export const NewSessionRedirect = ({
  sessions,
  sessionsReady,
  onCreateSession,
}: {
  sessions: ChatSession[]
  sessionsReady: boolean
  onCreateSession: (title?: string) => Promise<ChatSession>
}) => {
  const navigate = useNavigate()
  const created = useRef<Promise<ChatSession> | null>(null)
  useEffect(() => {
    if (!sessionsReady) return
    const latest = selectMostRecentSession(sessions)
    if (latest) {
      navigate(`/chat/${latest.id}`, { replace: true })
      return
    }
    let active = true
    const session = created.current ??= onCreateSession()
    void session.then((entry) => {
      if (active) navigate(`/chat/${entry.id}`, { replace: true })
    }).catch(() => {
      if (active) navigate('/chats', { replace: true })
    })
    return () => { active = false }
  }, [navigate, onCreateSession, sessions, sessionsReady])
  return null
}

export const ChatRoute = ({
  sessions,
  messages,
  messageCounts,
  drawerOpen,
  syncing,
  sessionsReady,
  isStreaming,
  onStopStreaming,
  acceptedMessageIds,
  backgroundJobText,
  backgroundDrafts,
  onStopBackgroundReply,
  onComposerActivity,
  onOpenDrawer,
  onCloseDrawer,
  onCreateSession,
  onRenameSession,
  onSendMessage,
  onDeleteMessage,
  onRegenerate,
  onEditUserMessage,
  onReactToMessage,
  onDeleteSession,
  enabledModels,
  defaultModel,
  onSelectModel,
  defaultReasoning,
  highReasoningEnabled,
  manualThinkingOnly,
  onToggleManualThinking,
  onSelectReasoning,
  onArchiveSession,
  onActiveSessionChange,
  onLoadSessionHistory,
  onManualCompress,
  onClearCompression,
  getContextUsage,
  onChatPageEnter,
  keepaliveEnabled,
  onToggleKeepalive,
  user,
  toolStatus,
  autonomousBusy,
  remoteStickerPacks,
  onRefreshStickers,
}: {
  sessions: ChatSession[]
  messages: ChatMessage[]
  messageCounts: Record<string, number>
  drawerOpen: boolean
  syncing: boolean
  sessionsReady: boolean
  isStreaming: boolean
  onStopStreaming: () => void
  acceptedMessageIds: ReadonlySet<string>
  backgroundJobText?: string
  backgroundDrafts: ChatMessage[]
  onStopBackgroundReply?: () => void
  onComposerActivity: () => void
  onOpenDrawer: () => void
  onCloseDrawer: () => void
  onCreateSession: (title?: string) => Promise<ChatSession>
  onRenameSession: (sessionId: string, title: string) => Promise<void>
  onSendMessage: (
    sessionId: string,
    text: string,
    options?: {
      attachments?: MessageAttachment[]
      voiceEmotion?: string
    },
  ) => Promise<void>
  onDeleteMessage: (messageId: string) => Promise<void>
  onRegenerate: (assistantMessageId: string) => Promise<void>
  onEditUserMessage: (userMessageId: string, newContent: string) => Promise<boolean>
  onReactToMessage: (sessionId: string, messageId: string, emoji: string) => Promise<void>
  onDeleteSession: (sessionId: string) => Promise<void>
  enabledModels: string[]
  defaultModel: string
  onSelectModel: (sessionId: string, model: string | null) => Promise<void>
  defaultReasoning: boolean
  highReasoningEnabled: boolean
  manualThinkingOnly: boolean
  onToggleManualThinking: (value: boolean) => void
  onSelectReasoning: (sessionId: string, reasoning: boolean | null) => Promise<void>
  onArchiveSession: (sessionId: string, isArchived: boolean) => Promise<void>
  onActiveSessionChange: (sessionId: string) => void
  onLoadSessionHistory: (
    sessionId: string,
    ...args: Parameters<NonNullable<ChatPageProps['onLoadHistory']>>
  ) => Promise<SessionHistoryCursor | null>
  onManualCompress: (sessionId: string) => Promise<{ ok: boolean; message: string }>
  onClearCompression: (sessionId: string) => Promise<{ ok: boolean; message: string }>
  getContextUsage: (sessionId: string) => { current: number; trigger: number }
  onChatPageEnter: () => void
  keepaliveEnabled: boolean
  onToggleKeepalive: () => void
  user: User | null
  toolStatus: string
  autonomousBusy?: boolean
  remoteStickerPacks: RemotePackMap
  onRefreshStickers: () => Promise<void>
}) => {
  const { sessionId } = useParams()
  const navigate = useNavigate()
  const [pendingShare, clearShare] = usePendingShare()
  const shareDraftRef = useRef<string | null>(null)

  const activeSession = sessions.find((session) => session.id === sessionId)
  const loadHistory = useCallback(
    (before: SessionHistoryCursor | null, signal: AbortSignal) =>
      sessionId ? onLoadSessionHistory(sessionId, before, signal) : Promise.resolve(null),
    [onLoadSessionHistory, sessionId],
  )


  useEffect(() => {
    if (activeSession) {
      onActiveSessionChange(activeSession.id)
    }
  }, [activeSession, onActiveSessionChange])

  // Fire a pre-warm keepalive ping the moment the user arrives at a
  // chat. If the last ping was stale (>50min) this refreshes the cache
  // while they're still typing, so the actual send below doesn't pay
  // the cold-write penalty. Runs on first mount and on every session
  // switch — both are real "user about to chat" moments.
  useEffect(() => {
    if (sessionId) onChatPageEnter()
  }, [sessionId, onChatPageEnter])
  const activeMessages = useMemo(() => {
    return messages
      .filter((message) => message.sessionId === sessionId)
      .sort(
        (a, b) =>
          new Date(a.clientCreatedAt ?? a.createdAt).getTime() -
            new Date(b.clientCreatedAt ?? b.createdAt).getTime() ||
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )
  }, [messages, sessionId])

  const handleCreateSession = useCallback(async () => {
    const newSession = await onCreateSession()
    // replace so the back button doesn't bounce the user into the chat
    // they were just on — match the rest of the in-/chat/ navigations.
    navigate(`/chat/${newSession.id}`, { replace: true })
    onCloseDrawer()
  }, [navigate, onCloseDrawer, onCreateSession])

  const handleSelectSession = useCallback(
    (id: string) => {
      navigate(`/chat/${id}`, { replace: true })
      onCloseDrawer()
    },
    [navigate, onCloseDrawer],
  )

  const handleDeleteSession = useCallback(
    async (id: string) => {
      let nextSessionId: string | null = null
      if (activeSession?.id === id) {
        const remaining = sessions.filter((session) => session.id !== id)
        if (remaining.length > 0) {
          nextSessionId = remaining[0].id
        } else {
          const newSession = await onCreateSession('新会话')
          nextSessionId = newSession.id
        }
      }

      if (nextSessionId) {
        navigate(`/chat/${nextSessionId}`, { replace: true })
      }
      await onDeleteSession(id)
    },
    [activeSession?.id, navigate, onCreateSession, onDeleteSession, sessions],
  )

  useEffect(() => {
    if (!activeSession && sessions.length > 0) {
      const targetSession = selectMostRecentSession(sessions)
      if (targetSession) {
        navigate(`/chat/${targetSession.id}`, { replace: true })
      }
    }
  }, [activeSession, navigate, sessions])

  useEffect(() => {
    if (activeSession || syncing || !sessionsReady || sessions.length > 0) {
      return
    }
    let active = true
    const createSession = async () => {
      const newSession = await onCreateSession('新会话')
      if (!active) {
        return
      }
      navigate(`/chat/${newSession.id}`, { replace: true })
    }
    void createSession()
    return () => {
      active = false
    }
  }, [activeSession, navigate, onCreateSession, sessions.length, sessionsReady, syncing])

  // When another app shares text to Nimbus, navigate to the active chat
  // and pre-fill the composer with the shared content.
  useEffect(() => {
    if (!pendingShare || !activeSession) return
    const prefix = pendingShare.title
      ? `「${pendingShare.title}」\n\n${pendingShare.text}`
      : pendingShare.text
    shareDraftRef.current = prefix
    navigate(`/chat/${activeSession.id}`, { replace: false })
  }, [pendingShare]) // eslint-disable-line react-hooks/exhaustive-deps

  // If a share arrived before any session existed (first launch), the
  // effect above won't fire because activeSession is null. As soon as a
  // session is created, trigger the navigation.
  useEffect(() => {
    if (!pendingShare || !activeSession) return
    if (shareDraftRef.current) return // already handled by the effect above
    const prefix = pendingShare.title
      ? `「${pendingShare.title}」\n\n${pendingShare.text}`
      : pendingShare.text
    shareDraftRef.current = prefix
    navigate(`/chat/${activeSession.id}`, { replace: false })
  }, [activeSession, pendingShare, navigate])

  if (!activeSession) {
    return null
  }

  return (
    <>
      <ChatPage
        key={activeSession.id}
        session={activeSession}
        messages={mergeMessages(activeMessages, backgroundDrafts.filter((draft) =>
          draft.sessionId === activeSession.id && !activeMessages.some((message) =>
            message.id === draft.id || (message.clientId && message.clientId === draft.clientId),
          ),
        ))}
        onLoadHistory={user ? loadHistory : undefined}
        onOpenDrawer={onOpenDrawer}
        onSendMessage={(text, options) => onSendMessage(activeSession.id, text, options)}
        onDeleteMessage={onDeleteMessage}
        onRegenerate={onRegenerate}
        onEditUserMessage={onEditUserMessage}
        onReactToMessage={(messageId, emoji) =>
          onReactToMessage(activeSession.id, messageId, emoji)
        }
        isStreaming={isStreaming}
        onStopStreaming={onStopStreaming}
        acceptedMessageIds={acceptedMessageIds}
        backgroundJobText={backgroundJobText}
        onStopBackgroundReply={onStopBackgroundReply}
        onComposerActivity={onComposerActivity}
        enabledModels={enabledModels}
        defaultModel={defaultModel}
        onSelectModel={(model) => onSelectModel(activeSession.id, model)}
        defaultReasoning={defaultReasoning}
        highReasoningEnabled={highReasoningEnabled}
        manualThinkingOnly={manualThinkingOnly}
        onToggleManualThinking={onToggleManualThinking}
        onSelectReasoning={(reasoning) =>
          onSelectReasoning(activeSession.id, reasoning)
        }
        onManualCompress={() => onManualCompress(activeSession.id)}
        onClearCompression={() => onClearCompression(activeSession.id)}
        contextUsage={getContextUsage(activeSession.id)}
        keepaliveEnabled={keepaliveEnabled}
        onToggleKeepalive={onToggleKeepalive}
        user={user}
        toolStatus={toolStatus}
        autonomousBusy={autonomousBusy}
        remoteStickerPacks={remoteStickerPacks}
        onRefreshStickers={onRefreshStickers}
        shareDraft={shareDraftRef.current ?? undefined}
        onConsumeShare={() => {
          shareDraftRef.current = null
          clearShare(pendingShare)
        }}
      />
      <SessionsDrawer
        open={drawerOpen}
        sessions={sessions}
        messageCounts={messageCounts}
        activeSessionId={activeSession.id}
        syncing={syncing}
        onClose={onCloseDrawer}
        onCreateSession={handleCreateSession}
        onSelectSession={handleSelectSession}
        onRenameSession={onRenameSession}
        onDeleteSession={handleDeleteSession}
        onArchiveSession={onArchiveSession}
      />
    </>
  )
}
