import type { ChatMessage } from '../types'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

const chatScrollPositions = new Map<string, { top: number; limit: number }>()

export function getSavedChatDisplayLimit(sessionId: string) {
  return chatScrollPositions.get(sessionId)?.limit
}

export function useChatScroll({
  messagesRef, composerFormRef, sessionId, displayLimit, messageCount, hasSavedMessage, streamingMessages,
}: {
  messagesRef: RefObject<HTMLElement | null>
  composerFormRef: RefObject<HTMLFormElement | null>
  sessionId: string
  displayLimit: number
  messageCount: number
  hasSavedMessage: boolean
  streamingMessages: ChatMessage[] | null
}) {
  const [composerHeight, setComposerHeight] = useState(88)
  const lastSessionIdRef = useRef<string | null>(null)
  const lastMessagesLengthRef = useRef(0)

  // 「回到最新消息」胶囊：翻旧消息时来了新消息不再硬拽回底部，浮出胶囊让
  // 用户自己点回去（借鉴 Tidal Echo newmsg-pill）。贴底状态用 ref 存，滚动
  // 监听维护；贴底容差 140px。
  const nearBottomRef = useRef(true)
  const [showNewMsgPill, setShowNewMsgPill] = useState(false)
  useEffect(() => {
    const container = messagesRef.current
    if (!container) return
    const onScroll = () => {
      const dist = container.scrollHeight - container.scrollTop - container.clientHeight
      const near = dist < 140
      nearBottomRef.current = near
      if (near) chatScrollPositions.delete(sessionId)
      else chatScrollPositions.set(sessionId, { top: container.scrollTop, limit: displayLimit })
      if (near) setShowNewMsgPill(false)
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => container.removeEventListener('scroll', onScroll)
  }, [displayLimit, messagesRef, sessionId])
  // Track the composer's real height so the message list reserves exactly that
  // much space at the bottom — no overlap when it grows, scroll-behind kept.
  useEffect(() => {
    const el = composerFormRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      setComposerHeight(el.offsetHeight)
    })
    ro.observe(el)
    setComposerHeight(el.offsetHeight)
    return () => ro.disconnect()
  }, [composerFormRef])
  // When the composer grows (multi-line, photo tray…) the list's bottom padding
  // grows with it (--composer-h). If we're at the bottom, re-pin to the bottom
  // so the newest message stays visible ABOVE the taller composer instead of
  // sliding under it. Runs after the padding is applied (composerHeight dep).
  useEffect(() => {
    const c = messagesRef.current
    if (c && nearBottomRef.current) {
      c.scrollTop = c.scrollHeight
    }
  }, [composerHeight, messagesRef])
  const scrollToLatest = useCallback((smooth: boolean) => {
    const container = messagesRef.current
    if (!container) return
    nearBottomRef.current = true
    setShowNewMsgPill(false)
    if (smooth) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
    else container.scrollTop = container.scrollHeight
  }, [messagesRef])
  useEffect(() => {
    const container = messagesRef.current
    if (!container) {
      return
    }
    const isSessionSwitch = lastSessionIdRef.current !== sessionId
    const isInitialLoad = lastMessagesLengthRef.current === 0 && messageCount > 0
    const grew = messageCount > lastMessagesLengthRef.current
    const shouldJump = isSessionSwitch || isInitialLoad
    lastSessionIdRef.current = sessionId
    lastMessagesLengthRef.current = messageCount
    if (messageCount === 0) {
      return
    }
    // Let the message list finish laying out before restoring or following it.
    const frame = requestAnimationFrame(() => {
      if (isSessionSwitch) setShowNewMsgPill(false)
      if (shouldJump) {
        if (hasSavedMessage) return
        const saved = chatScrollPositions.get(sessionId)
        if (saved) {
          nearBottomRef.current = false
          container.scrollTop = saved.top
        } else {
          scrollToLatest(false)
        }
      } else if (nearBottomRef.current) {
        scrollToLatest(true)
      } else if (grew) {
        setShowNewMsgPill(true)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [messageCount, messagesRef, sessionId, scrollToLatest, hasSavedMessage])

  useEffect(() => {
    if (!streamingMessages || !nearBottomRef.current) return
    const frame = requestAnimationFrame(() => {
      const container = messagesRef.current
      if (container && nearBottomRef.current) container.scrollTop = container.scrollHeight
    })
    return () => cancelAnimationFrame(frame)
  }, [messagesRef, streamingMessages])

  return { composerHeight, nearBottomRef, showNewMsgPill, setShowNewMsgPill, scrollToLatest }
}
