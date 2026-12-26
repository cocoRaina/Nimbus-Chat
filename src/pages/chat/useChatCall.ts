import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageAttachment } from '../../types'
import {
  CALL_EVENT,
  cancelIncomingCallNotification,
  claimCallInvite,
  consumeAutoAnswer,
  extractDialRequest,
  extractDndMarker,
  fetchLiveCallInvites,
  getCallConfig,
  isCallReady,
  isInviteHandled,
  markInviteHandled,
  notifyIncomingCall,
  saveCallConfig,
  syncCallStateToServer,
  updateCallInviteStatus,
} from '../../storage/callConfig'
import type { ChatPageProps } from '../ChatPage'

export function useChatCall({
  messages,
  onSendMessage,
  user,
}: Pick<ChatPageProps, 'messages' | 'onSendMessage' | 'user'>) {
  // ---- 📞 语音通话（callhome）----
  // AI 在回复里嵌 [call:理由] → 这里检测到就全屏响铃；接听后进入轮次制
  // 通话（CallOverlay 负责按住说话 + 自动 TTS 播报 + [hangup] 停留窗口）。
  type CallState = {
    phase: 'ringing' | 'active'
    reason?: string
    startedAt: number
    inviteId?: string
  } | null
  const [call, setCall] = useState<CallState>(null)
  const callRef = useRef<CallState>(null)
  callRef.current = call
  const callReady = isCallReady()
  // onSendMessage 每次渲染都是新箭头（闭包含当前会话 id），通话回调用 ref
  // 取最新值，既保持回调身份稳定（CallOverlay 的定时器 effect 不会被重置），
  // 又不会把消息发进旧会话。
  const sendMessageRef = useRef(onSendMessage)
  sendMessageRef.current = onSendMessage

  // 检测新完成的 assistant 消息里的拨号 / 勿扰标记。freshness 3 分钟 +
  // localStorage 已处理清单，保证重载/回看历史不会把旧 [call:] 再响一遍。
  useEffect(() => {
    for (const m of messages.slice(-6)) {
      if (m.role !== 'assistant' || m.meta?.streaming || m.pending || !m.content) continue
      const key = m.clientId ?? m.id
      const created = new Date(m.clientCreatedAt ?? m.createdAt).getTime()
      const fresh = Date.now() - created < 3 * 60_000
      if (!fresh) continue
      const dnd = extractDndMarker(m.content)
      if (dnd && !isInviteHandled(`dnd-${key}`)) {
        markInviteHandled(`dnd-${key}`)
        saveCallConfig({ dnd: dnd === 'on' })
      }
      const reason = extractDialRequest(m.content)
      if (!reason || isInviteHandled(key) || !isCallReady()) continue
      markInviteHandled(key)
      if (getCallConfig().dnd) continue // 勿扰：拨号被拦下（静默）
      if (callRef.current) continue // 已在通话/响铃中
      setCall({ phase: 'ringing', reason, startedAt: Date.now() })
      if (document.visibilityState === 'hidden') void notifyIncomingCall(reason)
    }
  }, [messages])

  // 服务端来电邀请（升级拨号写 call_invites）：8s 轮询认领。
  //   pending 未过期 → 抢占成 ringing → 全屏响铃
  //   pending/ringing 已过期（App 关着没接到）→ 认领成 missed → 触发语音留言
  useEffect(() => {
    if (!callReady || !user) return
    // 让服务端知道功能开了 + 勿扰/时区（call_state 行是升级拨号的开关）
    void syncCallStateToServer()
    const tick = async () => {
      try {
        const rows = await fetchLiveCallInvites()
        for (const row of rows) {
          if (callRef.current?.inviteId === row.id) continue // 正在响的这通
          const expired = Date.now() > new Date(row.expires_at).getTime()
          if (expired) {
            if (await claimCallInvite(row.id, row.status, 'missed')) {
              void sendMessageRef.current(CALL_EVENT.missed)
            }
            continue
          }
          if (row.status !== 'pending' || callRef.current || getCallConfig().dnd) continue
          // 用户从通知的「接听」进来 → 直接接通,跳过响铃页
          if (consumeAutoAnswer() === row.id) {
            if (!(await claimCallInvite(row.id, 'pending', 'accepted'))) continue
            setCall({ phase: 'active', startedAt: Date.now(), inviteId: row.id })
            void sendMessageRef.current(CALL_EVENT.connectedIn)
            continue
          }
          if (!(await claimCallInvite(row.id, 'pending', 'ringing'))) continue
          setCall({ phase: 'ringing', reason: row.reason, startedAt: Date.now(), inviteId: row.id })
          if (document.visibilityState === 'hidden') void notifyIncomingCall(row.reason)
        }
      } catch {
        /* 未建表/离线：下一拍再试 */
      }
    }
    void tick()
    const t = setInterval(tick, 8000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callReady, user?.id])

  const handleAcceptCall = useCallback(() => {
    void cancelIncomingCallNotification()
    const inviteId = callRef.current?.inviteId
    if (inviteId) updateCallInviteStatus(inviteId, 'accepted')
    setCall({ phase: 'active', startedAt: Date.now() })
    void sendMessageRef.current(CALL_EVENT.connectedIn)
  }, [])

  const handleDeclineCall = useCallback((declineReason: string | null) => {
    void cancelIncomingCallNotification()
    const inviteId = callRef.current?.inviteId
    if (inviteId) updateCallInviteStatus(inviteId, 'declined')
    setCall(null)
    void sendMessageRef.current(CALL_EVENT.declined(declineReason))
  }, [])

  const handleMissedCall = useCallback(() => {
    void cancelIncomingCallNotification()
    const inviteId = callRef.current?.inviteId
    if (inviteId) updateCallInviteStatus(inviteId, 'missed')
    setCall(null)
    // 未接 → AI 按系统提示的约定用 [voice] 留一条语音留言
    void sendMessageRef.current(CALL_EVENT.missed)
  }, [])

  const handleEndCall = useCallback((durationMs: number, endedBy: 'user' | 'assistant') => {
    setCall(null)
    // 通话记录只落库，不触发回复（silent）
    void sendMessageRef.current(CALL_EVENT.ended(durationMs, endedBy), { silent: true })
  }, [])

  const handleUserDial = useCallback(() => {
    if (callRef.current) return
    setCall({ phase: 'active', startedAt: Date.now() })
    void sendMessageRef.current(CALL_EVENT.connectedOut)
  }, [])

  const handleCallVoiceTurn = useCallback(
    async (
      text: string,
      options: { attachments?: MessageAttachment[]; voiceEmotion?: string; tones?: string[] }
    ) => {
      await sendMessageRef.current(text, { ...options, callMode: true })
    },
    []
  )

  return {
    call,
    callReady,
    handleAcceptCall,
    handleDeclineCall,
    handleMissedCall,
    handleEndCall,
    handleUserDial,
    handleCallVoiceTurn,
  }
}
