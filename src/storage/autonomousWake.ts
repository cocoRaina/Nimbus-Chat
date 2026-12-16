import { supabase } from '../supabase/client'

import { getProviderConfig, type ApiFormat } from './apiProvider'

// The client updates settings only. The scheduler owns status and counters.
export type WakeProvider = 'openrouter' | 'relay'
export type WakeFormat = 'auto' | ApiFormat

export type AutonomousWakeConfig = {
  enabled: boolean
  wakeProvider: WakeProvider
  wakeModel: string
  wakeFormat: WakeFormat
  lastNote: string
  maxWakesPerDay: number
}

export const DEFAULT_WAKE_CONFIG: AutonomousWakeConfig = {
  enabled: true,
  wakeProvider: 'openrouter',
  wakeModel: '',
  wakeFormat: 'auto',
  lastNote: '',
  maxWakesPerDay: 6,
}

const clampWakes = (n: unknown): number => {
  const v = typeof n === 'number' ? n : Number(n)
  if (!Number.isFinite(v)) return DEFAULT_WAKE_CONFIG.maxWakesPerDay
  return Math.max(1, Math.min(12, Math.round(v)))
}

// 读当前配置。表里没有行（理论上不该）时返回默认值。
export const fetchAutonomousWakeConfig = async (): Promise<AutonomousWakeConfig> => {
  if (!supabase) return DEFAULT_WAKE_CONFIG
  const { data, error } = await supabase
    .from('autonomous_state')
    .select('enabled, wake_provider, wake_model, wake_format, max_wakes_per_day, last_note')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('找不到自主唤醒设置')
  return {
    enabled: data.enabled !== false,
    wakeProvider: data.wake_provider === 'relay' ? 'relay' : 'openrouter',
    wakeModel: data.wake_model ?? '',
    wakeFormat: ['anthropic', 'openai', 'gemini'].includes(data.wake_format) ? data.wake_format : 'auto',
    lastNote: data.last_note ?? '',
    maxWakesPerDay: clampWakes(data.max_wakes_per_day),
  }
}

export const saveAutonomousWakeConfig = async (
  cfg: AutonomousWakeConfig,
): Promise<{ ok: boolean; error?: string }> => {
  if (!supabase) return { ok: false, error: '未连接 Supabase' }
  if (cfg.wakeProvider === 'openrouter' && cfg.wakeFormat === 'gemini') {
    return { ok: false, error: 'OpenRouter 请选自动或 OpenAI 兼容格式来调用 Gemini' }
  }
  const { data, error } = await supabase
    .from('autonomous_state')
    .update({
      enabled: cfg.enabled,
      wake_provider: cfg.wakeProvider,
      wake_model: cfg.wakeModel.trim() || null,
      wake_format: cfg.wakeFormat,
      max_wakes_per_day: clampWakes(cfg.maxWakesPerDay),
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1)
    .select('id')
    .maybeSingle()
  if (error || !data) return { ok: false, error: error?.message ?? '设置未保存，请检查账号权限' }
  return { ok: true }
}

export async function syncWakeChatRoute() {
  if (!supabase) return
  const { id, baseUrl, format, apiKey } = getProviderConfig()
  if (!apiKey) return

  let relayFingerprint: string | undefined
  if (id === 'msuicode') {
    const url = new URL(baseUrl)
    const base = url.origin + url.pathname.replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '')
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base))
    relayFingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  const { error } = await supabase.from('autonomous_state').update({
    chat_route: {
      provider: id === 'msuicode' ? 'relay' : 'openrouter',
      format,
      ...(relayFingerprint && { relay_fingerprint: relayFingerprint }),
    },
  }).eq('id', 1).select('id').single()
  if (error) throw error
}
