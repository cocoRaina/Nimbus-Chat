import { useCallback, type RefObject } from 'react'
import type { User } from '@supabase/supabase-js'
import type { ChatMessage, ChatSession, MessageAttachment } from '../types'
import type { ChatStream } from './ChatStream'
import { createClientId, sortMessages, updateMessage } from './messageState'
import { getMoodEnabled, getMood, buildMoodNarration } from '../storage/moodSystem'
import { playMessageSound } from '../storage/chatFeel'
import { peekCachedWeather } from '../storage/weather'
import { peekEnvSnapshot, refreshEnvSnapshot } from '../storage/envState'
import { addMessage } from '../storage/chatStorage'
import { addRemoteMessage } from '../storage/supabaseSync'
import { supabase } from '../supabase/client'

export function useChatComposer({
  user, messagesRef, sessionsRef, applySnapshot, activeChatStreamRef, setIsStreaming,
  armBatchTimer, cancelBatchTimer,
}: {
  user: User | null
  messagesRef: RefObject<ChatMessage[]>
  sessionsRef: RefObject<ChatSession[]>
  applySnapshot: (sessions: ChatSession[], messages: ChatMessage[]) => void
  activeChatStreamRef: RefObject<ChatStream | null>
  setIsStreaming: (value: boolean) => void
  armBatchTimer: (sessionId: string, messageId?: string) => void
  cancelBatchTimer: (sessionId: string) => void
}) {
  const persistUserMessage = useCallback(
    (
      sessionId: string,
      content: string,
      attachments: MessageAttachment[] = [],
      extraMeta?: ChatMessage['meta'],
    ) => {
      const clientId = createClientId()
      const clientCreatedAt = new Date().toISOString()
      const weatherSnap = peekCachedWeather()
      // Read + fire-and-forget re-warm (same rationale as the streaming send
      // path): long in-app sessions otherwise pin the mount-time snapshot.
      const envSnap = peekEnvSnapshot()
      void refreshEnvSnapshot()
      const userMeta: ChatMessage['meta'] = {
        ...(extraMeta ?? {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(weatherSnap
          ? {
              weather: {
                temperatureC: weatherSnap.temperatureC,
                feelsLikeC: weatherSnap.feelsLikeC,
                condition: weatherSnap.condition,
                ...(weatherSnap.city ? { city: weatherSnap.city } : {}),
                ...(weatherSnap.windKmh > 0 ? { windKmh: weatherSnap.windKmh } : {}),
                ...(weatherSnap.lat != null && weatherSnap.lon != null
                  ? { lat: weatherSnap.lat, lon: weatherSnap.lon }
                  : {}),
              },
            }
          : {}),
        ...(envSnap ? { envSnapshot: envSnap } : {}),
        ...(() => {
          const narration = getMoodEnabled() ? buildMoodNarration(getMood()) : ''
          return narration ? { moodNarration: narration } : {}
        })(),
      }
      const optimisticMessage: ChatMessage = {
        id: clientId,
        sessionId,
        role: 'user',
        content,
        createdAt: clientCreatedAt,
        clientId,
        clientCreatedAt,
        meta: userMeta,
        pending: true,
      }
      applySnapshot(
        sessionsRef.current.map((s) => (s.id === sessionId ? { ...s, updatedAt: clientCreatedAt } : s)),
        sortMessages([...messagesRef.current, optimisticMessage]),
      )
      // 发送音（软上滑音）。在用户手势的调用链里，天然解锁 AudioContext。
      playMessageSound('send')
      const localResult = addMessage(sessionId, 'user', content, userMeta, { clientId, clientCreatedAt })
      if (localResult) {
        applySnapshot(
          sessionsRef.current.map((s) =>
            s.id === sessionId ? { ...s, updatedAt: localResult.session.updatedAt } : s,
          ),
          updateMessage(messagesRef.current, { ...localResult.message, pending: false }),
        )
      }
      if (user && supabase) {
        void Promise.race([
          addRemoteMessage(sessionId, user.id, 'user', content, clientId, clientCreatedAt, userMeta),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('supabase timeout')), 5000)),
        ])
          .then(({ message: saved, updatedAt }) => {
            applySnapshot(
              sessionsRef.current.map((s) => (s.id === sessionId ? { ...s, updatedAt } : s)),
              updateMessage(messagesRef.current, { ...saved, pending: false }),
            )
          })
          .catch((err) => {
            console.warn('后台同步用户消息失败', err)
            // Network failed — cancel the batch timer so we don't trigger
            // sendMessage with a message the server never received.
            const current = messagesRef.current.find((message) => message.clientId === clientId)
            if (!current) return
            cancelBatchTimer(sessionId)
            // Mark the optimistic message as send-failed so the UI can show it.
            applySnapshot(
              sessionsRef.current,
              updateMessage(messagesRef.current, {
                ...current,
                pending: false,
                meta: {
                  ...userMeta,
                  sendFailed: true,
                },
              }),
            )
          })
      }
      return clientId
    },
    [applySnapshot, cancelBatchTimer, messagesRef, sessionsRef, user],
  )

  const queueUserMessage = useCallback(
    async (
      sessionId: string,
      content: string,
      options?: {
        attachments?: MessageAttachment[]
        voiceEmotion?: string
        // 📞 语音通话（callhome）：callMode 给内容加 [通话中] 前缀，让模型知道
        // 这句是电话里说的；silent 只落库不触发回复（通话结束的记录行）；
        // tones = 语调标签（轻声/停顿多/语速慢），和情绪一起拼进语气标注。
        callMode?: boolean
        silent?: boolean
        tones?: string[]
      },
    ): Promise<void> => {
      // 语音情绪：仅作为括号文字追加到消息内容末尾，让沈暮自然感知语气；
      // 不影响贪嗔痴念心情面板数值（那由沈暮自评 <<MOOD>> 驱动）。
      const EMOTION_ZH: Record<string, string> = {
        HAPPY: '开心', SAD: '难过', ANGRY: '有点生气', NEUTRAL: '平静',
        SURPRISED: '惊讶', FEARFUL: '有点担心', DISGUSTED: '不太舒服',
        LAUGHTER: '在笑', CRY: '在哭',
      }
      const voiceAtt = options?.attachments?.find(a => a.type === 'voice')
      const emotionLabel = options?.voiceEmotion ? EMOTION_ZH[options.voiceEmotion] : null
      // Prefix with [语音] so the AI knows this came from voice input.
      // The text content is hidden in ChatPage when there's a voice attachment — the bubble shows it.
      const baseContent = options?.callMode
        ? `[通话中] ${content}`
        : voiceAtt
          ? (content === '[语音消息]' ? '[语音消息]' : `[语音] ${content}`)
          : content
      const toneParts = [
        emotionLabel,
        ...(options?.callMode && options?.tones ? options.tones : []),
      ].filter((t): t is string => Boolean(t))
      const finalContent = toneParts.length > 0
        ? `${baseContent}（语气：${toneParts.join('·')}）`
        : baseContent
      const messageId = persistUserMessage(sessionId, finalContent, options?.attachments ?? [])
      if (!options?.silent) armBatchTimer(sessionId, messageId)
    },
    [persistUserMessage, armBatchTimer],
  )

  const handleStopStreaming = useCallback(() => {
    activeChatStreamRef.current?.abort()
    setIsStreaming(false)
  }, [activeChatStreamRef, setIsStreaming])

  return { persistUserMessage, queueUserMessage, handleStopStreaming }
}
