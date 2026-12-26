import { useBackgroundChat } from './chat/useBackgroundChat'
import { createForegroundGate } from './navigation/foregroundGate'
import { useReplyBatch } from './chat/useReplyBatch'
import { useChatComposer } from './chat/useChatComposer'
import { useChatSend } from './chat/useChatSend'
import { createClientId, mergeMessages, sortMessages } from './chat/messageState'
import { Suspense, lazy, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import type { User } from '@supabase/supabase-js'
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import ChatPage, { type ChatPageProps } from './pages/ChatPage'
import { ChatStream } from './chat/ChatStream'
import AuthPage from './pages/AuthPage'
import SessionsDrawer from './components/SessionsDrawer'
import ConfirmDialog from './components/ConfirmDialog'
import type { ChatMessage, ChatSession, MessageAttachment, UserSettings } from './types'
import { usePendingShare } from './hooks/useShareReceiver'
import { hydrateTtsConfig } from './storage/ttsConfig'
import { handleCallNotificationAction } from './storage/callConfig'
import { getKeepaliveEnabled, setKeepaliveEnabledPref, hydrateKeepalivePref } from './storage/keepalivePref'
import {
  hydrateMood,
  loadRemoteMood,
} from './storage/moodSystem'
import {
  buildReactionExcerpt,
  buildUserReactionContent,
  extractReaction,
} from './storage/reactions'
import {
  createSession,
  loadSnapshot,
  renameSession,
  setSessionArchiveState,
  setSnapshot,
  updateSessionOverride,
  updateSessionReasoningOverride,
  waitForStorage,
} from './storage/chatStorage'
import {
  createDefaultSettings,
  ensureUserSettings,
  saveSnackSystemPrompt,
  saveSyzygyPostSystemPrompt,
  saveSyzygyReplySystemPrompt,
  updateUserSettings,
} from './storage/userSettings'
import {
  addRemoteMessage,
  createRemoteSession,
  deleteRemoteMessages,
  deleteRemoteSession,
  fetchRemoteMessages,
  fetchRemoteSessions,
  fetchSessionMessageCounts,
  fetchSessionRecentMessages,
  type SessionHistoryCursor,
  renameRemoteSession,
  updateRemoteSessionArchiveState,
  updateRemoteSessionOverride,
  updateRemoteSessionReasoningOverride,
} from './storage/supabaseSync'
import { vfetch, isVpsConfigured, isBackgroundChatEnabled } from './storage/vpsConfig'
import { hasSupabaseConfig, subscribeSupabaseConfigChange, supabase } from './supabase/client'
import {
  cancelProactiveNotification,
  clearPendingProactive,
  clearPersistProactive,
  readPendingProactive,
  readPersistProactive,
  scheduleProactiveNotification,
} from './storage/proactiveNotification'
import { setupBackgroundPoll } from './storage/backgroundPoll'
import { LocalNotifications } from '@capacitor/local-notifications'
import './App.css'
import { AppNavigation } from './navigation'
import { ChatLanding, LifePage, ProfilePage } from './pages/BlueHourPages'
// Heavy routes are code-split — only the active route's chunk loads.
// Keep AuthPage and ChatPage statically imported (they're hit immediately).
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const MomentsPage = lazy(() => import('./pages/MomentsPage'))
const MemoryVaultPage = lazy(() => import('./pages/MemoryVaultPage'))
const ChecklistPage = lazy(() => import('./pages/ChecklistPage'))
const CheckinPage = lazy(() => import('./pages/CheckinPage'))
const HealthSyncPage = lazy(() => import('./pages/HealthSyncPage'))
const ExportPage = lazy(() => import('./pages/ExportPage'))
const ServiceMaintenancePage = lazy(() => import('./pages/ServiceMaintenancePage'))
const HomePage = lazy(() => import('./pages/HomePage'))
const HomeLayoutSettingsPage = lazy(() => import('./pages/HomeLayoutSettingsPage'))
const UsagePage = lazy(() => import('./pages/UsagePage'))
const ConsolePage = lazy(() => import('./pages/ConsolePage'))
import {
  resolveSnackSystemOverlay,
  resolveSyzygyPostPrompt,
  resolveSyzygyReplyPrompt,
} from './constants/aiOverlays'
import { resolveModelId } from './utils/modelResolver'
import { fetchOpenRouter } from './api/openrouter'
import { convertOpenAiRequestToAnthropic } from './api/anthropic'
import { API_ROUTE_CHANGED, getActiveProvider, getProviderConfig, getAnthropicKeepaliveKey } from './storage/apiProvider'
import { syncWakeChatRoute } from './storage/autonomousWake'
import { syncImageCaptionsFromCloud } from './storage/imageCaptions'
import {
  setRemoteStickerCache,
  getRemotePacks,
  type RemotePackMap,
} from './storage/stickers'
import { maybeAutoSyncHealth } from './storage/healthSync'
import { syncPeriodWidgetFromDb } from './storage/periodWidget'
import { fetchCurrentWeather } from './storage/weather'
import { refreshEnvSnapshot } from './storage/envState'
import { requestBluetoothName } from './plugins/EnvState'
import { syncStatusBarToColor } from './storage/statusBar'
import { App as CapacitorApp } from '@capacitor/app'
import { compressIfNeeded, clearCompressionCache, getCompressionTriggerTokens } from './storage/conversationCompression'

const MEMORY_EXTRACT_RECENT_MESSAGES = 24
const AUTO_EXTRACT_USER_TURN_INTERVAL = 12
const AUTO_EXTRACT_COOLDOWN_MS = 10 * 60 * 1000
const AUTO_EXTRACT_PENDING_LIMIT = 50
// 压缩挖矿单次最多喂给 memory-extract 的消息数：正常游标步进一次折叠
// ~40 条；只有游标重建（手动压缩/长期卡死后恢复）才可能一次折叠上百条，
// 截尾防止把抽取函数噎住。
const COMPRESS_FOLD_EXTRACT_MAX = 80

type ExtractMessageInput = { role: string; content: string }

const buildRecentExtractionMessages = (
  sessionId: string,
  messages: ChatMessage[],
  limit: number,
): ExtractMessageInput[] => {
  const scoped = messages
    .filter((message) => message.sessionId === sessionId && message.content.trim().length > 0)
    .sort(
      (a, b) =>
        new Date(a.clientCreatedAt ?? a.createdAt).getTime() -
          new Date(b.clientCreatedAt ?? b.createdAt).getTime() ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    )
  return scoped.slice(-limit).map((message) => ({ role: message.role, content: message.content }))
}

const sortSessions = (sessions: ChatSession[]) =>
  [...sessions].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  )

const selectMostRecentSession = (sessions: ChatSession[]) => {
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

const defaultOpenRouterModel = 'openrouter/auto'
// Storage init is now async (IndexedDB). Start with empty state; the
// useEffect below fills it once IDB has loaded (~10–50 ms on device).
const initialSnapshot = { sessions: [] as ChatSession[], messages: [] as ChatMessage[] }

// 每会话真实 prompt_tokens 的持久化（2026-07-22）：原先只在内存 ref 里，
// App 被后台杀掉重启后第一条消息只能靠客户端估算兜底（估算看不见工具
// schema 那 ~27k）。存 localStorage，重启后压缩触发继续拿真值。
const LAST_PROMPT_TOKENS_LS_KEY = 'nimbus.lastServerPromptTokens'
let lastPromptTokensStore: Map<string, number> | null = null
const loadLastPromptTokensStore = (): Map<string, number> => {
  if (lastPromptTokensStore) return lastPromptTokensStore
  let restored = new Map<string, number>()
  try {
    const raw = localStorage.getItem(LAST_PROMPT_TOKENS_LS_KEY)
    if (raw) {
      restored = new Map(
        Object.entries(JSON.parse(raw) as Record<string, unknown>).flatMap(([k, v]) =>
          typeof v === 'number' && Number.isFinite(v) ? [[k, v] as [string, number]] : [],
        ),
      )
    }
  } catch {
    // 坏数据当没有，从空 Map 重来。
  }
  lastPromptTokensStore = restored
  return restored
}
const persistLastPromptTokensStore = (map: Map<string, number>) => {
  try {
    localStorage.setItem(LAST_PROMPT_TOKENS_LS_KEY, JSON.stringify(Object.fromEntries(map)))
  } catch {
    // 写不进（隐私模式/配额）就算了，最多退化回重启丢数的旧行为。
  }
}

const App = () => {
  const location = useLocation()
  const [sessions, setSessions] = useState<ChatSession[]>(initialSnapshot.sessions)
  const [messages, setMessages] = useState<ChatMessage[]>(initialSnapshot.messages)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [remoteStickerPacks, setRemoteStickerPacks] = useState<RemotePackMap>(() => getRemotePacks())
  const [isStreaming, setIsStreaming] = useState(false)
  const [toolStatus, setToolStatus] = useState('')
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null)
  const [settingsReady, setSettingsReady] = useState(false)
  const [sessionsReady, setSessionsReady] = useState(false)
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null)
  const [chatError, setChatError] = useState<string | null>(null)
  // Warning shown when an image's text-description (caption) fails to generate,
  // so the user knows that image keeps being sent as raw, token-heavy base64.
  const [imageCaptionWarning, setImageCaptionWarning] = useState<string | null>(null)
  // Guards the cloud caption-sync effect from re-firing a full-table fetch on
  // every Supabase token refresh (same pattern as lastLoadedUserIdRef below).
  const syncedCaptionsUserRef = useRef<string | null>(null)
  // Tracks which user.id we've already done the initial remote load for.
  // Supabase fires onAuthStateChange on every token refresh (same user, new
  // object reference) which re-runs the loadRemote effect. We only want to
  // pre-hydrate from localStorage on the first load per user; subsequent
  // re-runs should silently merge fresh Supabase data without touching state.
  const lastLoadedUserIdRef = useRef<string | null>(null)
  const [supabaseConfigured, setSupabaseConfigured] = useState(() => hasSupabaseConfig())
  const sessionsRef = useRef(sessions)
  const messagesRef = useRef(messages)
  const historyRevisionRef = useRef(0)
  const activeChatStreamRef = useRef<ChatStream | null>(null)
  // Keepalive: stash a snapshot of the last successful request body so we
  // can ping it ~55 min later (just before 1h cache TTL expires) with
  // max_tokens: 0 to refresh the cache cheaply.
  const keepaliveTimerRef = useRef<number | null>(null)
  const keepaliveBodyRef = useRef<Record<string, unknown> | null>(null)
  const keepaliveRouteRef = useRef<string | null>(null)
  const keepaliveControllerRef = useRef<AbortController | null>(null)
  // Initialise from the durable pref's in-memory value (hydrated on startup
  // below). Defaults to ON until hydration lands, then the effect syncs the
  // real persisted value — so toggling off survives a background kill.
  // ── Autonomous busy state ──────────────────────────────────────────
  const [autonomousBusy, setAutonomousBusy] = useState(false)
  useEffect(() => {
    if (!isVpsConfigured()) return
    let cancelled = false
    const poll = async () => {
      try {
        const res = await vfetch('/api/autonomous-status')
        if (!cancelled && res.ok) {
          const j = await res.json()
          setAutonomousBusy(!!j.busy)
        }
      } catch { /* ignore */ }
    }
    poll()
    const id = setInterval(poll, 5000) // check every 5s
    return () => { cancelled = true; clearInterval(id) }
  }, [])

  const [keepaliveEnabled, setKeepaliveEnabled] = useState(() => getKeepaliveEnabled())
  const keepaliveEnabledRef = useRef(keepaliveEnabled)
  keepaliveEnabledRef.current = keepaliveEnabled
  const handleToggleKeepalive = useCallback(() => {
    setKeepaliveEnabled((v) => {
      const next = !v
      setKeepaliveEnabledPref(next) // persist so it survives restart / bg kill
      if (!next) {
        // Turning OFF must also stop the SERVER-side keepalive, not just the
        // client timer — the pg_cron edge function pings cache_keepalive_state
        // every 5min regardless of this toggle. Cancel the pending client timer
        // and delete this user's server snapshot so the cron has nothing to ping.
        if (keepaliveTimerRef.current !== null) {
          window.clearTimeout(keepaliveTimerRef.current)
          keepaliveTimerRef.current = null
        }
        keepaliveControllerRef.current?.abort()
        keepaliveControllerRef.current = null
        if (supabase && user) {
          void supabase.from('cache_keepalive_state').delete().eq('user_id', user.id)
            .then(({ error }) => { if (error) console.warn('停用保活：删除服务端快照失败', error) })
        }
      } else if (keepaliveBodyRef.current && keepaliveRouteRef.current === getAnthropicKeepaliveKey() && keepaliveRouteRef.current) {
        // Turning ON with a cached body from the last chat: immediately start
        // the client timer and upsert the server snapshot so the cron can pick
        // it up. Without this, turning on keepalive between chats left a dead
        // zone — no timer, no snapshot — until the next chat completed.
        keepaliveEnabledRef.current = true // ref won't update until render
        scheduleKeepalive()
        if (supabase && user) {
          const activeProvider = getActiveProvider()
          const cfg = getProviderConfig(activeProvider)
          if (cfg.apiKey && cfg.baseUrl) {
            const isOR = activeProvider === 'openrouter'
            const authStyle = isOR ? 'bearer' : 'x-api-key'
            void (async () => {
              try {
                const anthropicBody = await convertOpenAiRequestToAnthropic(
                  keepaliveBodyRef.current as Parameters<typeof convertOpenAiRequestToAnthropic>[0],
                  { keepModelSlug: isOR },
                )
                if (getAnthropicKeepaliveKey() !== getAnthropicKeepaliveKey(cfg)) return
                const { error } = await supabase
                  .from('cache_keepalive_state')
                  .upsert({
                    user_id: user.id,
                    body: anthropicBody as unknown as Record<string, unknown>,
                    openrouter_key: cfg.apiKey,
                    provider: activeProvider,
                    base_url: cfg.baseUrl,
                    auth_style: authStyle,
                    last_chat_at: new Date().toISOString(),
                  })
                if (error) console.warn('开启保活：上传快照失败', error)
              } catch (err) {
                console.warn('开启保活：快照转换/上传异常', err)
              }
            })()
          }
        }
      }
      return next
    })
  }, [user])
  // Tracks when we last successfully fired a keepalive ping (timer-driven
  // or pre-warm). prewarmKeepaliveIfStale uses this to decide whether to
  // pre-warm on chat-page entry — avoids hammering when the timer has
  // recently fired or pre-warm has already run.
  const keepaliveLastPingedAtRef = useRef<number>(0)
  // Last REAL server prompt_tokens seen per session, keyed by sessionId. The
  // compression trigger uses this as ground truth instead of a client-side
  // token estimate — the estimate only counts systemPromptText + raw message
  // text, so it silently OMITS the tool schemas (~27k tokens) and every
  // per-message injection (time/health/mood/recall/toolDigest). MEASURED
  // 2026-07-09: a session whose real prompt was 86k estimated to only ~40k,
  // stayed under the 70k trigger, and never compressed — while an OLDER
  // session with more raw message text crossed the trigger on message volume
  // alone and looked fine, masking the bug. The server's prompt_tokens counts
  // everything the model actually saw, so it can't drift out of the real cost.
  const lastServerPromptTokensRef = useRef<Map<string, number>>(loadLastPromptTokensStore())
  // Same value as the ref above, mirrored into state so the chat-header
  // context-capacity progress bar re-renders when a turn updates it.
  const [ctxTokensBySession, setCtxTokensBySession] = useState<Record<string, number>>({})
  const insertPendingProactiveRef = useRef<
    (entry: { sessionId: string; text: string; fireAt: number; persist?: boolean; queueId?: string }) => Promise<void>
  >(async () => undefined)
  const settingsRef = useRef<UserSettings | null>(null)
  const fallbackSettings = useMemo(
    () => createDefaultSettings(user?.id ?? 'local'),
    [user?.id],
  )
  useEffect(() => {
    if (!user?.id || !supabase) return
    let timer: number | undefined
    let closed = false
    let pending = Promise.resolve()
    const syncRoute = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        pending = pending.then(async () => {
          if (!closed) await syncWakeChatRoute()
        }).catch((error) => console.warn('同步自主唤醒渠道失败', error))
      }, 150)
    }
    syncRoute()
    window.addEventListener(API_ROUTE_CHANGED, syncRoute)
    return () => {
      closed = true
      window.clearTimeout(timer)
      window.removeEventListener(API_ROUTE_CHANGED, syncRoute)
    }
  }, [user?.id])

  const activeSettings = userSettings ?? fallbackSettings
  const defaultModelId =
    activeSettings.defaultModel?.trim().length > 0
      ? activeSettings.defaultModel
      : defaultOpenRouterModel
  const enabledModels = useMemo(() => {
    const unique = new Set<string>()
    activeSettings.enabledModels.forEach((model) => unique.add(model))
    unique.add(defaultModelId)
    return Array.from(unique)
  }, [activeSettings.enabledModels, defaultModelId])

  const latestSession = useMemo(() => selectMostRecentSession(sessions), [sessions])
  const feedAiConfigBase = useMemo(() => ({
    // 朋友圈 (snacks / syzygy) generation is short social content —
    // a couple of sentences per post or reply. Extended thinking adds
    // latency + cost (2x input + write cost) with zero quality lift
    // for this use case. Hardcoded off, decoupled from the chat
    // reasoning toggle which previously bled through here.
    reasoning: false,
    temperature: activeSettings.temperature,
    topP: activeSettings.topP,
    maxTokens: activeSettings.maxTokens,
    systemPrompt: activeSettings.systemPrompt,
    snackSystemOverlay: resolveSnackSystemOverlay(activeSettings.snackSystemOverlay),
    syzygyPostSystemPrompt: resolveSyzygyPostPrompt(activeSettings.syzygyPostSystemPrompt),
    syzygyReplySystemPrompt: resolveSyzygyReplyPrompt(activeSettings.syzygyReplySystemPrompt),
  }), [activeSettings])
  const snackAiConfig = useMemo(() => ({
    ...feedAiConfigBase,
    model: resolveModelId('snack', { defaultModelId }),
  }), [defaultModelId, feedAiConfigBase])
  const syzygyAiConfig = useMemo(() => ({
    ...feedAiConfigBase,
    model: resolveModelId('syzygy', { defaultModelId }),
  }), [defaultModelId, feedAiConfigBase])
  // Restore the durable (Capacitor Preferences) TTS config into the sync
  // localStorage mirror on every app/WebView load, so chat voice bubbles and
  // the settings page see what was actually saved even if a recent localStorage
  // write was lost to an Android background kill.
  // Load chat data from IndexedDB. IDB is async so we start with empty state
  // and fill in once it's ready (~10-50ms). Supabase sync overwrites shortly
  // after, so the window where the user sees local-only data is very brief.
  useEffect(() => {
    void waitForStorage().then(() => {
      const snap = loadSnapshot()
      if (snap.sessions.length > 0 || snap.messages.length > 0) {
        setSessions(snap.sessions)
        setMessages(snap.messages)
      }
    })
  }, [])

  useEffect(() => {
    void hydrateTtsConfig()
    // Restore the persisted keepalive on/off state. Without this it defaulted
    // back to ON after every restart / Android background kill, re-enabling the
    // ping the user had turned off.
    void hydrateKeepalivePref().then((enabled) => setKeepaliveEnabled(enabled))
    // Restore the AI's persisted mood (local-first; Supabase override on login).
    void hydrateMood()
  }, [])

  // Re-hydrate image captions from the cloud on login. Without this a freshly
  // reinstalled app has an empty local caption cache, so every historical image
  // reverts to raw base64 and re-inflates context (hundreds of k tokens on a
  // relay that bills images by base64 size). See storage/imageCaptions.ts.
  useEffect(() => {
    // Only sync once per user — Supabase re-emits `user` (new object ref) on
    // every ~hourly token refresh; without this guard each refresh re-fetched
    // the whole image_captions table and rewrote localStorage.
    if (user && syncedCaptionsUserRef.current !== user.id) {
      syncedCaptionsUserRef.current = user.id
      void syncImageCaptionsFromCloud(user.id)
    }
  }, [user])

  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    settingsRef.current = userSettings
  }, [userSettings])

  const autoExtractStateRef = useRef<
    Record<string, { lastUserCount: number; lastExtractedAt: number }>
  >({})

  useEffect(() => {
    if (!user || !supabase || isStreaming || !activeSettings.autoMemoryExtractEnabled) return
    const sb = supabase
    const latestBySession = new Map<string, number>()
    messages.forEach((message) => {
      if (message.role !== 'user' || !message.content.trim()) return
      latestBySession.set(message.sessionId, (latestBySession.get(message.sessionId) ?? 0) + 1)
    })
    latestBySession.forEach((userCount, sessionId) => {
      if (userCount < AUTO_EXTRACT_USER_TURN_INTERVAL) return
      if (userCount % AUTO_EXTRACT_USER_TURN_INTERVAL !== 0) return
      const currentState = autoExtractStateRef.current[sessionId] ?? { lastUserCount: 0, lastExtractedAt: 0 }
      const now = Date.now()
      if (userCount <= currentState.lastUserCount) return
      if (now - currentState.lastExtractedAt < AUTO_EXTRACT_COOLDOWN_MS) return
      autoExtractStateRef.current[sessionId] = {
        lastUserCount: userCount,
        lastExtractedAt: currentState.lastExtractedAt,
      }
      const recentMsgs = buildRecentExtractionMessages(sessionId, messagesRef.current, MEMORY_EXTRACT_RECENT_MESSAGES)
      if (recentMsgs.length === 0) return
      void (async () => {
        const startMs = Date.now()
        let logEntry: {
          messages_scanned: number
          memories_extracted: number
          memories_inserted: number
          memories_skipped: number
          duration_ms: number
          error: string | null
        } = {
          messages_scanned: recentMsgs.length,
          memories_extracted: 0,
          memories_inserted: 0,
          memories_skipped: 0,
          duration_ms: 0,
          error: null,
        }
        try {
          const { count } = await sb
            .from('memory_entries')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', user.id)
            .eq('status', 'pending')
            .eq('is_deleted', false)
          if ((count ?? 0) >= AUTO_EXTRACT_PENDING_LIMIT) {
            logEntry.error = `待确认 ≥ ${AUTO_EXTRACT_PENDING_LIMIT}，跳过`
            logEntry.duration_ms = Date.now() - startMs
            await sb.from('memory_extract_log').insert({ user_id: user.id, ...logEntry })
            return
          }
          autoExtractStateRef.current[sessionId] = { lastUserCount: userCount, lastExtractedAt: Date.now() }
          const provider = getProviderConfig(activeSettings.memoryExtractProvider)
          const { data, error } = await sb.functions.invoke('memory-extract', {
            body: { recentMessages: recentMsgs, apiBase: provider.baseUrl, apiKey: provider.apiKey },
          })
          logEntry.duration_ms = Date.now() - startMs
          if (error) {
            logEntry.error = typeof error === 'object' && error !== null && 'message' in error
              ? String((error as { message: unknown }).message)
              : JSON.stringify(error)
          } else if (data && typeof data === 'object') {
            const d = data as { items?: unknown[]; inserted?: number; skipped?: number }
            logEntry.memories_extracted = Array.isArray(d.items) ? d.items.length : 0
            logEntry.memories_inserted = typeof d.inserted === 'number' ? d.inserted : 0
            logEntry.memories_skipped = typeof d.skipped === 'number' ? d.skipped : 0
          }
          await sb.from('memory_extract_log').insert({ user_id: user.id, ...logEntry })
        } catch (error) {
          logEntry.duration_ms = Date.now() - startMs
          logEntry.error = error instanceof Error ? error.message : String(error)
          console.warn('自动抽取记忆建议失败', error)
          try {
            await sb.from('memory_extract_log').insert({ user_id: user.id, ...logEntry })
          } catch {
            // ignore log write failure
          }
        }
      })()
    })
  }, [activeSettings.autoMemoryExtractEnabled, isStreaming, messages, user])

  // 压缩前挖矿（2026-07-22）：重摘要把一段对话揉成散文之前，把即将离开
  // 上下文的那段（旧游标→新游标）喂给 memory-extract 抽结构化记忆。
  // 分工：稳定事实沉淀进记忆库，散文摘要只管叙事线——摘要哪天写满了也
  // 丢不掉硬事实。fire-and-forget 不阻塞发送；pending 上限沿用自动抽取
  // 的闸门（满了就静默跳过，不刷日志）；不设冷却——游标 ~40 条才动一次，
  // 且每次喂的都是没抽过的新段落。
  const mineFoldedMessagesForMemory = useCallback(
    (folded: ChatMessage[]) => {
      if (!user || !supabase) return
      const settings = settingsRef.current ?? fallbackSettings
      if (!settings.autoMemoryExtractEnabled) return
      const sb = supabase
      const uid = user.id
      const recentMsgs: ExtractMessageInput[] = folded
        .filter((m) => m.content.trim().length > 0)
        .slice(-COMPRESS_FOLD_EXTRACT_MAX)
        .map((m) => ({ role: m.role, content: m.content }))
      if (recentMsgs.length === 0) return
      void (async () => {
        const startMs = Date.now()
        const logEntry = {
          messages_scanned: recentMsgs.length,
          memories_extracted: 0,
          memories_inserted: 0,
          memories_skipped: 0,
          duration_ms: 0,
          error: null as string | null,
        }
        try {
          const { count } = await sb
            .from('memory_entries')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', uid)
            .eq('status', 'pending')
            .eq('is_deleted', false)
          if ((count ?? 0) >= AUTO_EXTRACT_PENDING_LIMIT) return
          const provider = getProviderConfig(settings.memoryExtractProvider)
          const { data, error } = await sb.functions.invoke('memory-extract', {
            body: { recentMessages: recentMsgs, apiBase: provider.baseUrl, apiKey: provider.apiKey },
          })
          logEntry.duration_ms = Date.now() - startMs
          if (error) {
            logEntry.error =
              typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message: unknown }).message)
                : JSON.stringify(error)
          } else if (data && typeof data === 'object') {
            const d = data as { items?: unknown[]; inserted?: number; skipped?: number }
            logEntry.memories_extracted = Array.isArray(d.items) ? d.items.length : 0
            logEntry.memories_inserted = typeof d.inserted === 'number' ? d.inserted : 0
            logEntry.memories_skipped = typeof d.skipped === 'number' ? d.skipped : 0
          }
          await sb.from('memory_extract_log').insert({ user_id: uid, ...logEntry })
        } catch (error) {
          console.warn('压缩挖矿失败（不影响压缩与发送）', error)
        }
      })()
    },
    [user, fallbackSettings],
  )
  // ref 镜像：两个调用方（发送流程 / 手动压缩）都是依赖数组巨大的
  // useCallback，直接引用会有闭包过期问题——走 ref 永远拿到最新版。
  const mineFoldedMessagesForMemoryRef = useRef(mineFoldedMessagesForMemory)
  mineFoldedMessagesForMemoryRef.current = mineFoldedMessagesForMemory

  const applySnapshot = useCallback((nextSessions: ChatSession[], nextMessages: ChatMessage[]) => {
    const orderedSessions = sortSessions(nextSessions)
    const orderedMessages = sortMessages(nextMessages)
    sessionsRef.current = orderedSessions
    messagesRef.current = orderedMessages
    setSessions(orderedSessions)
    setMessages(orderedMessages)
    setSnapshot({ sessions: orderedSessions, messages: orderedMessages })
  }, [])

  const loadSessionHistory = useCallback(async (
    sessionId: string,
    before: SessionHistoryCursor | null,
    signal: AbortSignal,
  ) => {
    if (!user?.id || !supabase) return null

    const pageSize = 40
    const revision = historyRevisionRef.current
    let cursor = before
    let hasMore = false
    for (let page = 0; page < (before ? 8 : 1); page += 1) {
      const rows = await fetchSessionRecentMessages(sessionId, pageSize + 1, cursor, signal)
      if (signal.aborted) return null
      if (revision !== historyRevisionRef.current) throw new Error('聊天记录已变化，请重试')

      const batch = rows.slice(0, pageSize)
      hasMore = rows.length > pageSize
      cursor = batch.at(-1) ?? cursor
      const current = messagesRef.current
      const merged = mergeMessages(current, batch)
      if (merged !== current) applySnapshot(sessionsRef.current, merged)
      if (!hasMore || merged.length > current.length) break
    }
    return hasMore ? cursor : null
  }, [applySnapshot, user?.id])

  const publishStreamingMessages = useCallback((nextMessages: ChatMessage[]) => {
    messagesRef.current = nextMessages
    setMessages(nextMessages)
  }, [])

  const refreshRemoteSessions = useCallback(async () => {
    if (!user || !supabase) {
      return
    }
    const revision = historyRevisionRef.current
    setSyncing(true)
    try {
      const remoteSessions = await fetchRemoteSessions(user.id)
      if (revision !== historyRevisionRef.current) return
      const nextSessions = sortSessions(remoteSessions)
      applySnapshot(nextSessions, messagesRef.current)
      // 刷新抽屉时顺带更新真实条数（打开抽屉就会触发，见 drawerOpen effect）。
      void fetchSessionMessageCounts().then((counts) => {
        if (Object.keys(counts).length > 0) setRemoteMessageCounts(counts)
      })
    } catch (error) {
      console.warn('无法加载 Supabase 会话数据', error)
    } finally {
      setSyncing(false)
    }
  }, [applySnapshot, user])

  const refreshRemoteStickers = useCallback(async () => {
    if (!supabase || !user) return
    const { data } = await supabase
      .from('stickers')
      .select('name, url, pack, description')
      .eq('user_id', user.id)
    // Write through even when empty — after deleting the last sticker the
    // cache must not keep showing the stale pack.
    if (data) {
      setRemoteStickerCache(
        (data as Array<{ name: string; url: string; pack: string; description: string | null }>)
          .map((r) => ({ name: r.name, url: r.url, pack: r.pack, desc: r.description ?? '' })),
      )
      setRemoteStickerPacks(getRemotePacks())
    }
  }, [user])

  useEffect(() => {
    void refreshRemoteStickers()
  }, [refreshRemoteStickers])

  useEffect(() => {
    return subscribeSupabaseConfigChange(() => {
      setSupabaseConfigured(hasSupabaseConfig())
    })
  }, [])

  useEffect(() => {
    const background = getComputedStyle(document.documentElement).getPropertyValue('--blue-bg').trim()
    if (background) syncStatusBarToColor(background)
  }, [location.pathname])

  // Warm the weather cache on mount and refresh hourly. Each user message
  // snapshots the cache value at send time into its meta.
  useEffect(() => {
    void fetchCurrentWeather()
    const id = window.setInterval(() => {
      void fetchCurrentWeather()
    }, 60 * 60 * 1000)
    return () => window.clearInterval(id)
  }, [])

  // Warm the ambient phone-state snapshot (battery / ringer / audio / network)
  // on mount, and ask once for BLUETOOTH_CONNECT so the bluetooth device name
  // (earbuds vs car) is readable. Refreshed again on every foreground below.
  useEffect(() => {
    void requestBluetoothName()
    void refreshEnvSnapshot()
  }, [])

  useEffect(() => {
    if (!supabase) {
      setUser(null)
      setAuthReady(true)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
      setAuthReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      setAuthReady(true)
    })
    return () => {
      data.subscription.unsubscribe()
    }
  }, [supabaseConfigured])

  useEffect(() => {
    if (!authReady) {
      return
    }
    if (!user) {
      setUserSettings(null)
      setSettingsReady(true)
      return
    }
    let active = true
    setSettingsReady(false)
    const loadSettings = async () => {
      try {
        const settings = await ensureUserSettings(user.id)
        if (!active) {
          return
        }
        setUserSettings(settings)
      } catch (error) {
        console.warn('无法加载用户设置', error)
        if (!active) {
          return
        }
        setUserSettings(createDefaultSettings(user.id))
      } finally {
        if (active) {
          setSettingsReady(true)
        }
      }
    }
    loadSettings()
    return () => {
      active = false
    }
  }, [authReady, user])

  useEffect(() => {
    if (!authReady) {
      return
    }
    if (!user) {
      const fallback = loadSnapshot()
      applySnapshot(fallback.sessions, fallback.messages)
      setSessionsReady(true)
      return
    }
    let active = true
    const loadRemote = async () => {
      const historyRevision = historyRevisionRef.current
      const isFirstLoadForUser = lastLoadedUserIdRef.current !== user.id
      lastLoadedUserIdRef.current = user.id

      if (isFirstLoadForUser) {
        // Pre-hydrate from localStorage so the chat renders immediately
        // while the Supabase round-trip is in-flight (avoids blank screen).
        // Only on the first load per user — token refreshes re-trigger this
        // effect but we must NOT overwrite live in-memory state with stale
        // localStorage data on those subsequent runs.
        const localFallback = loadSnapshot()
        if (localFallback.sessions.length > 0) {
          applySnapshot(localFallback.sessions, localFallback.messages)
          setSessionsReady(true)
        } else {
          setSessionsReady(false)
        }
      }

      // Pull the AI's authoritative mood from Supabase (cross-device). Fire and
      // forget — narration reads the in-memory cache, so this just refreshes it.
      void loadRemoteMood(user.id)
      setSyncing(true)
      try {
        const [remoteSessions, remoteMessages] = await Promise.all([
          fetchRemoteSessions(user.id),
          fetchRemoteMessages(user.id),
        ])
        if (!active) {
          return
        }
        const currentHistory = historyRevision === historyRevisionRef.current
        const nextSessions = currentHistory ? remoteSessions : sessionsRef.current
        const nextMessages = currentHistory
          ? mergeMessages(messagesRef.current, remoteMessages)
          : messagesRef.current
        applySnapshot(nextSessions, nextMessages)
        // 真实每会话条数（抽屉计数用）——后台拉，不阻塞首屏。
        void fetchSessionMessageCounts().then((counts) => {
          if (active && Object.keys(counts).length > 0) setRemoteMessageCounts(counts)
        })
      } catch (error) {
        console.warn('无法加载 Supabase 数据', error)
      } finally {
        if (active) {
          setSyncing(false)
          setSessionsReady(true)
        }
      }
    }
    loadRemote()
    return () => {
      active = false
    }
  }, [applySnapshot, authReady, user])

  useEffect(() => {
    if (!drawerOpen) {
      return
    }
    void refreshRemoteSessions()
  }, [drawerOpen, refreshRemoteSessions])

  // Live-refresh the open chat so server-delivered messages — proactive nudges
  // from the dispatch cron, or messages sent from another device — appear
  // without the user having to background→foreground or send something. Polls
  // ONLY the active session's recent messages (≤20 rows) every 10s while the
  // app is in the foreground, and only re-renders when a genuinely new message
  // arrived or an existing message changed. Avoid overlapping requests.
  useEffect(() => {
    if (!user || !supabase || !activeChatSessionId) return
    let active = true
    let polling = false
    const tick = async () => {
      if (polling || document.visibilityState !== 'visible' || activeChatStreamRef.current) return
      polling = true
      const revision = historyRevisionRef.current
      try {
        const recent = await fetchSessionRecentMessages(activeChatSessionId, 20)
        if (!active || revision !== historyRevisionRef.current || activeChatStreamRef.current) return
        const current = messagesRef.current
        const merged = mergeMessages(current, recent)
        if (merged !== current) applySnapshot(sessionsRef.current, merged)
      } catch (err) {
        console.warn('聊天实时刷新轮询失败', err)
      } finally {
        polling = false
      }
    }
    const id = window.setInterval(() => { void tick() }, 10000)
    return () => {
      active = false
      window.clearInterval(id)
    }
  }, [user, activeChatSessionId, applySnapshot])

  const foregroundUserId = user?.id
  const refreshSessionsOnForeground = useEffectEvent(() => { void refreshRemoteSessions() })

  useEffect(() => {
    if (!foregroundUserId) {
      return
    }
    void setupBackgroundPoll()
    const isVisible = () => document.visibilityState === 'visible'
    const refreshForeground = () => {
      refreshSessionsOnForeground()
      void refreshEnvSnapshot()
      void cancelProactiveNotification()
      void maybeAutoSyncHealth()
      // 桌面经期小组件兜底同步（内部 6h 节流）：日期滚动/多设备写入后，
      // 不用打开健康同步页也能自愈。
      void syncPeriodWidgetFromDb()
      activeChatStreamRef.current?.checkOnForeground()
      // If a tool-scheduled proactive has fired, insert it now.
      const transientPending = readPendingProactive()
      if (transientPending && Date.now() >= transientPending.fireAt) {
        clearPendingProactive()
        void insertPendingProactiveRef.current(transientPending)
      }
      const persistPending = readPersistProactive()
      if (persistPending && Date.now() >= persistPending.fireAt) {
        clearPersistProactive()
        void insertPendingProactiveRef.current(persistPending)
      }
    }
    const foreground = createForegroundGate(refreshForeground)
    const handleVisibilityChange = () => foreground.observe(isVisible())
    document.addEventListener('visibilitychange', handleVisibilityChange)
    const appStateSubPromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      foreground.observe(isVisible(), isActive)
      if (isActive) {
        void supabase?.auth.startAutoRefresh()
      } else {
        void supabase?.auth.stopAutoRefresh()
        // Re-arm local notification so it fires while app is away.
        const transientPending = readPendingProactive()
        if (transientPending && Date.now() < transientPending.fireAt) {
          void scheduleProactiveNotification(
            transientPending.text,
            transientPending.fireAt - Date.now(),
          )
        }
        const persistPending = readPersistProactive()
        if (persistPending && Date.now() < persistPending.fireAt) {
          void scheduleProactiveNotification(
            persistPending.text,
            persistPending.fireAt - Date.now(),
            { persist: true },
          )
        }
      }
    })
    const notifSubPromise = LocalNotifications.addListener(
      'localNotificationActionPerformed',
      (event) => {
        // 来电通知上的「接听/挂断」按钮:认领邀请、撤通知、标记接通/拒接。
        const extra = (event.notification?.extra ?? {}) as { inviteId?: string }
        if (event.actionId === 'answer' || event.actionId === 'decline') {
          void handleCallNotificationAction(event.actionId, extra.inviteId)
        }
        if (isVisible()) refreshForeground()
      },
    )
    const coldStartId = window.setTimeout(handleVisibilityChange, 0)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.clearTimeout(coldStartId)
      void appStateSubPromise.then((s) => s.remove())
      void notifSubPromise.then((s) => s.remove())
    }
  }, [foregroundUserId])

  // 真实的每会话消息条数（云端 RPC），归档老会话也准。空 = 还没拉到，回退内存计数。
  const [remoteMessageCounts, setRemoteMessageCounts] = useState<Record<string, number>>({})
  const messageCounts = useMemo(() => {
    const inMem = messages.reduce<Record<string, number>>((accumulator, message) => {
      accumulator[message.sessionId] = (accumulator[message.sessionId] ?? 0) + 1
      return accumulator
    }, {})
    // 云端真实计数打底；活跃会话取内存和云端里更大的那个（刚发的消息还没
    // 进下一次 RPC 快照，内存更即时）。
    const merged: Record<string, number> = { ...remoteMessageCounts }
    for (const [sid, c] of Object.entries(inMem)) {
      merged[sid] = Math.max(merged[sid] ?? 0, c)
    }
    return merged
  }, [messages, remoteMessageCounts])

  const resolveSessionModel = useCallback(
    (sessionId: string) => {
      const fallback = createDefaultSettings(user?.id ?? 'local')
      const settings = settingsRef.current ?? fallback
      const baseDefaultModel =
        settings.defaultModel?.trim().length > 0
          ? settings.defaultModel
          : defaultOpenRouterModel
      const selectedModel = sessionsRef.current.find((session) => session.id === sessionId)?.overrideModel ?? null
      return resolveModelId('chitchat', {
        defaultModelId: baseDefaultModel,
        chitchatSelectedModelId: selectedModel,
      })
    },
    [user?.id],
  )

  const resolveSessionReasoning = useCallback((sessionId: string) => {
    const fallback = createDefaultSettings(user?.id ?? 'local')
    const settings = settingsRef.current ?? fallback
    const overrideReasoning = sessionsRef.current.find((session) => session.id === sessionId)
      ?.overrideReasoning
    return overrideReasoning ?? settings.chatReasoningEnabled
  }, [user?.id])

  const createSessionEntry = useCallback(
    async (title?: string) => {
      const sessionTitle = title ?? '新会话'
      if (user && supabase) {
        // Optimistic-local-first: create session immediately so navigation
        // doesn't block on the Supabase round-trip.
        const localId =
          globalThis.crypto?.randomUUID?.() ??
          `${Date.now()}-${Math.random().toString(16).slice(2)}`
        const now = new Date().toISOString()
        const optimisticSession: ChatSession = {
          id: localId,
          title: sessionTitle,
          createdAt: now,
          updatedAt: now,
          isArchived: false,
          archivedAt: null,
          overrideModel: null,
          overrideReasoning: null,
        }
        const optimisticSessions = sortSessions([...sessionsRef.current, optimisticSession])
        applySnapshot(optimisticSessions, messagesRef.current)
        // Sync to Supabase in background with the same ID so remote and local
        // are consistent — no need to reconcile IDs after the fact.
        createRemoteSession(user.id, sessionTitle, localId)
          .then((remoteSession) => {
            const nextSessions = sessionsRef.current.map((s) =>
              s.id === localId ? remoteSession : s,
            )
            applySnapshot(sortSessions(nextSessions), messagesRef.current)
          })
          .catch((error) => {
            console.warn('创建云端会话失败，保留本地会话', error)
          })
        return optimisticSession
      }
      const newSession = createSession(sessionTitle)
      setSessions((prev) => sortSessions([...prev, newSession]))
      return newSession
    },
    [applySnapshot, user],
  )

  const renameSessionEntry = useCallback(
    async (sessionId: string, title: string) => {
      if (user && supabase) {
        try {
          const updated = await renameRemoteSession(sessionId, title)
          const nextSessions = sessionsRef.current.map((session) =>
            session.id === sessionId ? updated : session,
          )
          applySnapshot(nextSessions, messagesRef.current)
          return
        } catch (error) {
          console.warn('更新云端会话失败，已切换本地存储', error)
        }
      }
      const updated = renameSession(sessionId, title)
      if (!updated) {
        return
      }
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? updated : session)),
      )
    },
    [applySnapshot, user],
  )

  const handleSessionOverrideChange = useCallback(
    async (sessionId: string, overrideModel: string | null) => {
      const normalized = overrideModel?.trim().length ? overrideModel.trim() : null
      if (user && supabase) {
        try {
          const updated = await updateRemoteSessionOverride(sessionId, normalized)
          const nextSessions = sessionsRef.current.map((session) =>
            session.id === sessionId ? updated : session,
          )
          applySnapshot(nextSessions, messagesRef.current)
          return
        } catch (error) {
          console.warn('更新云端会话模型失败，已切换本地存储', error)
        }
      }
      const updated = updateSessionOverride(sessionId, normalized)
      if (!updated) {
        return
      }
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? updated : session)),
      )
    },
    [applySnapshot, user],
  )

  const handleSessionReasoningOverrideChange = useCallback(
    async (sessionId: string, overrideReasoning: boolean | null) => {
      if (user && supabase) {
        try {
          const updated = await updateRemoteSessionReasoningOverride(
            sessionId,
            overrideReasoning,
          )
          const nextSessions = sessionsRef.current.map((session) =>
            session.id === sessionId ? updated : session,
          )
          applySnapshot(nextSessions, messagesRef.current)
          return
        } catch (error) {
          console.warn('更新云端会话思考链失败，已切换本地存储', error)
        }
      }
      const updated = updateSessionReasoningOverride(sessionId, overrideReasoning)
      if (!updated) {
        return
      }
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? updated : session)),
      )
    },
    [applySnapshot, user],
  )

  const handleSessionArchiveStateChange = useCallback(
    async (sessionId: string, isArchived: boolean) => {
      if (user && supabase) {
        try {
          const updated = await updateRemoteSessionArchiveState(sessionId, isArchived)
          const nextSessions = sessionsRef.current.map((session) =>
            session.id === sessionId ? updated : session,
          )
          applySnapshot(nextSessions, messagesRef.current)
          return
        } catch (error) {
          console.warn('更新云端会话抽屉状态失败，已切换本地存储', error)
        }
      }
      const updated = setSessionArchiveState(sessionId, isArchived)
      if (!updated) {
        return
      }
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? updated : session)),
      )
    },
    [applySnapshot, user],
  )

  // Client-side keepalive: 55 min after a successful Claude-on-OR chat,
  // fire a max_tokens:1 ping at the same endpoint to refresh the prompt
  // cache before its 1h TTL expires. Anthropic serves the prefix from
  // cache (0.1x of input price), writes a fresh entry, and returns 1
  // token. Only refreshes BP1 reliably (the ping strips `reasoning` to
  // stay cheap, which changes the cache key for HEAD/BP4); the
  // server-side cron at supabase/functions/cache_keepalive covers the
  // case where the app is killed/backgrounded.
  //
  // No quiet hours — an earlier version skipped 23:00-08:00 to "save"
  // pings, but a cold-write next morning ran ~$0.21 on a 57k prompt,
  // dwarfing the ~$0.05 of ping cost across the gap. ChatPage also
  // calls prewarmKeepaliveIfStale below on navigation, which catches
  // the case where the timer dropped (background kill, refresh, etc).
  //
  // Ping shape rules (mirrored on the server-side cache_keepalive edge
  // function):
  //   1. max_tokens: 1 — Anthropic min. 0 → 400; the adapter fallback
  //      then bumps to 4096 and the "cheap" ping turns into a full
  //      generation.
  //   2. keep tools / system / messages / model — they're part of the
  //      cache prefix key. Removing them moves the ping onto a different
  //      cache entry.
  //   3. drop reasoning — extended thinking forces max_tokens up to
  //      budget+1024 (~9024) and Claude actually thinks during the
  //      ping, billing 8000+ thinking tokens. The trade-off: dropping
  //      reasoning changes the request shape so the ping doesn't match
  //      HEAD/BP4's chat cache key. BP1 (system+tools) still hits
  //      because its prefix doesn't depend on thinking config — that
  //      gives the "system always warm" benefit. HEAD/BP4 naturally
  //      expire at 1h if the user is silent >1h.
  //   4. drop tool_choice + usage — OpenAI-shape leftovers that don't
  //      survive the anthropic.ts adapter conversion anyway.
  const firePingNow = useCallback(() => {
    const snapshot = keepaliveBodyRef.current
    if (!snapshot || !keepaliveRouteRef.current || keepaliveRouteRef.current !== getAnthropicKeepaliveKey()) return
    const pingBody: Record<string, unknown> = {
      ...snapshot,
      max_tokens: 1,
      stream: false,
    }
    delete pingBody.reasoning
    delete pingBody.tool_choice
    delete pingBody.usage
    const controller = new AbortController()
    keepaliveControllerRef.current?.abort()
    keepaliveControllerRef.current = controller
    void fetchOpenRouter('/chat/completions', { body: pingBody, signal: controller.signal })
      .then((response) => {
        if (!response.ok) {
          console.warn('keepalive non-2xx', response.status)
          return
        }
        keepaliveLastPingedAtRef.current = Date.now()
        scheduleKeepaliveRef.current?.()
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        console.warn('keepalive failed', err)
      })
      .finally(() => {
        // Clear the in-flight marker so prewarmKeepaliveIfStale doesn't see
        // a stale "in flight" forever (which would silently disable prewarm
        // after the first ping → cold writes on later sends). Guard against a
        // newer ping having already replaced the ref.
        if (keepaliveControllerRef.current === controller) {
          keepaliveControllerRef.current = null
        }
      })
  }, [])

  // Indirect to break the scheduleKeepalive → firePingNow → schedule
  // cycle. The ref is wired up right after the function declarations.
  const scheduleKeepaliveRef = useRef<(() => void) | null>(null)

  const scheduleKeepalive = useCallback(() => {
    if (keepaliveTimerRef.current !== null) {
      window.clearTimeout(keepaliveTimerRef.current)
      keepaliveTimerRef.current = null
    }
    if (!keepaliveBodyRef.current) return
    if (!keepaliveEnabledRef.current) return
    const KEEPALIVE_DELAY_MS = 55 * 60 * 1000
    keepaliveTimerRef.current = window.setTimeout(() => {
      keepaliveTimerRef.current = null
      firePingNow()
    }, KEEPALIVE_DELAY_MS)
  }, [firePingNow])

  // Wire the ref so firePingNow can call back into scheduleKeepalive
  // without forming a real circular dependency in the useCallback graph.
  scheduleKeepaliveRef.current = scheduleKeepalive

  // Pre-warm hook: called by ChatPage when the user navigates into a
  // chat. If we already have a body to ping and our last ping was more
  // than PREWARM_STALE_MS ago, fire one immediately so the cache is
  // fresh by the time they hit send. Cheap (~$0.005 if BP1 still warm,
  // at worst $0.21 if cache is fully cold — but we'd have paid that
  // $0.21 on the user's first message either way, this just shifts it
  // a few seconds earlier so the user doesn't see latency on send).
  // Cheap-no-op when there's no body cached (e.g. fresh app start
  // before any chat), or when the last ping is recent.
  const prewarmKeepaliveIfStale = useCallback(() => {
    if (!keepaliveBodyRef.current) return
    if (keepaliveControllerRef.current) return // one already in flight
    const PREWARM_STALE_MS = 50 * 60 * 1000
    const lastPing = keepaliveLastPingedAtRef.current
    if (lastPing > 0 && Date.now() - lastPing < PREWARM_STALE_MS) return
    firePingNow()
  }, [firePingNow])

  const cancelKeepalive = useCallback(() => {
    if (keepaliveTimerRef.current !== null) {
      window.clearTimeout(keepaliveTimerRef.current)
      keepaliveTimerRef.current = null
    }
    keepaliveControllerRef.current?.abort()
    keepaliveControllerRef.current = null
  }, [])

  const backgroundChat = useBackgroundChat(user?.id)
  const { submit: submitBackgroundChat, hasPending: hasPendingBackgroundChat, cancel: cancelBackgroundChat } = backgroundChat

  const sendMessage = useChatSend({
    user,
    settingsRef,
    resolveSessionModel,
    resolveSessionReasoning,
    messagesRef,
    sessionsRef,
    applySnapshot,
    setImageCaptionWarning,
    publishStreamingMessages,
    lastServerPromptTokensRef,
    persistLastPromptTokensStore,
    setCtxTokensBySession,
    mineFoldedMessagesForMemoryRef,
    activeChatStreamRef,
    cancelKeepalive,
    setIsStreaming,
    setToolStatus,
    keepaliveBodyRef,
    keepaliveRouteRef,
    keepaliveLastPingedAtRef,
    scheduleKeepalive,
    keepaliveEnabledRef,
    setChatError,
    submitBackgroundChat,
  })

  const sendBatch = useCallback<typeof sendMessage>(async (sessionId, content, options) => {
    const lastServerReply = backgroundChat.jobs.filter((job) =>
      job.sessionId === sessionId && job.status === 'done' && job.messageId,
    ).at(-1)?.messageId
    if (user && supabase && isBackgroundChatEnabled() && lastServerReply &&
      !messagesRef.current.some((message) => message.clientId === lastServerReply || message.id === lastServerReply)) {
      // A prior VPS turn can finish between two foreground history polls.
      const revision = historyRevisionRef.current
      const recent = await fetchSessionRecentMessages(sessionId, 20).catch(() => null)
      if (recent && revision === historyRevisionRef.current) {
        const current = messagesRef.current
        const merged = mergeMessages(current, recent)
        if (merged !== current) applySnapshot(sessionsRef.current, merged)
      }
    }
    await sendMessage(sessionId, content, options)
  }, [applySnapshot, backgroundChat.jobs, sendMessage, user])
  const { armBatchTimer, cancelBatchTimer, notifyComposerActivity } =
    useReplyBatch(sendBatch, activeChatStreamRef, user?.id, hasPendingBackgroundChat)

  const { persistUserMessage, queueUserMessage, handleStopStreaming } = useChatComposer({
    user, messagesRef, sessionsRef, applySnapshot, activeChatStreamRef, setIsStreaming,
    armBatchTimer, cancelBatchTimer,
  })

  const latestCompletedBackground = backgroundChat.jobs.filter((job) => job.status === 'done').at(-1)
  const newestCompletedBackgroundId = latestCompletedBackground?.id
  const completedBackgroundSession = latestCompletedBackground?.sessionId
  useEffect(() => {
    if (!user || !newestCompletedBackgroundId || !completedBackgroundSession) return
    void loadRemoteMood(user.id)
    const revision = historyRevisionRef.current
    let current = true
    void fetchSessionRecentMessages(completedBackgroundSession, 20).then((recent) => {
      if (!current || revision !== historyRevisionRef.current) return
      const merged = mergeMessages(messagesRef.current, recent)
      if (merged !== messagesRef.current) applySnapshot(sessionsRef.current, merged)
    }).catch(() => {})
    return () => { current = false }
  }, [user, newestCompletedBackgroundId, completedBackgroundSession, applySnapshot])

  const activeBackgroundJob = backgroundChat.jobs.find((job) =>
    job.sessionId === activeChatSessionId && (job.status === 'running' || job.status === 'queued'),
  )
  const hasUnconfirmedBackground = backgroundChat.unconfirmed.some(({ turn }) => turn.sessionId === activeChatSessionId)
  const latestBackgroundJob = backgroundChat.jobs.filter((job) => job.sessionId === activeChatSessionId).at(-1)
  const acceptedMessageIds = new Set(backgroundChat.jobs.flatMap((job) =>
    job.sessionId === activeChatSessionId && ['queued', 'running', 'done'].includes(job.status)
      ? job.batchMessageIds ?? [] : [],
  ))
  const backgroundJobText = hasUnconfirmedBackground ? '正在确认 VPS 是否收到消息…'
    : activeBackgroundJob?.status === 'running' ? '小机正在后台回复'
    : activeBackgroundJob ? '后台已排队'
    : latestBackgroundJob && ['error', 'timed_out', 'interrupted'].includes(latestBackgroundJob.status)
      ? latestBackgroundJob.error : isStreaming ? '本轮正在前台处理，请保持页面打开' : undefined
  const stopBackgroundReply = activeBackgroundJob
    ? () => { void cancelBackgroundChat(activeBackgroundJob.id).catch((error) => setChatError(error.message)) }
    : undefined

  // Triggered by the "手动压缩对话" button in the chat header. Runs the
  // same compressIfNeeded path that auto-compression uses, but with
  // force=true so it bypasses the enabled flag + token-threshold guard.
  // The summary goes into compression_cache and the next send picks
  // it up automatically.
  const handleManualCompress = useCallback(
    async (
      sessionId: string,
    ): Promise<{ ok: boolean; message: string }> => {
      if (!user || !supabase) {
        return { ok: false, message: '云端未配置，无法压缩' }
      }
      const session = sessionsRef.current.find((s) => s.id === sessionId)
      if (!session) {
        return { ok: false, message: '会话不存在' }
      }
      const settings = settingsRef.current ?? fallbackSettings
      const sessionMessages = messagesRef.current.filter(
        (msg) =>
          msg.sessionId === sessionId &&
          msg.content.trim().length > 0 &&
          !msg.meta?.streaming,
      )
      if (sessionMessages.length < 8) {
        return { ok: false, message: '对话太短，不需要压缩' }
      }
      const effectiveModel = resolveSessionModel(sessionId)
      try {
        const outcome = await compressIfNeeded(
          sessionId,
          sessionMessages,
          settings.systemPrompt ?? '',
          effectiveModel,
          {
            enabled: settings.compressionEnabled,
            triggerRatio: settings.compressionTriggerRatio,
            apiFormat: getProviderConfig().format,
            keepRecentMessages: settings.compressionKeepRecentMessages,
            summarizerModel: settings.summarizerModel,
            summarizerProvider: settings.summarizerProvider,
            chatModel: effectiveModel,
            chatProvider: getActiveProvider(),
            force: true,
            onCursorAdvance: (folded) => {
              mineFoldedMessagesForMemoryRef.current(folded)
            },
          },
        )
        if (outcome.didCompress) {
          return {
            ok: true,
            message: '已压缩，下次发送将使用更紧凑的上下文',
          }
        }
        return { ok: false, message: '没有可压缩的旧消息' }
      } catch (err) {
        return {
          ok: false,
          message: `压缩失败：${err instanceof Error ? err.message : String(err)}`,
        }
      }
    },
    [user, resolveSessionModel, fallbackSettings],
  )

  // 一键清空压缩摘要：摘要攒烂了想推倒重来。删掉 compression_cache 行 + 重置容量条，
  // 下一条消息会从原始对话重新压出一份干净的摘要。
  const handleClearCompression = useCallback(
    async (sessionId: string): Promise<{ ok: boolean; message: string }> => {
      if (!user || !supabase) {
        return { ok: false, message: '云端未配置，无法清空' }
      }
      const ok = await clearCompressionCache(sessionId)
      if (!ok) {
        return { ok: false, message: '清空失败，请重试' }
      }
      lastServerPromptTokensRef.current.delete(sessionId)
      persistLastPromptTokensStore(lastServerPromptTokensRef.current)
      setCtxTokensBySession((prev) => {
        if (!(sessionId in prev)) return prev
        const next = { ...prev }
        delete next[sessionId]
        return next
      })
      return {
        ok: true,
        message: '压缩摘要已清空。下一条消息会从原始对话重新生成一份干净的摘要。',
      }
    },
    [user],
  )

  useEffect(() => {
    insertPendingProactiveRef.current = async (entry) => {
      if (!user || !supabase) {
        if (entry.persist) clearPersistProactive()
        else clearPendingProactive()
        return
      }
      // If registered in proactive_queue, claim the row first. If the server
      // cron already delivered it (claim fails), the message is already in
      // Supabase and refreshRemoteSessions will surface it — skip to avoid a
      // duplicate insert.
      if (entry.queueId) {
        const { data: claimed } = await supabase
          .from('proactive_queue')
          .update({ sent: true })
          .eq('id', entry.queueId)
          .eq('sent', false)
          .select('id')
          .maybeSingle()
        if (!claimed) {
          // The server cron already delivered this one (we lost the claim race),
          // so the message is in Supabase but NOT in our in-memory list yet.
          // refreshRemoteSessions only refreshes the SESSION list, not messages —
          // that's exactly why tapping the notification still felt slow (the
          // proactive only surfaced on the next full load / poll). Pull this
          // session's recent messages and merge so it shows up immediately.
          try {
            const revision = historyRevisionRef.current
            const recent = await fetchSessionRecentMessages(entry.sessionId, 20)
            if (revision === historyRevisionRef.current) {
              const current = messagesRef.current
              const merged = mergeMessages(current, recent)
              if (merged !== current) applySnapshot(sessionsRef.current, merged)
            }
          } catch (err) {
            console.warn('拉取已投递主动消息失败', err)
          }
          if (entry.persist) clearPersistProactive()
          else clearPendingProactive()
          return
        }
      }
      const targetSessionId = entry.sessionId
      try {
        const clientId = createClientId()
        const clientCreatedAt = new Date(entry.fireAt).toISOString()
        const { message: saved, updatedAt } = await addRemoteMessage(
          targetSessionId,
          user.id,
          'assistant',
          entry.text,
          clientId,
          clientCreatedAt,
          { model: 'proactive', provider: getActiveProvider() },
        )
        const updatedMessages = sortMessages([...messagesRef.current, saved])
        const updatedSessions = sessionsRef.current.map((s) =>
          s.id === targetSessionId ? { ...s, updatedAt } : s,
        )
        applySnapshot(updatedSessions, updatedMessages)
      } catch (err) {
        console.warn('insert pending proactive failed', err)
      } finally {
        if (entry.persist) clearPersistProactive()
        else clearPendingProactive()
      }
    }
  }, [applySnapshot, refreshRemoteSessions, user])

  const deleteChatMessages = useCallback(async (sessionId: string, targets: ChatMessage[]) => {
    const ids = new Set(targets.flatMap(message => [message.id, ...(message.clientId ? [message.clientId] : [])]))
    try {
      if (user && supabase) await deleteRemoteMessages(sessionId, [...ids])
    } catch (error) {
      console.warn('删除云端聊天记录失败', error)
      setChatError('云端聊天记录清理失败，请稍后重试。')
      return false
    }

    historyRevisionRef.current++
    applySnapshot(sessionsRef.current, messagesRef.current.filter(message =>
      message.sessionId !== sessionId || (!ids.has(message.id) && !ids.has(message.clientId ?? '')),
    ))
    return true
  }, [applySnapshot, user])

  const regenerateAssistantReply = useCallback(
    async (assistantMessageId: string) => {
      const all = messagesRef.current
      const target = all.find(
        (m) => m.id === assistantMessageId || m.clientId === assistantMessageId,
      )
      if (!target || target.role !== 'assistant') return
      if (hasPendingBackgroundChat(target.sessionId)) {
        setChatError('请先停止后台回复，再重新生成这条消息。')
        return
      }
      const sessionMessages = all
        .filter((m) => m.sessionId === target.sessionId)
        .sort(
          (a, b) =>
            new Date(a.clientCreatedAt ?? a.createdAt).getTime() -
            new Date(b.clientCreatedAt ?? b.createdAt).getTime(),
        )
      const targetIdx = sessionMessages.findIndex((m) => m.id === target.id)
      if (targetIdx <= 0) return
      let priorUser: ChatMessage | undefined
      for (let i = targetIdx - 1; i >= 0; i--) {
        if (sessionMessages[i].role === 'user' && sessionMessages[i].content.trim().length > 0) {
          priorUser = sessionMessages[i]
          break
        }
      }
      if (!priorUser) return
      // Abort any active streaming for safety
      activeChatStreamRef.current?.abort()
      cancelBatchTimer(target.sessionId)
      if (!await deleteChatMessages(target.sessionId, [target])) return
      // Re-stream using the existing user message (skipUser = true)
      await sendMessage(target.sessionId, priorUser.content, { skipUser: true })
    },
    [sendMessage, cancelBatchTimer, deleteChatMessages, hasPendingBackgroundChat],
  )

  const editUserMessage = useCallback(
    async (userMessageId: string, newContent: string) => {
      const trimmed = newContent.trim()
      if (!trimmed) return false
      const all = messagesRef.current
      const target = all.find(
        (m) => m.id === userMessageId || m.clientId === userMessageId,
      )
      if (!target || target.role !== 'user') return false
      if (hasPendingBackgroundChat(target.sessionId)) {
        setChatError('请先停止后台回复，再编辑这条消息。')
        return false
      }
      const sessionMessages = all
        .filter((m) => m.sessionId === target.sessionId)
        .sort(
          (a, b) =>
            new Date(a.clientCreatedAt ?? a.createdAt).getTime() -
            new Date(b.clientCreatedAt ?? b.createdAt).getTime(),
        )
      const targetIdx = sessionMessages.findIndex((m) => m.id === target.id)
      if (targetIdx < 0) return false
      // Stop any in-flight streaming before mutating message history.
      activeChatStreamRef.current?.abort()
      cancelBatchTimer(target.sessionId)
      if (!await deleteChatMessages(target.sessionId, sessionMessages.slice(targetIdx))) return false
      // Resend with the new content. Attachments are dropped — user can
      // re-attach if needed.
      await sendMessage(target.sessionId, trimmed)
      return true
    },
    [sendMessage, cancelBatchTimer, deleteChatMessages, hasPendingBackgroundChat],
  )

  const removeMessage = useCallback(
    async (messageId: string) => {
      // 连发窗口内删消息也算「还在整理」，推后自动回复（批里剩下的消息
      // 等用户停手后照常一起回）。
      notifyComposerActivity()
      const targetMessage = messagesRef.current.find(
        (message) => message.id === messageId || message.clientId === messageId,
      )
      if (!targetMessage) return
      await deleteChatMessages(targetMessage.sessionId, [targetMessage])
    },
    [deleteChatMessages, notifyComposerActivity],
  )

  // Telegram 式双向表情回应：用户长按 AI 消息贴 emoji。落一条
  // `[react:emoji] 「摘录」` 的 user 消息（UI 隐藏、角标贴到目标气泡，
  // meta.reactTo 创建时冻结），并走连发定时器——让沈暮看到后自己决定
  // 接不接话。同一条消息重复贴同一个 emoji = 撤销；换 emoji = 替换。
  const reactToAssistantMessage = useCallback(
    async (sessionId: string, messageId: string, emoji: string) => {
      const target = messagesRef.current.find(
        (m) => m.id === messageId || m.clientId === messageId,
      )
      if (!target || target.role !== 'assistant') return
      const targetKey = target.clientId || target.id
      const existing = messagesRef.current.find(
        (m) => m.role === 'user' && m.meta?.reactTo?.id === targetKey,
      )
      if (existing) {
        const prevEmoji = extractReaction(existing.content)
        if (!await deleteChatMessages(sessionId, [existing])) return
        if (prevEmoji === emoji) return // 再点同一个 = 撤销，不再落新的
      }
      const excerpt = buildReactionExcerpt(target.content)
      const reactionMessageId = persistUserMessage(sessionId, buildUserReactionContent(emoji, excerpt), [], {
        reactTo: { id: targetKey, ...(excerpt ? { excerpt } : {}) },
      })
      armBatchTimer(sessionId, reactionMessageId)
    },
    [persistUserMessage, armBatchTimer, deleteChatMessages],
  )

  const removeSession = useCallback(
    async (sessionId: string) => {
      cancelBatchTimer(sessionId)
      try {
        if (user && supabase) await deleteRemoteSession(sessionId)
      } catch (error) {
        console.warn('删除云端会话失败', error)
        setChatError('云端会话删除失败，请稍后重试。')
        return
      }

      historyRevisionRef.current++
      applySnapshot(
        sessionsRef.current.filter(session => session.id !== sessionId),
        messagesRef.current.filter(message => message.sessionId !== sessionId),
      )
    },
    [cancelBatchTimer, applySnapshot, user],
  )

  const handleSaveSettings = useCallback(async (nextSettings: UserSettings) => {
    if (user && supabase) {
      await updateUserSettings(nextSettings)
    }
    setUserSettings(nextSettings)
  }, [user])

  // Quick toggle for "manual thinking only" from the in-chat header menu.
  // It's a global preference (localStorage), like the high-reasoning switch,
  // so flipping it here saves it and takes effect on the next message.
  const handleToggleManualThinking = useCallback((value: boolean) => {
    if (!user) return
    const base = settingsRef.current ?? createDefaultSettings(user.id)
    void handleSaveSettings({ ...base, manualThinkingOnly: value, updatedAt: new Date().toISOString() })
  }, [handleSaveSettings, user])

  const handleSaveSnackSystemPrompt = useCallback(async (nextSnackSystemPrompt: string) => {
    if (!user) {
      return
    }
    const nextSettings = {
      ...(settingsRef.current ?? createDefaultSettings(user.id)),
      userId: user.id,
      snackSystemOverlay: nextSnackSystemPrompt,
      updatedAt: new Date().toISOString(),
    }
    if (supabase) {
      await saveSnackSystemPrompt(user.id, nextSnackSystemPrompt)
    }
    setUserSettings(nextSettings)
  }, [user])
  const handleSaveSyzygyPostSystemPrompt = useCallback(async (nextPrompt: string) => {
    if (!user) {
      return
    }
    const nextSettings = {
      ...(settingsRef.current ?? createDefaultSettings(user.id)),
      userId: user.id,
      syzygyPostSystemPrompt: nextPrompt,
      updatedAt: new Date().toISOString(),
    }
    if (supabase) {
      await saveSyzygyPostSystemPrompt(user.id, nextPrompt)
    }
    setUserSettings(nextSettings)
  }, [user])

  const handleSaveSyzygyReplySystemPrompt = useCallback(async (nextPrompt: string) => {
    if (!user) {
      return
    }
    const nextSettings = {
      ...(settingsRef.current ?? createDefaultSettings(user.id)),
      userId: user.id,
      syzygyReplySystemPrompt: nextPrompt,
      updatedAt: new Date().toISOString(),
    }
    if (supabase) {
      await saveSyzygyReplySystemPrompt(user.id, nextPrompt)
    }
    setUserSettings(nextSettings)
  }, [user])


  return (
    <div className="app-shell">
      <Suspense fallback={<div className="page-loading">加载中…</div>}>
      <Routes>
        <Route
          path="/setup"
          element={
            <Navigate to="/auth" replace />
          }
        />
        <Route
          path="/auth"
          element={
            <AuthPage user={user} supabaseConfigured={supabaseConfigured} />
          }
        />
        <Route
          path="/"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <HomePage user={user} />
            </RequireAuth>
          }
        />
        <Route
          path="/home"
          element={<Navigate to="/" replace />}
        />
        <Route
          path="/home-layout"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <HomeLayoutSettingsPage user={user} />
            </RequireAuth>
          }
        />
        <Route path="/chats" element={
          <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
            <ChatLanding sessions={sessions} messages={messages} ready={sessionsReady} onCreate={createSessionEntry} />
          </RequireAuth>
        } />
        <Route path="/studio" element={<Navigate to="/life" replace />} />
        <Route path="/settings/maintenance" element={
          <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}><ServiceMaintenancePage /></RequireAuth>
        } />
        <Route path="/life" element={
          <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}><LifePage /></RequireAuth>
        } />
        <Route
          path="/chat"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <NewSessionRedirect
                sessions={sessions}
                sessionsReady={sessionsReady}
                onCreateSession={createSessionEntry}
              />
            </RequireAuth>
          }
        />
        <Route
          path="/chat/:sessionId"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <ChatRoute
                sessions={sessions}
                messages={messages}
                messageCounts={messageCounts}
                drawerOpen={drawerOpen}
                syncing={syncing}
                sessionsReady={sessionsReady}
                isStreaming={isStreaming}
                onStopStreaming={handleStopStreaming}
                acceptedMessageIds={acceptedMessageIds}
                backgroundJobText={backgroundJobText}
                backgroundDrafts={backgroundChat.drafts}
                onStopBackgroundReply={stopBackgroundReply}
                onComposerActivity={notifyComposerActivity}
                onOpenDrawer={() => setDrawerOpen(true)}
                onCloseDrawer={() => setDrawerOpen(false)}
                onCreateSession={createSessionEntry}
                onRenameSession={renameSessionEntry}
                onSendMessage={queueUserMessage}
                onDeleteMessage={removeMessage}
                onRegenerate={regenerateAssistantReply}
                onEditUserMessage={editUserMessage}
                onReactToMessage={reactToAssistantMessage}
                onDeleteSession={removeSession}
                enabledModels={enabledModels}
                defaultModel={defaultModelId}
                onSelectModel={handleSessionOverrideChange}
                defaultReasoning={activeSettings.chatReasoningEnabled}
                highReasoningEnabled={activeSettings.chatHighReasoningEnabled}
                manualThinkingOnly={activeSettings.manualThinkingOnly}
                onToggleManualThinking={handleToggleManualThinking}
                onSelectReasoning={handleSessionReasoningOverrideChange}
                onArchiveSession={handleSessionArchiveStateChange}
                onActiveSessionChange={setActiveChatSessionId}
                onLoadSessionHistory={loadSessionHistory}
                onManualCompress={handleManualCompress}
                onClearCompression={handleClearCompression}
                getContextUsage={(sessionId: string) => {
                  const model = resolveSessionModel(sessionId)
                  const trigger = getCompressionTriggerTokens(
                    model,
                    activeSettings.compressionTriggerRatio,
                    getProviderConfig().format,
                  )
                  return { current: ctxTokensBySession[sessionId] ?? 0, trigger }
                }}
                onChatPageEnter={prewarmKeepaliveIfStale}
                keepaliveEnabled={keepaliveEnabled}
                onToggleKeepalive={handleToggleKeepalive}
                user={user}
                toolStatus={toolStatus}
                autonomousBusy={autonomousBusy}
                remoteStickerPacks={remoteStickerPacks}
                onRefreshStickers={refreshRemoteStickers}
              />
            </RequireAuth>
          }
        />
        <Route
          path="/checkin"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <CheckinPage user={user} />
            </RequireAuth>
          }
        />
        <Route
          path="/health-sync"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <HealthSyncPage user={user} />
            </RequireAuth>
          }
        />
        <Route
          path="/export"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <ExportPage user={user} />
            </RequireAuth>
          }
        />
        <Route
          path="/usage"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <UsagePage user={user} />
            </RequireAuth>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <ProfilePage user={user} />
            </RequireAuth>
          }
        />
        {["/settings/preferences", "/settings/group/:group"].map((path) => (
          <Route
            key={path}
            path={path}
            element={
              <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
                <SettingsPage
                  key={location.pathname + location.search}
                  user={user}
                  settings={userSettings}
                  ready={settingsReady}
                  onSaveSettings={handleSaveSettings}
                  onSaveSnackSystemPrompt={handleSaveSnackSystemPrompt}
                  onSaveSyzygyPostPrompt={handleSaveSyzygyPostSystemPrompt}
                  onSaveSyzygyReplyPrompt={handleSaveSyzygyReplySystemPrompt}
                />
              </RequireAuth>
            }
          />
        ))}
        <Route
          path="/snacks"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <MomentsPage user={user} snackAiConfig={snackAiConfig} syzygyAiConfig={syzygyAiConfig} />
            </RequireAuth>
          }
        />

        <Route
          path="/console"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <ConsolePage />
            </RequireAuth>
          }
        />
        <Route
          path="/checklist"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <ChecklistPage key={user?.id ?? 'local'} userId={user?.id} />
            </RequireAuth>
          }
        />
        <Route
          path="/memory-vault"
          element={
            <RequireAuth ready={authReady} user={user} configured={supabaseConfigured}>
              <MemoryVaultPage
                recentMessages={buildRecentExtractionMessages(
                  activeChatSessionId ?? latestSession?.id ?? '',
                  messages,
                  MEMORY_EXTRACT_RECENT_MESSAGES,
                )}
                memoryExtractProvider={activeSettings.memoryExtractProvider}
                summaryModel={activeSettings.memoryExtractModel?.trim() || defaultModelId}
              />
            </RequireAuth>
          }
        />
        <Route
          path="*"
          element={<Navigate to={supabaseConfigured ? '/' : '/auth'} replace />}
        />
      </Routes>
      </Suspense>
      <AppNavigation enabled={authReady && supabaseConfigured && !!user} />
      <ConfirmDialog
        open={chatError !== null}
        title="发送失败"
        description={chatError ?? ''}
        confirmLabel="好的"
        cancelLabel=""
        onConfirm={() => setChatError(null)}
        onCancel={() => setChatError(null)}
      />
      <ConfirmDialog
        open={imageCaptionWarning !== null}
        title="图片描述未生成"
        description={imageCaptionWarning ?? ''}
        confirmLabel="知道了"
        cancelLabel=""
        onConfirm={() => setImageCaptionWarning(null)}
        onCancel={() => setImageCaptionWarning(null)}
      />
    </div>
  )
}

const RequireAuth = ({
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

const NewSessionRedirect = ({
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

const ChatRoute = ({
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

export default App
