const STORAGE_VPS_URL = 'nimbus_vps_url'
const STORAGE_VPS_KEY = 'nimbus_vps_api_key'
const STORAGE_PI_REVIEW = 'nimbus_vps_pi_review'
const STORAGE_PI_BACKGROUND_CHAT = 'nimbus_pi_background_chat'
export const PI_BACKGROUND_CHAT_CHANGED = 'nimbus-pi-background-chat-changed'

export const getVpsUrl = (): string => {
  if (typeof window === 'undefined') return ''
  return window.localStorage.getItem(STORAGE_VPS_URL)?.trim() ?? ''
}

export const saveVpsUrl = (url: string) => {
  if (typeof window === 'undefined') return
  const trimmed = url.trim().replace(/\/+$/, '')
  if (trimmed) window.localStorage.setItem(STORAGE_VPS_URL, trimmed)
  else window.localStorage.removeItem(STORAGE_VPS_URL)
}

export const getVpsApiKey = (): string => {
  if (typeof window === 'undefined') return ''
  return window.localStorage.getItem(STORAGE_VPS_KEY)?.trim() ?? ''
}

export const saveVpsApiKey = (key: string) => {
  if (typeof window === 'undefined') return
  const trimmed = key.trim()
  if (trimmed) window.localStorage.setItem(STORAGE_VPS_KEY, trimmed)
  else window.localStorage.removeItem(STORAGE_VPS_KEY)
}

export const isVpsConfigured = (): boolean => {
  return Boolean(getVpsUrl()) && Boolean(getVpsApiKey())
}

export const isPiReviewEnabled = (): boolean =>
  isVpsConfigured() && window.localStorage.getItem(STORAGE_PI_REVIEW) === '1'

export const setPiReviewEnabled = (enabled: boolean) => {
  if (enabled) window.localStorage.setItem(STORAGE_PI_REVIEW, '1')
  else window.localStorage.removeItem(STORAGE_PI_REVIEW)
}

export const isPiBackgroundChatEnabled = (): boolean =>
  isVpsConfigured() && window.localStorage.getItem(STORAGE_PI_BACKGROUND_CHAT) === '1'

export const setPiBackgroundChatEnabled = (enabled: boolean) => {
  if (enabled) window.localStorage.setItem(STORAGE_PI_BACKGROUND_CHAT, '1')
  else window.localStorage.removeItem(STORAGE_PI_BACKGROUND_CHAT)
  window.dispatchEvent(new Event(PI_BACKGROUND_CHAT_CHANGED))
}

export const vfetch = async (path: string, opts: RequestInit = {}): Promise<Response> => {
  const base = getVpsUrl()
  if (!base) throw new Error('VPS 未配置')
  const key = getVpsApiKey()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(key ? { 'x-api-key': key } : {}),
    ...(opts.headers as Record<string, string> ?? {})
  }
  return fetch(`${base}${path}`, { ...opts, headers })
}
