import { useParams, useSearchParams } from 'react-router-dom'
import { useAppBack } from '../../navigation/useAppBack'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { fetchOpenRouterModels } from '../../api/openrouter'
import { getRelaySelfHealHosts, clearRelaySelfHealRecords } from '../../api/anthropic'
import type { UserSettings } from '../../types'
import { supabase } from '../../supabase/client'
import { clearOpenRouterApiKey, getOpenRouterApiKey, saveOpenRouterApiKey } from '../../storage/openrouterKey'
import {
  API_ROUTE_CHANGED,
  DEFAULT_MSUICODE_BASE,
  clearMsuicodeApiKey,
  deriveProviderDisplayName,
  getActiveProvider,
  getMsuicodeApiKey,
  getMsuicodeBaseUrl,
  getMsuicodeFormat,
  getOpenRouterFormat,
  saveMsuicodeApiKey,
  saveMsuicodeBaseUrl,
  setActiveProvider,
  getRelayPresets,
  saveRelayPreset,
  deleteRelayPreset,
  applyRelayPreset,
  getRelayCcHeaders,
  setRelayCcHeaders,
  type ApiFormat,
  type ProviderId,
  type RelayPreset,
} from '../../storage/apiProvider'
import {
  DEFAULT_SNACK_SYSTEM_OVERLAY,
  DEFAULT_SYZYGY_POST_PROMPT,
  DEFAULT_SYZYGY_REPLY_PROMPT,
  resolveSnackSystemOverlay,
  resolveSyzygyPostPrompt,
  resolveSyzygyReplyPrompt,
} from '../../constants/aiOverlays'
type OpenRouterModel = {
  id: string
  name?: string
  context_length?: number | null
}

export type SettingsPageProps = {
  user: User | null
  settings: UserSettings | null
  ready: boolean
  onSaveSettings: (nextSettings: UserSettings) => Promise<void>
  onSaveSnackSystemPrompt: (value: string) => Promise<void>
  onSaveSyzygyPostPrompt: (value: string) => Promise<void>
  onSaveSyzygyReplyPrompt: (value: string) => Promise<void>
}

const defaultModelId = 'openrouter/auto'

export const useSettingsForm = ({
  user,
  settings,
  onSaveSettings,
  onSaveSnackSystemPrompt,
  onSaveSyzygyPostPrompt,
  onSaveSyzygyReplyPrompt,
}: SettingsPageProps) => {
  const [params] = useSearchParams()
  const titles = {
    appearance: '沈暮头像',
    models: '模型与 API',
    voice: '语音',
    weather: '天气',
    vps: 'VPS 配置',
    advanced: '高级设置',
    generation: '生成与思考',
    compression: '上下文压缩',
    memory: '自动记忆提取',
    wake: '自主唤醒',
    persona: '人设与主页文案',
  }
  const section =
    (Object.keys(titles) as (keyof typeof titles)[]).find((key) => key === params.get('section')) ??
    'advanced'
  const { group } = useParams()
  const groups = {
    appearance: { title: 'Appearance', sections: ['weather'] },
    chat: { title: 'Chat Settings', sections: ['models', 'generation'] },
    voice: { title: 'Voice & Calls', sections: ['voice'] },
    companion: { title: 'Companion', sections: ['persona', 'wake'] },
    account: { title: 'Data', sections: [] },
    services: { title: 'Services', sections: ['vps'] },
  }
  const category = group && Object.hasOwn(groups, group) ? groups[group as keyof typeof groups] : null
  const sectionClass = category ? 'settings-section blue-panel' : 'settings-section'
  const pageTitle = category?.title ?? titles[section]
  const sections = category?.sections ?? [section]
  const advancedSections = ['generation', 'compression', 'memory', 'wake', 'persona'] as const
  const backRoutes: Partial<Record<keyof typeof titles, string>> = {
    compression: '/memory-vault?view=summaries',
    memory: '/memory-vault',
  }
  const goBack = useAppBack(category ? '/settings' : backRoutes[section] ?? '/settings')
  const [searchTerm, setSearchTerm] = useState('')
  const [catalog, setCatalog] = useState<OpenRouterModel[]>([])
  const [catalogStatus, setCatalogStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [pendingDisable, setPendingDisable] = useState<string | null>(null)
  const [temperatureInput, setTemperatureInput] = useState('')
  const [topPInput, setTopPInput] = useState('')
  const [maxTokensInput, setMaxTokensInput] = useState('')
  const [compressionEnabled, setCompressionEnabled] = useState(true)
  const [compressionRatioInput, setCompressionRatioInput] = useState('0.65')
  const [compressionKeepRecentInput, setCompressionKeepRecentInput] = useState('20')
  const [draftSummarizerModel, setDraftSummarizerModel] = useState<string | null>(null)
  const [draftSummarizerProvider, setDraftSummarizerProvider] = useState<ProviderId>('openrouter')
  const [draftEnabledModels, setDraftEnabledModels] = useState<string[]>([])
  const [openRouterApiKeyInput, setOpenRouterApiKeyInput] = useState(() => getOpenRouterApiKey())
  const [openRouterApiKeyVisible, setOpenRouterApiKeyVisible] = useState(false)
  const [openRouterApiKeyStatus, setOpenRouterApiKeyStatus] = useState<'idle' | 'saved'>('idle')
  const [openRouterFormat, setOpenRouterFormatState] = useState<ApiFormat>(() => getOpenRouterFormat())
  const [activeProvider, setActiveProviderState] = useState<ProviderId>(() => getActiveProvider())
  const [relayPresets, setRelayPresets] = useState<RelayPreset[]>(() => getRelayPresets())
  const [msuicodeApiKeyInput, setMsuicodeApiKeyInput] = useState(() => getMsuicodeApiKey())
  const [msuicodeApiKeyVisible, setMsuicodeApiKeyVisible] = useState(false)
  const [msuicodeApiKeyStatus, setMsuicodeApiKeyStatus] = useState<'idle' | 'saved'>('idle')
  const [msuicodeFormat, setMsuicodeFormatState] = useState<ApiFormat>(() => getMsuicodeFormat())
  const activeApiFormat = activeProvider === 'msuicode' ? msuicodeFormat : openRouterFormat
  const [msuicodeBaseUrlInput, setMsuicodeBaseUrlInput] = useState(() => getMsuicodeBaseUrl())
  const [selfHealHosts, setSelfHealHosts] = useState(() => getRelaySelfHealHosts())
  const [selfHealResetStatus, setSelfHealResetStatus] = useState<'idle' | 'done'>('idle')
  const [ccHeaders, setCcHeadersState] = useState(() => getRelayCcHeaders())
  const handleToggleCcHeaders = useCallback(() => {
    setCcHeadersState((cur) => {
      const next = !cur
      setRelayCcHeaders(next)
      return next
    })
  }, [])
  const selfHealSummary = useMemo(() => {
    const parts: string[] = []
    for (const h of selfHealHosts.thinking) parts.push(`${h} 已停用原生思考回传(改发文字)`)
    for (const h of selfHealHosts.thinkingAdaptive) parts.push(`${h} 思考已改用 adaptive(上游不认 enabled)`)
    for (const h of selfHealHosts.samplingParams) parts.push(`${h} 已剥除 temperature/top_p(上游已弃用)`)
    for (const h of selfHealHosts.beta) parts.push(`${h} 已停发 1h 缓存 beta 头`)
    for (const h of selfHealHosts.ttl) parts.push(`${h} 缓存 TTL 已降级 5 分钟`)
    return parts
  }, [selfHealHosts])
  const handleResetSelfHeal = useCallback(() => {
    clearRelaySelfHealRecords()
    setSelfHealHosts(getRelaySelfHealHosts())
    setSelfHealResetStatus('done')
  }, [])
  // Friendly label for the custom provider, derived from its base URL hostname.
  const customProviderName = useMemo(
    () => deriveProviderDisplayName(msuicodeBaseUrlInput || DEFAULT_MSUICODE_BASE),
    [msuicodeBaseUrlInput]
  )
  const [catalogReloadKey, setCatalogReloadKey] = useState(0)
  const [draftDefaultModel, setDraftDefaultModel] = useState(defaultModelId)
  const [draftChatReasoning, setDraftChatReasoning] = useState(true)
  const [draftChatHighReasoning, setDraftChatHighReasoning] = useState(false)
  const [draftManualThinking, setDraftManualThinking] = useState(false)
  const [modelStatus, setModelStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [modelError, setModelError] = useState<string | null>(null)
  const [generationStatus, setGenerationStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [generationError, setGenerationError] = useState<string | null>(null)
  const [draftSystemPrompt, setDraftSystemPrompt] = useState('')
  const [systemPromptStatus, setSystemPromptStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [draftSnackSystemPrompt, setDraftSnackSystemPrompt] = useState('')
  const [snackOverlayStatus, setSnackOverlayStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [draftSyzygyPostPrompt, setDraftSyzygyPostPrompt] = useState(DEFAULT_SYZYGY_POST_PROMPT)
  const [draftSyzygyReplyPrompt, setDraftSyzygyReplyPrompt] = useState(DEFAULT_SYZYGY_REPLY_PROMPT)
  const [syzygyPostStatus, setSyzygyPostStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [syzygyReplyStatus, setSyzygyReplyStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [showUnsavedPromptDialog, setShowUnsavedPromptDialog] = useState(false)
  const [draftAutoExtractEnabled, setDraftAutoExtractEnabled] = useState(true)
  const [draftExtractModel, setDraftExtractModel] = useState('anthropic/claude-haiku-4-5')
  const [draftExtractProvider, setDraftExtractProvider] = useState<ProviderId>('openrouter')
  const [extractStatus, setExtractStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [errors, setErrors] = useState<{
    temperature?: string
    topP?: string
    maxTokens?: string
    compressionRatio?: string
    compressionKeepRecent?: string
  }>({})
  const pendingNavigationRef = useRef<null | (() => void)>(null)

  useEffect(() => {
    document.documentElement.classList.add('settings-page-active')
    document.body.classList.add('settings-page-active')
    document.body.classList.remove('chat-page-active')

    return () => {
      document.documentElement.classList.remove('settings-page-active')
      document.body.classList.remove('settings-page-active')
    }
  }, [])

  useEffect(() => {
    if (!settings) {
      return
    }
    const timer = window.setTimeout(() => {
      setTemperatureInput(settings.temperature.toString())
      setTopPInput(settings.topP.toString())
      setMaxTokensInput(settings.maxTokens.toString())
      setDraftEnabledModels(settings.enabledModels)
      setDraftDefaultModel(settings.defaultModel)
      setCompressionEnabled(settings.compressionEnabled)
      setCompressionRatioInput(settings.compressionTriggerRatio.toString())
      setCompressionKeepRecentInput(settings.compressionKeepRecentMessages.toString())
      setDraftSummarizerModel(settings.summarizerModel)
      setDraftSummarizerProvider(settings.summarizerProvider)
      setDraftChatReasoning(settings.chatReasoningEnabled)
      setDraftChatHighReasoning(settings.chatHighReasoningEnabled)
      setDraftManualThinking(settings.manualThinkingOnly)
      setDraftAutoExtractEnabled(settings.autoMemoryExtractEnabled)
      setDraftExtractModel(settings.memoryExtractModel)
      setDraftExtractProvider(settings.memoryExtractProvider)
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [settings])

  useEffect(() => {
    if (!settings) {
      return
    }
    const timer = window.setTimeout(() => {
      setDraftSnackSystemPrompt(resolveSnackSystemOverlay(settings.snackSystemOverlay))
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [settings])

  useEffect(() => {
    if (!settings) {
      return
    }
    const timer = window.setTimeout(() => {
      setDraftSystemPrompt(settings.systemPrompt)
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [settings])

  useEffect(() => {
    if (!settings) {
      return
    }
    const timer = window.setTimeout(() => {
      setDraftSyzygyPostPrompt(resolveSyzygyPostPrompt(settings.syzygyPostSystemPrompt))
      setDraftSyzygyReplyPrompt(resolveSyzygyReplyPrompt(settings.syzygyReplySystemPrompt))
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [settings])

  useEffect(() => {
    if (!user || !supabase) {
      return
    }
    const client = supabase
    let active = true
    const loadSyzygyPrompts = async () => {
      try {
        const { data, error } = await client
          .from('user_settings')
          .select('assistant_post_system_prompt,assistant_reply_system_prompt')
          .eq('user_id', user.id)
          .maybeSingle()
        if (!active || error) {
          return
        }
        setDraftSyzygyPostPrompt(resolveSyzygyPostPrompt(data?.assistant_post_system_prompt))
        setDraftSyzygyReplyPrompt(resolveSyzygyReplyPrompt(data?.assistant_reply_system_prompt))
      } catch {
        // ignore and keep local fallback
      }
    }
    void loadSyzygyPrompts()
    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    if (!user) {
      return
    }
    let active = true
    // Clear stale catalog from previous provider so user sees the switch took effect
    setCatalog([])
    const timer = window.setTimeout(() => {
      setCatalogStatus('loading')
      setCatalogError(null)
    }, 0)
    fetchOpenRouterModels({ forceRefresh: catalogReloadKey > 0 })
      .then((models) => {
        if (!active) {
          return
        }
        setCatalog(models)
        setCatalogStatus('idle')
      })
      .catch((error) => {
        if (!active) {
          return
        }
        setCatalogStatus('error')
        const providerLabel = getActiveProvider() === 'msuicode' ? customProviderName : 'OpenRouter'
        setCatalogError(
          error instanceof Error ? `[${providerLabel}] ${error.message}` : `无法加载 ${providerLabel} 模型库`
        )
      })
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [user, catalogReloadKey, activeProvider, activeApiFormat, customProviderName])

  const handleSaveOpenRouterApiKey = () => {
    const trimmed = openRouterApiKeyInput.trim()
    if (!trimmed) {
      return
    }
    saveOpenRouterApiKey(trimmed)
    window.dispatchEvent(new Event(API_ROUTE_CHANGED))
    setOpenRouterApiKeyInput(trimmed)
    setOpenRouterApiKeyStatus('saved')
    setCatalogReloadKey((value) => value + 1)
  }

  const handleClearOpenRouterApiKey = () => {
    clearOpenRouterApiKey()
    setOpenRouterApiKeyInput('')
    setOpenRouterApiKeyStatus('idle')
  }

  const handleSwitchProvider = (next: ProviderId) => {
    if (next === activeProvider) return
    setActiveProvider(next)
    setActiveProviderState(next)
    setCatalogReloadKey((value) => value + 1)
  }

  const handleSaveMsuicodeApiKey = () => {
    const trimmed = msuicodeApiKeyInput.trim()
    if (!trimmed) return
    saveMsuicodeApiKey(trimmed)
    saveMsuicodeBaseUrl(msuicodeBaseUrlInput.trim() || DEFAULT_MSUICODE_BASE)
    setMsuicodeApiKeyInput(trimmed)
    setMsuicodeApiKeyStatus('saved')
    if (activeProvider === 'msuicode') {
      setCatalogReloadKey((value) => value + 1)
    }
  }

  const handleClearMsuicodeApiKey = () => {
    clearMsuicodeApiKey()
    setMsuicodeApiKeyInput('')
    setMsuicodeApiKeyStatus('idle')
  }

  // Save the current custom-relay fields as a reusable preset so several
  // relays can be kept around and switched between with one tap.
  const handleSaveCurrentRelayAsPreset = () => {
    const baseUrl = msuicodeBaseUrlInput.trim() || DEFAULT_MSUICODE_BASE
    const apiKey = msuicodeApiKeyInput.trim() || getMsuicodeApiKey()
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    saveRelayPreset({ id, name: deriveProviderDisplayName(baseUrl), baseUrl, apiKey, format: msuicodeFormat })
    setRelayPresets(getRelayPresets())
  }

  const handleApplyRelayPreset = (preset: RelayPreset) => {
    applyRelayPreset(preset.id)
    setMsuicodeBaseUrlInput(preset.baseUrl)
    setMsuicodeApiKeyInput(preset.apiKey)
    setMsuicodeFormatState(preset.format)
    setActiveProviderState('msuicode')
    setMsuicodeApiKeyStatus('saved')
    setCatalogReloadKey((value) => value + 1)
  }

  const handleDeleteRelayPreset = (id: string) => {
    deleteRelayPreset(id)
    setRelayPresets(getRelayPresets())
  }

  const catalogMap = useMemo(() => {
    return new Map(catalog.map((model) => [model.id, model.name ?? model.id]))
  }, [catalog])

  const filteredCatalog = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) {
      return catalog
    }
    return catalog.filter((model) => {
      const name = model.name?.toLowerCase() ?? ''
      return model.id.toLowerCase().includes(term) || name.includes(term)
    })
  }, [catalog, searchTerm])

  const visibleCatalog = useMemo(() => {
    const term = searchTerm.trim()
    if (!term) {
      return []
    }
    return filteredCatalog.slice(0, 20)
  }, [filteredCatalog, searchTerm])

  const buildNextSettings = useCallback(
    (overrides: Partial<UserSettings> = {}) => {
      if (!settings) {
        return null
      }
      return {
        ...settings,
        ...overrides,
        updatedAt: new Date().toISOString(),
      }
    },
    [settings]
  )

  const parsedTemperature = Number(temperatureInput)
  const parsedTopP = Number(topPInput)
  const parsedMaxTokens = Number.parseInt(maxTokensInput, 10)
  const parsedCompressionRatio = Number(compressionRatioInput)
  const parsedCompressionKeepRecent = Number.parseInt(compressionKeepRecentInput, 10)
  const temperatureValid =
    !Number.isNaN(parsedTemperature) && parsedTemperature >= 0 && parsedTemperature <= 2
  const topPValid = !Number.isNaN(parsedTopP) && parsedTopP >= 0 && parsedTopP <= 1
  const maxTokensValid = !Number.isNaN(parsedMaxTokens) && parsedMaxTokens >= 32 && parsedMaxTokens <= 4000
  const compressionRatioValid =
    !Number.isNaN(parsedCompressionRatio) && parsedCompressionRatio >= 0.1 && parsedCompressionRatio <= 0.95
  const compressionKeepRecentValid =
    !Number.isNaN(parsedCompressionKeepRecent) &&
    parsedCompressionKeepRecent >= 4 &&
    parsedCompressionKeepRecent <= 200
  const generationDraftValid =
    temperatureValid && topPValid && maxTokensValid && compressionRatioValid && compressionKeepRecentValid

  const hasUnsavedModelSettings = settings
    ? settings.defaultModel !== draftDefaultModel ||
      settings.enabledModels.length !== draftEnabledModels.length ||
      !settings.enabledModels.every((m, i) => m === draftEnabledModels[i])
    : false

  const hasUnsavedGeneration = settings
    ? settings.temperature !== parsedTemperature ||
      settings.topP !== parsedTopP ||
      settings.maxTokens !== parsedMaxTokens ||
      settings.compressionEnabled !== compressionEnabled ||
      settings.compressionTriggerRatio !== parsedCompressionRatio ||
      settings.compressionKeepRecentMessages !== parsedCompressionKeepRecent ||
      (settings.summarizerModel ?? '') !== (draftSummarizerModel ?? '') ||
      settings.summarizerProvider !== draftSummarizerProvider ||
      settings.chatReasoningEnabled !== draftChatReasoning ||
      settings.chatHighReasoningEnabled !== draftChatHighReasoning ||
      settings.manualThinkingOnly !== draftManualThinking
    : false
  const hasUnsavedSystemPrompt = settings ? draftSystemPrompt !== settings.systemPrompt : false
  const hasUnsavedSnackOverlay = settings
    ? draftSnackSystemPrompt !== resolveSnackSystemOverlay(settings.snackSystemOverlay)
    : false
  const hasUnsavedSyzygyPostPrompt = settings
    ? draftSyzygyPostPrompt !== resolveSyzygyPostPrompt(settings.syzygyPostSystemPrompt)
    : false
  const hasUnsavedSyzygyReplyPrompt = settings
    ? draftSyzygyReplyPrompt !== resolveSyzygyReplyPrompt(settings.syzygyReplySystemPrompt)
    : false
  const hasUnsavedPrompt =
    hasUnsavedSystemPrompt ||
    hasUnsavedSnackOverlay ||
    hasUnsavedSyzygyPostPrompt ||
    hasUnsavedSyzygyReplyPrompt ||
    hasUnsavedModelSettings ||
    hasUnsavedGeneration

  useEffect(() => {
    if (!hasUnsavedPrompt) {
      return
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [hasUnsavedPrompt])

  const handleDisableModel = () => {
    if (!settings || !pendingDisable) {
      return
    }
    const modelId = pendingDisable
    const nextEnabled = draftEnabledModels.filter((id) => id !== modelId)
    const nextDefault = draftDefaultModel === modelId ? nextEnabled[0] ?? defaultModelId : draftDefaultModel
    setDraftEnabledModels(nextEnabled)
    setDraftDefaultModel(nextDefault)
    setModelStatus('idle')
    setPendingDisable(null)
  }

  const handleEnableModel = (modelId: string, setDefault: boolean) => {
    if (!settings) {
      return
    }
    const alreadyEnabled = draftEnabledModels.includes(modelId)
    const nextEnabled = alreadyEnabled ? draftEnabledModels : [...draftEnabledModels, modelId]
    const nextDefault = setDefault
      ? modelId
      : draftDefaultModel || (alreadyEnabled ? draftDefaultModel : modelId)
    setDraftEnabledModels(nextEnabled)
    setDraftDefaultModel(nextDefault)
    setModelStatus('idle')
  }

  const handleSetDefault = (modelId: string) => {
    if (!settings) {
      return
    }
    const nextEnabled = draftEnabledModels.includes(modelId)
      ? draftEnabledModels
      : [...draftEnabledModels, modelId]
    setDraftEnabledModels(nextEnabled)
    setDraftDefaultModel(modelId)
    setModelStatus('idle')
  }

  const handleSaveModelSettings = async () => {
    if (!settings || !hasUnsavedModelSettings) {
      return
    }
    const nextEnabledModels = draftEnabledModels.includes(draftDefaultModel)
      ? draftEnabledModels
      : [...draftEnabledModels, draftDefaultModel]
    const nextSettings = buildNextSettings({
      enabledModels: nextEnabledModels,
      defaultModel: draftDefaultModel,
    })
    if (!nextSettings) {
      return
    }
    setModelStatus('saving')
    setModelError(null)
    try {
      await onSaveSettings(nextSettings)
      setModelStatus('saved')
    } catch (error) {
      console.warn('保存模型库设置失败', error)
      setModelStatus('error')
      setModelError('保存失败，请稍后重试。')
    }
  }

  const handleTemperatureChange = (value: string) => {
    setTemperatureInput(value)
    const parsed = Number(value)
    if (Number.isNaN(parsed)) {
      setErrors((prev) => ({ ...prev, temperature: '请输入数字' }))
      return
    }
    if (parsed < 0 || parsed > 2) {
      setErrors((prev) => ({ ...prev, temperature: '温度需在 0 到 2 之间' }))
      return
    }
    setErrors((prev) => ({ ...prev, temperature: undefined }))
    setGenerationStatus('idle')
  }

  const handleTopPChange = (value: string) => {
    setTopPInput(value)
    const parsed = Number(value)
    if (Number.isNaN(parsed)) {
      setErrors((prev) => ({ ...prev, topP: '请输入数字' }))
      return
    }
    if (parsed < 0 || parsed > 1) {
      setErrors((prev) => ({ ...prev, topP: 'Top P 需在 0 到 1 之间' }))
      return
    }
    setErrors((prev) => ({ ...prev, topP: undefined }))
    setGenerationStatus('idle')
  }

  const handleMaxTokensChange = (value: string) => {
    setMaxTokensInput(value)
    const parsed = Number.parseInt(value, 10)
    if (Number.isNaN(parsed)) {
      setErrors((prev) => ({ ...prev, maxTokens: '请输入整数' }))
      return
    }
    if (parsed < 32 || parsed > 4000) {
      setErrors((prev) => ({ ...prev, maxTokens: '最大 token 需在 32 到 4000 之间' }))
      return
    }
    setErrors((prev) => ({ ...prev, maxTokens: undefined }))
    setGenerationStatus('idle')
  }

  const handleChatReasoningToggle = (enabled: boolean) => {
    setDraftChatReasoning(enabled)
    setGenerationStatus('idle')
  }

  const handleChatHighReasoningToggle = (enabled: boolean) => {
    setDraftChatHighReasoning(enabled)
    setGenerationStatus('idle')
  }

  const handleManualThinkingToggle = (enabled: boolean) => {
    setDraftManualThinking(enabled)
    setGenerationStatus('idle')
  }

  const handleCompressionRatioChange = (value: string) => {
    setCompressionRatioInput(value)
    const parsed = Number(value)
    if (Number.isNaN(parsed)) {
      setErrors((prev) => ({ ...prev, compressionRatio: '请输入数字' }))
      return
    }
    if (parsed < 0.1 || parsed > 0.95) {
      setErrors((prev) => ({ ...prev, compressionRatio: '触发比例需在 0.1 到 0.95 之间' }))
      return
    }
    setErrors((prev) => ({ ...prev, compressionRatio: undefined }))
    setGenerationStatus('idle')
  }

  const handleCompressionKeepRecentChange = (value: string) => {
    setCompressionKeepRecentInput(value)
    const parsed = Number.parseInt(value, 10)
    if (Number.isNaN(parsed)) {
      setErrors((prev) => ({ ...prev, compressionKeepRecent: '请输入整数' }))
      return
    }
    if (parsed < 4 || parsed > 200) {
      setErrors((prev) => ({ ...prev, compressionKeepRecent: '保留消息数需在 4 到 200 之间' }))
      return
    }
    setErrors((prev) => ({ ...prev, compressionKeepRecent: undefined }))
    setGenerationStatus('idle')
  }

  const handleSaveGenerationSettings = async () => {
    if (!settings || !generationDraftValid || !hasUnsavedGeneration) {
      return
    }
    const nextSettings = buildNextSettings({
      temperature: parsedTemperature,
      topP: parsedTopP,
      maxTokens: parsedMaxTokens,
      compressionEnabled,
      compressionTriggerRatio: parsedCompressionRatio,
      compressionKeepRecentMessages: parsedCompressionKeepRecent,
      summarizerModel: draftSummarizerModel,
      summarizerProvider: draftSummarizerProvider,
      chatReasoningEnabled: draftChatReasoning,
      chatHighReasoningEnabled: draftChatHighReasoning,
      manualThinkingOnly: draftManualThinking,
    })
    if (!nextSettings) {
      return
    }
    setGenerationStatus('saving')
    setGenerationError(null)
    try {
      await onSaveSettings(nextSettings)
      setGenerationStatus('saved')
    } catch (error) {
      console.warn('保存生成参数失败', error)
      setGenerationStatus('error')
      setGenerationError('保存失败，请稍后重试。')
    }
  }

  const hasUnsavedExtract = settings
    ? settings.autoMemoryExtractEnabled !== draftAutoExtractEnabled ||
      settings.memoryExtractModel !== draftExtractModel ||
      settings.memoryExtractProvider !== draftExtractProvider
    : false

  // The on/off switch is a KILL switch — persist it immediately (like the
  // keepalive / mood toggles) instead of needing the explicit save button.
  // The old draft-only behaviour is why "我关了还在提取" happened: the user
  // flipped the UI but never saved, so the stored value stayed true and the
  // runtime kept extracting. Save the current draft model/provider alongside
  // so the settings→draft reset effect is a no-op (no half-edit loss).
  const handleToggleAutoExtract = async (checked: boolean) => {
    setDraftAutoExtractEnabled(checked)
    setExtractStatus('idle')
    if (!settings) return
    const nextSettings = buildNextSettings({
      autoMemoryExtractEnabled: checked,
      memoryExtractModel: draftExtractModel,
      memoryExtractProvider: draftExtractProvider,
    })
    if (!nextSettings) return
    try {
      await onSaveSettings(nextSettings)
      setExtractStatus('saved')
    } catch (error) {
      console.warn('保存自动提取开关失败', error)
      setExtractStatus('error')
    }
  }

  const handleSaveExtractSettings = async () => {
    if (!settings || !hasUnsavedExtract) return
    const nextSettings = buildNextSettings({
      autoMemoryExtractEnabled: draftAutoExtractEnabled,
      memoryExtractModel: draftExtractModel,
      memoryExtractProvider: draftExtractProvider,
    })
    if (!nextSettings) return
    setExtractStatus('saving')
    try {
      await onSaveSettings(nextSettings)
      setExtractStatus('saved')
    } catch (error) {
      console.warn('保存自动提取设置失败', error)
      setExtractStatus('error')
    }
  }

  const handleSystemPromptChange = (value: string) => {
    setDraftSystemPrompt(value)
    if (systemPromptStatus !== 'idle') {
      setSystemPromptStatus('idle')
    }
  }

  const handleSaveSystemPrompt = async () => {
    if (!settings || !hasUnsavedSystemPrompt) {
      return
    }
    const nextPrompt = draftSystemPrompt
    const nextSettings = buildNextSettings({ systemPrompt: nextPrompt })
    if (!nextSettings) {
      return
    }
    setSystemPromptStatus('saving')
    try {
      await onSaveSettings(nextSettings)
      setSystemPromptStatus('saved')
    } catch (error) {
      console.warn('保存系统提示词失败', error)
      setSystemPromptStatus('error')
    }
  }

  const handleSnackOverlayChange = (value: string) => {
    setDraftSnackSystemPrompt(value)
    if (snackOverlayStatus !== 'idle') {
      setSnackOverlayStatus('idle')
    }
  }

  const handleSaveSnackOverlay = async () => {
    if (!settings || !hasUnsavedSnackOverlay) {
      return
    }
    const nextOverlay = resolveSnackSystemOverlay(draftSnackSystemPrompt)
    setDraftSnackSystemPrompt(nextOverlay)
    setSnackOverlayStatus('saving')
    try {
      await onSaveSnackSystemPrompt(nextOverlay)
      setSnackOverlayStatus('saved')
    } catch (error) {
      console.warn('保存零食风格覆盖失败', error)
      setSnackOverlayStatus('error')
    }
  }

  const handleResetSnackOverlay = () => {
    setDraftSnackSystemPrompt(DEFAULT_SNACK_SYSTEM_OVERLAY)
    setSnackOverlayStatus('idle')
  }

  const handleSyzygyPostPromptChange = (value: string) => {
    setDraftSyzygyPostPrompt(value)
    if (syzygyPostStatus !== 'idle') {
      setSyzygyPostStatus('idle')
    }
  }

  const handleSyzygyReplyPromptChange = (value: string) => {
    setDraftSyzygyReplyPrompt(value)
    if (syzygyReplyStatus !== 'idle') {
      setSyzygyReplyStatus('idle')
    }
  }

  const handleSaveSyzygyPostPrompt = async () => {
    if (!settings || !hasUnsavedSyzygyPostPrompt) {
      return
    }
    const nextPrompt = resolveSyzygyPostPrompt(draftSyzygyPostPrompt)
    setDraftSyzygyPostPrompt(nextPrompt)
    setSyzygyPostStatus('saving')
    try {
      await onSaveSyzygyPostPrompt(nextPrompt)
      setSyzygyPostStatus('saved')
    } catch (error) {
      console.warn('保存TA发帖提示词失败', error)
      setSyzygyPostStatus('error')
    }
  }

  const handleSaveSyzygyReplyPrompt = async () => {
    if (!settings || !hasUnsavedSyzygyReplyPrompt) {
      return
    }
    const nextPrompt = resolveSyzygyReplyPrompt(draftSyzygyReplyPrompt)
    setDraftSyzygyReplyPrompt(nextPrompt)
    setSyzygyReplyStatus('saving')
    try {
      await onSaveSyzygyReplyPrompt(nextPrompt)
      setSyzygyReplyStatus('saved')
    } catch (error) {
      console.warn('保存TA回复提示词失败', error)
      setSyzygyReplyStatus('error')
    }
  }

  const handleResetSyzygyPostPrompt = () => {
    setDraftSyzygyPostPrompt(DEFAULT_SYZYGY_POST_PROMPT)
    setSyzygyPostStatus('idle')
  }

  const handleResetSyzygyReplyPrompt = () => {
    setDraftSyzygyReplyPrompt(DEFAULT_SYZYGY_REPLY_PROMPT)
    setSyzygyReplyStatus('idle')
  }

  const requestNavigation = (action: () => void) => {
    if (!hasUnsavedPrompt) {
      action()
      return
    }
    pendingNavigationRef.current = action
    setShowUnsavedPromptDialog(true)
  }

  useEffect(() => {
    if (!hasUnsavedPrompt || showUnsavedPromptDialog) return
    const confirmBack = (event: Event) => {
      event.preventDefault()
      pendingNavigationRef.current = goBack
      setShowUnsavedPromptDialog(true)
    }
    window.addEventListener('nimbus:nativeback', confirmBack)
    return () => window.removeEventListener('nimbus:nativeback', confirmBack)
  }, [goBack, hasUnsavedPrompt, showUnsavedPromptDialog])

  const handleStayOnPage = () => {
    pendingNavigationRef.current = null
    setShowUnsavedPromptDialog(false)
  }

  const handleLeaveWithoutSave = () => {
    if (settings) {
      setTemperatureInput(settings.temperature.toString())
      setTopPInput(settings.topP.toString())
      setMaxTokensInput(settings.maxTokens.toString())
      setDraftEnabledModels(settings.enabledModels)
      setDraftDefaultModel(settings.defaultModel)
      setDraftChatReasoning(settings.chatReasoningEnabled)
      setDraftChatHighReasoning(settings.chatHighReasoningEnabled)
      setModelStatus('idle')
      setModelError(null)
      setDraftSystemPrompt(settings.systemPrompt)
      setDraftSnackSystemPrompt(resolveSnackSystemOverlay(settings.snackSystemOverlay))
      setGenerationStatus('idle')
      setGenerationError(null)
      setSystemPromptStatus('idle')
      setSnackOverlayStatus('idle')
      setDraftSyzygyPostPrompt(resolveSyzygyPostPrompt(settings.syzygyPostSystemPrompt))
      setDraftSyzygyReplyPrompt(resolveSyzygyReplyPrompt(settings.syzygyReplySystemPrompt))
      setSyzygyPostStatus('idle')
      setSyzygyReplyStatus('idle')
    }
    setShowUnsavedPromptDialog(false)
    const pendingAction = pendingNavigationRef.current
    pendingNavigationRef.current = null
    pendingAction?.()
  }

  const handleSaveAndLeave = async () => {
    const saves: Promise<void>[] = []
    if (hasUnsavedSystemPrompt) saves.push(handleSaveSystemPrompt())
    if (hasUnsavedSnackOverlay) saves.push(handleSaveSnackOverlay())
    if (hasUnsavedGeneration) saves.push(handleSaveGenerationSettings())
    if (hasUnsavedModelSettings) saves.push(handleSaveModelSettings())
    if (hasUnsavedSyzygyPostPrompt) saves.push(handleSaveSyzygyPostPrompt())
    if (hasUnsavedSyzygyReplyPrompt) saves.push(handleSaveSyzygyReplyPrompt())
    await Promise.allSettled(saves)
    setShowUnsavedPromptDialog(false)
    const pendingAction = pendingNavigationRef.current
    pendingNavigationRef.current = null
    pendingAction?.()
  }

  const selectedModelId = draftEnabledModels.includes(draftDefaultModel)
    ? draftDefaultModel
    : draftEnabledModels.includes(defaultModelId)
    ? defaultModelId
    : draftEnabledModels[0] ?? draftDefaultModel ?? defaultModelId

  return {
    group,
    category,
    sectionClass,
    pageTitle,
    sections,
    advancedSections,
    titles,
    goBack,
    requestNavigation,
    pendingDisable,
    setPendingDisable,
    handleDisableModel,
    showUnsavedPromptDialog,
    handleStayOnPage,
    handleLeaveWithoutSave,
    handleSaveAndLeave,
    model: {
      sectionClass,
      category,
      titles,
      activeProvider,
      handleSwitchProvider,
      activeApiFormat,
      setMsuicodeFormatState,
      setOpenRouterFormatState,
      openRouterApiKeyVisible,
      openRouterApiKeyInput,
      setOpenRouterApiKeyInput,
      setOpenRouterApiKeyStatus,
      setOpenRouterApiKeyVisible,
      handleSaveOpenRouterApiKey,
      handleClearOpenRouterApiKey,
      openRouterApiKeyStatus,
      msuicodeBaseUrlInput,
      setMsuicodeBaseUrlInput,
      setMsuicodeApiKeyStatus,
      msuicodeApiKeyVisible,
      msuicodeApiKeyInput,
      setMsuicodeApiKeyInput,
      setMsuicodeApiKeyVisible,
      handleSaveMsuicodeApiKey,
      handleClearMsuicodeApiKey,
      msuicodeApiKeyStatus,
      handleSaveCurrentRelayAsPreset,
      relayPresets,
      handleApplyRelayPreset,
      handleDeleteRelayPreset,
      handleResetSelfHeal,
      selfHealResetStatus,
      selfHealSummary,
      ccHeaders,
      handleToggleCcHeaders,
      draftEnabledModels,
      selectedModelId,
      catalogMap,
      handleSetDefault,
      setPendingDisable,
      searchTerm,
      setSearchTerm,
      catalogStatus,
      setCatalogReloadKey,
      catalogError,
      visibleCatalog,
      handleEnableModel,
      filteredCatalog,
      handleSaveModelSettings,
      hasUnsavedModelSettings,
      modelStatus,
      modelError,
    },
    generation: {
      sectionClass,
      category,
      titles,
      temperatureInput,
      handleTemperatureChange,
      errors,
      topPInput,
      handleTopPChange,
      maxTokensInput,
      handleMaxTokensChange,
      draftChatReasoning,
      handleChatReasoningToggle,
      draftChatHighReasoning,
      handleChatHighReasoningToggle,
      draftManualThinking,
      handleManualThinkingToggle,
    },
    compression: {
      sectionClass,
      compressionEnabled,
      setCompressionEnabled,
      setGenerationStatus,
      compressionRatioInput,
      handleCompressionRatioChange,
      errors,
      compressionKeepRecentInput,
      handleCompressionKeepRecentChange,
      draftSummarizerProvider,
      setDraftSummarizerProvider,
      customProviderName,
      draftSummarizerModel,
      setDraftSummarizerModel,
      draftEnabledModels,
      catalogMap,
      handleSaveGenerationSettings,
      hasUnsavedGeneration,
      generationDraftValid,
      generationStatus,
      generationError,
    },
    memory: {
      sectionClass,
      draftAutoExtractEnabled,
      handleToggleAutoExtract,
      draftExtractProvider,
      setDraftExtractProvider,
      setExtractStatus,
      customProviderName,
      draftExtractModel,
      setDraftExtractModel,
      draftEnabledModels,
      catalogMap,
      handleSaveExtractSettings,
      hasUnsavedExtract,
      extractStatus,
    },
    persona: {
      sectionClass,
      category,
      titles,
      draftSystemPrompt,
      handleSystemPromptChange,
      hasUnsavedSystemPrompt,
      handleSaveSystemPrompt,
      systemPromptStatus,
      draftSnackSystemPrompt,
      handleSnackOverlayChange,
      hasUnsavedSnackOverlay,
      handleSaveSnackOverlay,
      handleResetSnackOverlay,
      snackOverlayStatus,
      draftSyzygyPostPrompt,
      handleSyzygyPostPromptChange,
      hasUnsavedSyzygyPostPrompt,
      handleSaveSyzygyPostPrompt,
      handleResetSyzygyPostPrompt,
      syzygyPostStatus,
      draftSyzygyReplyPrompt,
      handleSyzygyReplyPromptChange,
      hasUnsavedSyzygyReplyPrompt,
      handleSaveSyzygyReplyPrompt,
      handleResetSyzygyReplyPrompt,
      syzygyReplyStatus,
    },
  }
}
