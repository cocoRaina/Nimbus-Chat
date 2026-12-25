import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from 'react'
import type { ChatStream } from './ChatStream'
import { createReplyBatch } from './replyBatch'

export function useReplyBatch(
  sendMessage: (sessionId: string, content: string, options: { skipUser: boolean; waitForReply: boolean }) => Promise<void>,
  activeChatStreamRef: RefObject<ChatStream | null>,
  userId: string | undefined,
) {
  const batchRef = useRef<ReturnType<typeof createReplyBatch> | null>(null)
  const reply = useEffectEvent((sessionId: string) => sendMessage(sessionId, '', { skipUser: true, waitForReply: true }))

  useEffect(() => {
    const batch = createReplyBatch({ isBusy: () => Boolean(activeChatStreamRef.current), reply })
    batchRef.current = batch
    return () => {
      batchRef.current = null
      batch.clear()
    }
  }, [activeChatStreamRef, userId])

  const armBatchTimer = useCallback((sessionId: string) => batchRef.current?.arm(sessionId), [])
  const cancelBatchTimer = useCallback((sessionId: string) => batchRef.current?.cancel(sessionId), [])
  const notifyComposerActivity = useCallback(() => batchRef.current?.activity(), [])
  const hasPendingBatch = useCallback((sessionId: string) => batchRef.current?.hasPending(sessionId) ?? false, [])
  return { armBatchTimer, cancelBatchTimer, notifyComposerActivity, hasPendingBatch }
}
