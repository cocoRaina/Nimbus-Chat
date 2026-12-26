import { useRef, useState } from 'react'
import { isVpsConfigured } from '../../storage/vpsConfig'
import type { ChatPageProps } from '../ChatPage'

export function useRecording({
  onSendMessage,
  user,
  setUploadErrorDialog,
}: Pick<ChatPageProps, 'onSendMessage' | 'user'> & {
  setUploadErrorDialog: (value: boolean) => void
}) {
  // 微信式：左键切换语音/文字模式；按住说话条录音后直发，不预填输入框
  const [voiceMode, setVoiceMode] = useState(false)
  type RecordState = 'idle' | 'recording' | 'sending'
  const [recordState, setRecordState] = useState<RecordState>('idle')
  const [recordDurationMs, setRecordDurationMs] = useState(0)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordChunksRef = useRef<Blob[]>([])
  const recordStartRef = useRef<number>(0)
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const waveformSamplesRef = useRef<number[]>([])
  const [inCancelZone, setInCancelZone] = useState(false)
  const pointerStartXRef = useRef<number>(0)
  // 开始录音（按住说话 pointerDown）
  const startRecording = async () => {
    if (recordState !== 'idle') return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      const { getBestMimeType } = await import('../../storage/voiceRecorder')
      const mimeType = getBestMimeType()
      const mr = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 16000 })
      recordChunksRef.current = []
      waveformSamplesRef.current = []
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data)
      }
      mediaRecorderRef.current = mr
      recordStartRef.current = Date.now()
      mr.start(200)

      // 实时振幅采样（每 200ms 一次，与 MediaRecorder timeslice 对齐）
      try {
        const audioCtx = new AudioContext()
        audioContextRef.current = audioCtx
        const source = audioCtx.createMediaStreamSource(stream)
        const analyser = audioCtx.createAnalyser()
        analyser.fftSize = 256
        source.connect(analyser)
        analyserRef.current = analyser
      } catch {
        // AudioContext 不可用时静默降级为伪随机波形
      }

      setRecordState('recording')
      setRecordDurationMs(0)
      recordTimerRef.current = setInterval(() => {
        setRecordDurationMs(Date.now() - recordStartRef.current)
        // 采样 RMS 振幅，归一化到 0-100
        if (analyserRef.current) {
          const data = new Uint8Array(analyserRef.current.frequencyBinCount)
          analyserRef.current.getByteTimeDomainData(data)
          const rms = Math.sqrt(data.reduce((s, v) => s + (v - 128) ** 2, 0) / data.length)
          waveformSamplesRef.current.push(Math.min(100, Math.round(rms * 2.2)))
        }
      }, 200)
    } catch {
      // 权限拒绝或无麦克风
    }
  }

  // 停止并直接发送（松手）
  const stopAndSend = () => {
    const mr = mediaRecorderRef.current
    if (!mr || recordState !== 'recording') return
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    // 关闭 AudioContext
    void audioContextRef.current?.close()
    audioContextRef.current = null
    analyserRef.current = null
    // 降采样到 22 根柱，保持最小高度 12
    const raw = waveformSamplesRef.current
    const waveform: number[] | undefined =
      raw.length >= 2
        ? Array.from({ length: 22 }, (_, i) => {
            const idx = Math.round((i / 21) * (raw.length - 1))
            return Math.max(12, raw[idx])
          })
        : undefined
    waveformSamplesRef.current = []

    mr.onstop = async () => {
      const durationMs = Date.now() - recordStartRef.current
      mr.stream.getTracks().forEach((t) => t.stop())
      const mimeType = mr.mimeType || 'audio/webm'
      const blob = new Blob(recordChunksRef.current, { type: mimeType })
      mediaRecorderRef.current = null
      recordChunksRef.current = []

      // 太短（< 0.8s）= 手滑，忽略
      if (!blob.size || durationMs < 800) {
        setRecordState('idle')
        setRecordDurationMs(0)
        return
      }

      setRecordState('sending')
      try {
        const { uploadVoiceRecording, transcribeVoice } = await import('../../storage/voiceRecorder')
        const userId = user?.id
        if (!userId) throw new Error('未登录')

        // 转录（失败不阻断发送，降级为空文字）
        let url: string
        let text = ''
        let emotion: string | null = null
        if (isVpsConfigured()) {
          // VPS 直接用音频字节转录，不依赖上传完成 → 上传/转录并行跑。
          // t === null 表示 VPS 转录失败(抛错)；t 有值(哪怕空文字)= VPS 成功。
          const [uploaded, t] = await Promise.all([
            uploadVoiceRecording({ blob, durationMs, mimeType }, userId),
            transcribeVoice('', { blob, mimeType }).catch(() => null),
          ])
          url = uploaded.url
          if (t) {
            text = t.text
            emotion = t.emotion
          } else {
            // VPS 挂了(多为没配 SILICONFLOW_API_KEY)→ 用已上传的 URL 兜底走 Edge
            try {
              const t2 = await transcribeVoice(url)
              text = t2.text
              emotion = t2.emotion
            } catch (e) {
              console.warn('语音转录失败(VPS+Edge 都挂)，继续发送', e)
            }
          }
        } else {
          // 无 VPS：走 Edge，需要上传后的 URL，只能串行
          const uploaded = await uploadVoiceRecording({ blob, durationMs, mimeType }, userId)
          url = uploaded.url
          try {
            const t = await transcribeVoice(url)
            text = t.text
            emotion = t.emotion
          } catch (transcribeErr) {
            console.warn('语音转录失败，继续发送', transcribeErr)
          }
        }

        await onSendMessage(text || '[语音消息]', {
          attachments: [
            {
              type: 'voice' as const,
              url,
              duration: durationMs,
              transcription: text || undefined,
              emotion: emotion ?? undefined,
              waveform,
            },
          ],
          ...(emotion ? { voiceEmotion: emotion } : {}),
        })
      } catch (err) {
        console.error('语音发送失败', err)
        setUploadErrorDialog(true)
      } finally {
        setRecordState('idle')
        setRecordDurationMs(0)
      }
    }
    mr.stop()
  }

  // 取消录音（上滑或 pointerCancel）
  const cancelRecording = () => {
    const mr = mediaRecorderRef.current
    if (!mr) return
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    void audioContextRef.current?.close()
    audioContextRef.current = null
    analyserRef.current = null
    waveformSamplesRef.current = []
    mr.onstop = () => {
      mr.stream.getTracks().forEach((t) => t.stop())
      mediaRecorderRef.current = null
      recordChunksRef.current = []
    }
    mr.stop()
    setRecordState('idle')
    setRecordDurationMs(0)
  }

  return {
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
  }
}
