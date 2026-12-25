import { executeCompanionTool } from './executeCompanionTool'
import { listMemoryBookmarks, saveMemoryBookmark } from '../storage/memoryBookmarks'
import type { User } from '@supabase/supabase-js'
import { executeReadTool } from './executeReadTool'
import { createChatFile } from './chatFiles'
import { addChecklistItem, readChecklist, setChecklistItemDone } from '../storage/checklist'
import type { ChatFile, ChatMessage } from '../types'
import { createScheduledCallInvite, getCallConfig } from '../storage/callConfig'
import { writeEssay, searchEssays, setEssayLockCode } from '../storage/essays'
import {
  createSnackReply,
  createSyzygyPost,
  createSyzygyReply,
  fetchSnackPosts,
  fetchSnackReplies,
  fetchSyzygyPosts,
  fetchSyzygyReplies,
  updateMemory,
} from '../storage/supabaseSync'
import { vfetch, isVpsConfigured, isPiReviewEnabled } from '../storage/vpsConfig'
import { supabase } from '../supabase/client'
import {
  savePendingProactive,
  scheduleProactiveNotification,
  shouldScheduleProactive,
} from '../storage/proactiveNotification'
import { chinaClockToDelayMinutes } from '../utils/time'
import { getImageCaption } from '../storage/imageCaptions'
import { syncPeriodWidgetFromDb } from '../storage/periodWidget'
import { getDeviceState } from '../storage/deviceState'
import { runSandboxCode } from '../storage/sandbox'
import { saveToy } from '../storage/toybox'
import { extractArtifactCode } from '../utils/artifact'
import { saveToAlbum, fetchAlbum } from '../storage/album'
import { tidyOldImages, listStoredPhotos, chatImagePublicUrl } from '../storage/imageUpload'
import type { StreamingToolCall } from './chatRequest'

export async function executeChatTool(
  tc: StreamingToolCall,
  { messagesRef, sessionId, user, actualModel, assistantContent, setToolStatus, addChatFile }: {
    messagesRef: { current: ChatMessage[] }
    sessionId: string
    user: User | null
    actualModel: string
    assistantContent: string
    setToolStatus: (value: string) => void
    addChatFile: (file: ChatFile) => void
  },
): Promise<string> {
  const companionResult = await executeCompanionTool(tc, {
    supabase, user, sessionId, messagesRef, actualModel, setToolStatus,
    listMemoryBookmarks, saveMemoryBookmark, writeEssay, searchEssays, setEssayLockCode,
    createSnackReply, createSyzygyPost, createSyzygyReply, fetchSnackPosts, fetchSnackReplies,
    fetchSyzygyPosts, fetchSyzygyReplies, updateMemory, saveToAlbum, fetchAlbum,
    listStoredPhotos, chatImagePublicUrl, getImageCaption,
    onPeriodChange: () => { void syncPeriodWidgetFromDb({ force: true }) },
  })
  if (companionResult !== undefined) return companionResult
  if (tc.function.name === 'manage_checklist') {
    const { action, id, text, done, offset } = JSON.parse(tc.function.arguments || '{}') as {
      action?: unknown; id?: unknown; text?: unknown; done?: unknown; offset?: unknown
    }
    if (action === 'list') {
      const from = typeof offset === 'number' && Number.isSafeInteger(offset) ? Math.max(0, offset) : 0
      const items = (await readChecklist(user?.id)).sort((a, b) => Number(a.done) - Number(b.done))
      const end = from + 30
      return JSON.stringify({ items: items.slice(from, end), next_offset: end < items.length ? end : null })
    }
    if (action === 'add' && typeof text === 'string') {
      return JSON.stringify({ ok: true, item: await addChecklistItem(user?.id, text) })
    }
    if (action === 'set_done' && typeof id === 'string' && typeof done === 'boolean') {
      return JSON.stringify({ ok: true, item: await setChecklistItemDone(user?.id, id, done) })
    }
    throw new Error('请提供有效的备忘录操作。')
  }

  if (tc.function.name === 'write_chat_file') {
    const { name, content } = JSON.parse(tc.function.arguments || '{}') as { name?: unknown; content?: unknown }
    const file = createChatFile(name, content)
    addChatFile(file)
    return JSON.stringify({ ok: true, name: file.name })
  }

  const readResult = await executeReadTool(supabase, tc.function, setToolStatus)
  if (readResult !== undefined) {
    return readResult
  } else if (tc.function.name === 'run_code') {
    let args: { language?: 'python' | 'javascript'; code?: string; timeout_seconds?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 run_code 参数失败', jsonError)
    }
    const language = args.language === 'javascript' ? 'javascript' : 'python'
    const codeSnippet = String(args.code ?? '')
    setToolStatus(`🧪 沙盒执行 ${language}…`)
    const out = await runSandboxCode({
      language,
      code: codeSnippet,
      timeout_seconds: typeof args.timeout_seconds === 'number' ? args.timeout_seconds : undefined,
    })
    return JSON.stringify(out)
  } else if (tc.function.name === 'schedule_call' && supabase) {
    // 📞 预约拨号：写未来生效的 call_invites，到点客户端轮询响铃。
    let args: { delay_minutes?: number; reason?: string; at_time?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 schedule_call 参数失败', jsonError)
    }
    const callReason = String(args.reason ?? '').trim()
    // at_time（北京时间钟点）优先，客户端换算，免得模型算错
    let delayMin = Math.max(1, Math.min(1440, Number(args.delay_minutes) || 10))
    let callTimeErr: string | null = null
    if (args.at_time) {
      const mins = chinaClockToDelayMinutes(String(args.at_time))
      if (mins == null) callTimeErr = 'at_time 格式看不懂，用 "HH:MM" 或 "YYYY-MM-DD HH:MM"，按北京时间'
      else if (mins < 1) callTimeErr = '那个时间点已经过去了'
      else if (mins > 1440) callTimeErr = '目前只能约 24 小时以内的'
      else delayMin = mins
    }
    if (callTimeErr) {
      return JSON.stringify({ error: callTimeErr })
    } else if (!callReason) {
      return JSON.stringify({ error: 'reason 为空，没有约成' })
    } else if (!user) {
      return JSON.stringify({ error: '未登录，无法预约' })
    } else if (getCallConfig().dnd) {
      return JSON.stringify({ error: '她开着勿扰，现在约不了电话' })
    } else {
      setToolStatus('📞 约了个电话…')
      const res = await createScheduledCallInvite(user.id, callReason, delayMin)
      return 'error' in res
        ? JSON.stringify({ error: res.error })
        : JSON.stringify({ ok: true, rings_at: res.fireAt, in_minutes: delayMin })
    }
  } else if (tc.function.name === 'tidy_images' && supabase) {
    // 🧹 整理老照片：删超过 N 天且没进相册的图，相册收藏永远保护。
    let args: { days?: number; dry_run?: boolean } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 tidy_images 参数失败', jsonError)
    }
    const days = Math.max(7, Number(args.days) || 30)
    const dryRun = args.dry_run === true
    setToolStatus(dryRun ? '🧹 数数有多少老照片…' : '🧹 整理老照片…')
    try {
      const r = await tidyOldImages(days, dryRun)
      const mb = (r.freedBytes / 1048576).toFixed(1)
      return JSON.stringify({
        dry_run: dryRun,
        ...(dryRun ? { would_remove: r.removed } : { removed: r.removed }),
        approx_mb: mb,
        kept: r.kept,
        protected_by_album: r.protectedByAlbum,
        older_than_days: days,
      })
    } catch (tidyError) {
      return JSON.stringify({
        error: tidyError instanceof Error ? tidyError.message : String(tidyError),
      })
    }
  } else if (tc.function.name === 'schedule_proactive_message') {
    let args: { text?: string; delay_minutes?: number; persist?: boolean; at_time?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 schedule_proactive_message 失败', jsonError)
    }
    const proText = (args.text ?? '').trim()
    // at_time（北京时间钟点）优先：客户端换算成延迟，免得模型算错。
    let delayMin = Math.max(1, Math.min(1440, Number(args.delay_minutes) || 60))
    let timeErr: string | null = null
    if (args.at_time) {
      const mins = chinaClockToDelayMinutes(String(args.at_time))
      if (mins == null) timeErr = 'at_time 格式看不懂，用 "HH:MM"（如 08:00）或 "YYYY-MM-DD HH:MM"，按北京时间'
      else if (mins < 1) timeErr = '那个时间点已经过去了，改个未来的时间'
      else if (mins > 1440) timeErr = '目前只能定 24 小时以内的'
      else delayMin = mins
    }
    const persist = args.persist === true
    if (timeErr) {
      return JSON.stringify({ ok: false, error: timeErr })
    } else if (proText && shouldScheduleProactive(delayMin * 60 * 1000)) {
      const delayMs = delayMin * 60 * 1000
      const fireAt = Date.now() + delayMs
      // 跨窗口失忆去重：模型看不到自己前几轮/前几天约过什么
      // （tool_calls 不回传历史），所以在执行时查一遍服务端
      // 未发队列。相同内容、或同 persist 且触发时间相近的，
      // 视为重复——不新建，把已有的那条告诉模型。
      const fmtLocal = (iso: string) =>
        new Date(iso).toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai',
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        })
      let existingUnsent: Array<{ id: string; text: string; fire_at: string; persist: boolean }> = []
      if (supabase && user) {
        const { data: unsentRows } = await supabase
          .from('proactive_queue')
          .select('id,text,fire_at,persist')
          .eq('user_id', user.id)
          .eq('sent', false)
        existingUnsent = (unsentRows ?? []) as typeof existingUnsent
      }
      const dup = existingUnsent.find(
        (row) =>
          row.text.trim() === proText ||
          (row.persist === persist &&
            Math.abs(new Date(row.fire_at).getTime() - fireAt) < 15 * 60 * 1000),
      )
      if (dup) {
        setToolStatus('⏰ 已有相近预约，跳过重复创建')
        return JSON.stringify({
          ok: true,
          already_scheduled: true,
          existing: {
            text: dup.text,
            fire_at_local: fmtLocal(dup.fire_at),
            persist: dup.persist,
          },
          note: '已有一条内容或时间相近的待发预约，本次没有重复创建。请在回复里如实告诉用户已经约过了。如果确实需要再加一条，请换明显不同的时间或内容重新调用。',
        })
      } else {
      const proEntry: import('../storage/proactiveNotification').PendingProactive = {
        sessionId,
        text: proText,
        fireAt,
        persist,
      }
      // Register in proactive_queue so the server cron can deliver
      // it into Supabase at fire time even if the app stays closed
      // (and keep it warm in the keepalive cache). The client claims
      // the same row on next open, so only one insert ever happens.
      if (supabase && user) {
        const { data: qRow } = await supabase
          .from('proactive_queue')
          .insert({
            user_id: user.id,
            session_id: sessionId,
            text: proText,
            fire_at: new Date(fireAt).toISOString(),
            persist,
          })
          .select('id')
          .single()
        if (qRow?.id) proEntry.queueId = qRow.id as string
      }
      savePendingProactive(proEntry)
      void scheduleProactiveNotification(proText, delayMs, { persist })
      setToolStatus(
        persist
          ? `⏰ 已锁定提醒：${delayMin} 分钟后`
          : `📨 已预设 ${delayMin} 分钟后的消息`,
      )
      return JSON.stringify({
        ok: true,
        scheduled_at: new Date(fireAt).toISOString(),
        delay_minutes: delayMin,
        persist,
        // 让模型知道除了这条之外还挂着什么，避免下一次盲约。
        ...(existingUnsent.length > 0
          ? {
              other_pending: existingUnsent.map((row) => ({
                text: row.text.slice(0, 60),
                fire_at_local: fmtLocal(row.fire_at),
                persist: row.persist,
              })),
            }
          : {}),
      })
      }
    } else {
      return JSON.stringify({
        ok: false,
        reason: 'missing_text',
      })
    }
  } else if (tc.function.name === 'get_device_state') {
    setToolStatus('🔋 查手机状态…')
    try {
      const state = await getDeviceState()
      return JSON.stringify(state)
    } catch (deviceErr) {
      return JSON.stringify({
        error: deviceErr instanceof Error ? deviceErr.message : String(deviceErr),
      })
    }
  } else if (tc.function.name === 'play_music' && supabase) {
    let args: { query?: string } = {}
    try { args = JSON.parse(tc.function.arguments || '{}') } catch { /* keep {} */ }
    const queryLabel = (args.query ?? '').toString().trim().slice(0, 40)
    setToolStatus(queryLabel ? `🎵 搜歌：${queryLabel}…` : '🎵 搜歌…')
    const { data: musicData, error: musicErr } = await supabase.functions.invoke('netease_search', {
      body: { query: args.query },
    })
    if (!musicErr && Array.isArray(musicData?.results) && musicData.results.length > 0) {
      const song = musicData.results[0] as { id: number; name: string; artist: string; duration_seconds: number }
      try {
        const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
        // Correct format confirmed: path-style ID + ?autoplay=1.
        // Without autoplay=1 the app only navigates to the song
        // page but never starts playing.
        await MediaControlPlugin.openUrl({
          url: `orpheus://song/${song.id}/?autoplay=1`,
          packageName: 'com.netease.cloudmusic',
        })
      } catch (openErr) {
        console.warn('打开网易云失败', openErr)
      }
      return JSON.stringify({ status: 'playing', song: song.name, artist: song.artist, id: song.id })
    } else {
      return JSON.stringify({ error: musicErr?.message ?? '没有找到这首歌' })
    }
  } else if (tc.function.name === 'control_media') {
    let args: { action?: string } = {}
    try { args = JSON.parse(tc.function.arguments || '{}') } catch { /* keep {} */ }
    const actionLabel: Record<string, string> = { play: '继续', pause: '暂停', next: '下一首', previous: '上一首' }
    setToolStatus(`⏯ ${actionLabel[args.action ?? ''] ?? args.action}…`)
    try {
      const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
      await MediaControlPlugin.control({ action: args.action ?? 'pause' })
      return JSON.stringify({ ok: true, action: args.action })
    } catch (mediaErr) {
      return JSON.stringify({ error: String(mediaErr) })
    }
  } else if (tc.function.name === 'get_now_playing') {
    setToolStatus('🎧 看看在放什么…')
    try {
      const { MediaControlPlugin } = await import('../plugins/MediaControlPlugin')
      const perm = await MediaControlPlugin.hasPermission()
      if (!perm.granted) {
        // Pop the settings page so the user can flip the toggle,
        // and tell Claude to guide them rather than silently fail.
        try { await MediaControlPlugin.requestPermission() } catch { /* ignore */ }
        return JSON.stringify({
          error: 'NO_PERMISSION',
          hint: '需要用户在「设置 → 通知使用权」里给 Nimbus 打勾，已自动弹出设置页，请引导用户开启后重试',
        })
      } else {
        const np = await MediaControlPlugin.getNowPlaying()
        return JSON.stringify(np)
      }
    } catch (npErr) {
      return JSON.stringify({ error: String(npErr) })
    }
  } else if (tc.function.name === 'save_toy' && supabase && user) {
    // 🧸 小机自主收藏小玩具。模型只起名字/写理由，代码由前端抠：
    // 优先当前回合正文（它一般是刚写完就收），退而扫历史里最近
    // 一条带 ```html 的 assistant 消息。同 code 已收藏 →
    // already_saved（防它忘了自己收过）。
    let args: { title?: string; note?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 save_toy 参数失败', jsonError)
    }
    const toyTitle = String(args.title ?? '').trim()
    if (!toyTitle) {
      return JSON.stringify({ error: 'title 不能为空，给玩具起个名字' })
    } else {
      let toyCode = extractArtifactCode(assistantContent)
      if (!toyCode) {
        for (let i = messagesRef.current.length - 1; i >= 0; i -= 1) {
          const m = messagesRef.current[i]
          if (m.role !== 'assistant') continue
          toyCode = extractArtifactCode(m.content)
          if (toyCode) break
        }
      }
      if (!toyCode) {
        return JSON.stringify({
          error: '对话里没找到小玩具（```html 代码块）。先把玩具做出来再收藏。',
        })
      } else {
        setToolStatus('🧸 收进玩具库…')
        const res = await saveToy(
          user.id,
          toyTitle,
          toyCode,
          String(args.note ?? '').trim() || null,
        )
        return 'already_saved' in res
            ? JSON.stringify({
                already_saved: true,
                title: res.already_saved.title,
                note: '这个玩具之前已经收藏过了，玩具库里就是它。',
              })
            : JSON.stringify({
                saved: true,
                title: res.saved.title,
                note: '已收进玩具库（记忆库 → 🧸），她随时能翻出来玩。',
              })
      }
    }
  } else if (tc.function.name === 'pi_review' && isPiReviewEnabled()) {
    const { action, task, id } = JSON.parse(tc.function.arguments || '{}')
    if (action === 'start' && typeof task === 'string' && task.trim()) {
      setToolStatus('正在提交 Pi 代码检查…')
      const latestUserMessage = messagesRef.current.filter((message) => message.sessionId === sessionId && message.role === 'user').at(-1)
      const requestId = [sessionId, latestUserMessage?.clientId ?? latestUserMessage?.id, tc.id].join(':')
      const response = await vfetch('/api/pi-review/jobs', {
        method: 'POST',
        body: JSON.stringify({ task, requestId }),
        signal: AbortSignal.timeout(10_000),
      })
      return JSON.stringify(await response.json())
    }
    if (action === 'status' && typeof id === 'string' && id) {
      setToolStatus('正在查询 Pi 检查结果…')
      const response = await vfetch(`/api/pi-review/jobs/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
      return JSON.stringify(await response.json())
    }
    return JSON.stringify({ ok: false, error: '请提供检查任务，或用任务编号查询进度。' })
  } else if (tc.function.name === 'vps_browse' && isVpsConfigured()) {
    setToolStatus('🌐 Browsing…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/browser/fetch', {
      method: 'POST',
      body: JSON.stringify({ url: args.url, extractText: true, waitFor: args.waitFor }),
    })
    const data = await res.json()
    return JSON.stringify(res.ok ? data : { error: data.error || `Error ${res.status}` })
  } else if (tc.function.name === 'vps_status' && isVpsConfigured()) {
    setToolStatus('📊 Checking VPS…')
    const res = await vfetch('/api/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_exec_sql' && isVpsConfigured()) {
    setToolStatus('🗄 Running SQL…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/db/query', {
      method: 'POST',
      body: JSON.stringify({ sql: args.sql }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_file_read' && isVpsConfigured()) {
    setToolStatus('📄 Reading file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/read', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_git_status' && isVpsConfigured()) {
    setToolStatus('🔀 Git status…')
    const res = await vfetch('/api/git/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_file_write' && isVpsConfigured()) {
    setToolStatus('📝 Writing file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/write', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath, content: args.content }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_exec' && isVpsConfigured()) {
    setToolStatus('⚙️ Running command…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/exec', {
      method: 'POST',
      body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_service_restart' && isVpsConfigured()) {
    setToolStatus('♻️ Restarting service…')
    const args = JSON.parse(tc.function.arguments || '{}')
    try {
      const res = await vfetch('/api/service/restart', {
        method: 'POST',
        body: JSON.stringify({ name: args.name }),
      })
      return JSON.stringify(await res.json())
    } catch {
      // Connection drops as the service is replaced — that's expected/success.
      return JSON.stringify({ ok: true, message: 'Restart command sent; connection dropped as service restarts (expected).' })
    }
    } else if (tc.function.name === 'vps_exec_async' && isVpsConfigured()) {
   setToolStatus('🚀 Starting background task…')
   const args = JSON.parse(tc.function.arguments || '{}')
   const res = await vfetch('/api/exec/async', {
   method: 'POST',
   body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms, detach: args.detach }),
    })
  return JSON.stringify(await res.json())
 } else if (tc.function.name === 'vps_task_status' && isVpsConfigured()) {
   setToolStatus('📋 Checking task…')
   const args = JSON.parse(tc.function.arguments || '{}')
   const res = await vfetch(`/api/exec/status/${encodeURIComponent(args.id)}`)
   return JSON.stringify(await res.json())
 } else if (tc.function.name === 'vps_task_kill' && isVpsConfigured()) {
  setToolStatus('🛑 Killing task…')
  const args = JSON.parse(tc.function.arguments || '{}')
  const res = await vfetch(`/api/exec/kill/${encodeURIComponent(args.id)}`, { method: 'POST' })
  return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_llm_call' && isVpsConfigured()) {
    setToolStatus('🤖 Calling sub-model…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/llm/call', {
      method: 'POST',
      body: JSON.stringify({ prompt: args.prompt, model: args.model, system: args.system, max_tokens: args.max_tokens, temperature: args.temperature }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_create' && isVpsConfigured()) {
    setToolStatus('📅 Creating schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/create', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, cron: args.cron, task: args.task }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_list' && isVpsConfigured()) {
    setToolStatus('📋 Listing schedules…')
    const res = await vfetch('/api/schedule/list')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_delete' && isVpsConfigured()) {
    setToolStatus('🗑 Deleting schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/delete', {
      method: 'POST',
      body: JSON.stringify({ id: args.id }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_notify' && isVpsConfigured()) {
    setToolStatus('🔔 Sending notification…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/notify/send', {
      method: 'POST',
      body: JSON.stringify({ title: args.title, body: args.body, priority: args.priority }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_write' && isVpsConfigured()) {
    setToolStatus('📓 Writing journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/journal/write', {
      method: 'POST',
      body: JSON.stringify({ type: args.type, content: args.content, tags: args.tags }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_read' && isVpsConfigured()) {
    setToolStatus('📖 Reading journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const params = new URLSearchParams()
    if (args.type) params.set('type', args.type)
    if (args.tag) params.set('tag', args.tag)
    if (args.search) params.set('search', args.search)
    if (args.limit) params.set('limit', String(args.limit))
    const qs = params.toString()
    const res = await vfetch(`/api/journal/read${qs ? '?' + qs : ''}`)
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_search' && isVpsConfigured()) {
    setToolStatus('🔍 Searching code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/search', {
      method: 'POST',
      body: JSON.stringify({ pattern: args.pattern, path: args.path, glob: args.glob, context: args.context }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_find' && isVpsConfigured()) {
    setToolStatus('📂 Finding files…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/find', {
      method: 'POST',
      body: JSON.stringify({ pattern: args.pattern, searchPath: args.searchPath, type: args.type }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_edit' && isVpsConfigured()) {
    setToolStatus('✏️ Editing code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/edit', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath, oldString: args.oldString, newString: args.newString, replaceAll: args.replaceAll }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_list_tools' && isVpsConfigured()) {
    setToolStatus('🧰 读取 curwe 工具…')
    const res = await vfetch('/api/curwe/tools')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_tool' && isVpsConfigured()) {
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🧰 curwe: ${(args.name ?? '').slice(0, 40)}…`)
    const res = await vfetch('/api/curwe/call', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, arguments: args.arguments ?? {} }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name.startsWith('mcp__') && isVpsConfigured()) {
    // Route an MCP tool call back to its server via the backend.
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🔌 ${tc.function.name.replace(/^mcp__[^_]+__/, '')}…`)
    const res = await vfetch('/api/mcp/call', {
      method: 'POST',
      body: JSON.stringify({ name: tc.function.name, arguments: args }),
    })
    return JSON.stringify(await res.json())
  } else {
    return JSON.stringify({ error: `unsupported tool: ${tc.function.name}` })
  }
}
