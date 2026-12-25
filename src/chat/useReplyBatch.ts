import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from 'react'
import type { ChatStream } from './ChatStream'
import { createReplyBatch } from './replyBatch'

export function useReplyBatch(
  sendMessage: (sessionId: string, content: string, options: { skipUser: boolean; waitForReply: boolean; batchMessageIds?: string[] }) => Promise<void>,
  activeChatStreamRef: RefObject<ChatStream | null>,
  userId: string | undefined,
  hasPendingBackground: (sessionId: string) => boolean,
) {
  const batchRef = useRef<ReturnType<typeof createReplyBatch> | null>(null)
  const reply = useEffectEvent((sessionId: string, batchMessageIds: string[]) =>
    sendMessage(sessionId, '', { skipUser: true, waitForReply: true, batchMessageIds }))
  const isBusy = useEffectEvent((sessionId: string) =>
    Boolean(activeChatStreamRef.current) || hasPendingBackground(sessionId))

  useEffect(() => {
    const batch = createReplyBatch({ isBusy, reply })
    batchRef.current = batch
    return () => {
      batchRef.current = null
      batch.clear()
    }
  }, [activeChatStreamRef, userId])

  const armBatchTimer = useCallback((sessionId: string, messageId?: string) => batchRef.current?.arm(sessionId, messageId), [])
  const cancelBatchTimer = useCallback((sessionId: string) => batchRef.current?.cancel(sessionId), [])
  const notifyComposerActivity = useCallback(() => batchRef.current?.activity(), [])
  return { armBatchTimer, cancelBatchTimer, notifyComposerActivity }
}
