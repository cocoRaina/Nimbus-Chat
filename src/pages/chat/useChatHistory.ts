import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatMessage } from '../../types'
import type { SessionHistoryCursor } from '../../storage/supabaseSync'
import type { ChatPageProps } from '../ChatPage'

export function useChatHistory({
  onLoadHistory,
  PAGE_SIZE,
  setDisplayLimit,
  displayedMessages,
  hiddenCount,
  messagesRef,
}: Pick<ChatPageProps, 'onLoadHistory'> & {
  PAGE_SIZE: number
  setDisplayLimit: React.Dispatch<React.SetStateAction<number>>
  displayedMessages: ChatMessage[]
  hiddenCount: number
  messagesRef: React.RefObject<HTMLElement | null>
}) {
  const scrollPreservationRef = useRef<number | null>(null)
  const [historyLoading, setHistoryLoading] = useState(Boolean(onLoadHistory))
  const [historyError, setHistoryError] = useState(false)
  const [historyCursor, setHistoryCursor] = useState<SessionHistoryCursor | null>(null)
  const historyRequest = useRef<AbortController | null>(null)

  const loadHistory = useCallback(
    async (before: SessionHistoryCursor | null) => {
      if (!onLoadHistory || historyRequest.current) return false
      const request = new AbortController()
      historyRequest.current = request
      setHistoryError(false)
      setHistoryLoading(true)
      try {
        const next = await onLoadHistory(before, request.signal)
        if (request.signal.aborted) return false
        setHistoryCursor(next)
        return true
      } catch (error) {
        if (!request.signal.aborted) {
          console.warn('加载会话消息失败', error)
          setHistoryError(true)
        }
        return false
      } finally {
        if (historyRequest.current === request) {
          historyRequest.current = null
          setHistoryLoading(false)
        }
      }
    },
    [onLoadHistory]
  )

  useEffect(() => {
    void loadHistory(null)
    return () => {
      historyRequest.current?.abort()
      historyRequest.current = null
    }
  }, [loadHistory])

  const handleLoadEarlier = useCallback(async () => {
    if (hiddenCount === 0 || historyError) {
      const loaded = await loadHistory(historyCursor)
      if (!loaded || !historyCursor) return
    }
    const container = messagesRef.current
    if (container) {
      scrollPreservationRef.current = container.scrollHeight - container.scrollTop
    }
    setDisplayLimit((current) => current + PAGE_SIZE)
  }, [hiddenCount, historyCursor, historyError, loadHistory])
  useLayoutEffect(() => {
    if (scrollPreservationRef.current === null) return
    const container = messagesRef.current
    if (!container) {
      scrollPreservationRef.current = null
      return
    }
    container.scrollTop = container.scrollHeight - scrollPreservationRef.current
    scrollPreservationRef.current = null
  }, [displayedMessages])

  return {
    historyLoading,
    historyError,
    historyCursor,
    handleLoadEarlier,
  }
}
