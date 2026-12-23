import type { CSSProperties } from 'react'

export type BubbleTheme = {
  text?: string
  image?: string
  slice?: string
  edges?: string
  padding?: string
}

export type ChatTheme = {
  id: string
  name: string
  wallpaper?: string
  background?: string
  composerImage?: string
  composer?: string
  composerText?: string
  composerIcon?: string
  sendColor?: string
  sendText?: string
  receive: BubbleTheme
  receiveGroup: BubbleTheme
  send: BubbleTheme
  sendGroup: BubbleTheme
}

export type ChatThemeState = { activeId: string | null; themes: ChatTheme[] }
export const defaultChatThemeState: ChatThemeState = { activeId: null, themes: [] }
export const chatThemeChanged = 'nimbus-chat-theme-changed'

function openThemeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('nimbus-chat-themes', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('preferences')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function accessThemes(userId: string, update?: (state: ChatThemeState) => ChatThemeState) {
  const db = await openThemeDb()
  try {
    return await new Promise<ChatThemeState>((resolve, reject) => {
      const transaction = db.transaction('preferences', update ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('preferences')
      const request = store.get(userId)
      let state = defaultChatThemeState
      let failure: unknown
      request.onsuccess = () => {
        state = request.result ?? defaultChatThemeState
        if (!update) return
        try {
          state = update(state)
          store.put(state, userId)
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
      transaction.oncomplete = () => resolve(state)
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('无法保存聊天主题'))
    })
  } finally {
    db.close()
  }
}

export const loadChatThemes = (userId: string) => accessThemes(userId)

async function updateChatThemes(userId: string, update: (previous: ChatThemeState) => ChatThemeState) {
  const state = await accessThemes(userId, update)
  window.dispatchEvent(new CustomEvent(chatThemeChanged, { detail: { userId, state } }))
}

export function setChatTheme(userId: string, theme: ChatTheme | null) {
  return updateChatThemes(userId, (previous) => ({
    activeId: theme?.id ?? null,
    themes: !theme || previous.themes.some(({ id }) => id === theme.id)
      ? previous.themes
      : [...previous.themes, theme],
  }))
}

export function removeChatTheme(userId: string, themeId: string) {
  return updateChatThemes(userId, (previous) => ({
    activeId: previous.activeId === themeId ? null : previous.activeId,
    themes: previous.themes.filter(({ id }) => id !== themeId),
  }))
}

function bubbleVars(side: string, bubble: BubbleTheme) {
  const key = '--chat-theme-' + side
  return {
    [key + '-text']: bubble.text,
    [key + '-image']: bubble.image && `url("${bubble.image}")`,
    [key + '-slice']: bubble.slice,
    [key + '-edges']: bubble.edges,
    [key + '-padding']: bubble.padding,
    [key + '-bg']: bubble.image ? 'transparent' : undefined,
    [key + '-shadow']: bubble.image ? 'none' : undefined,
  }
}

export function chatThemeStyle(theme: ChatTheme | null): CSSProperties {
  if (!theme) return {}
  return {
    '--chat-theme-wallpaper': theme.wallpaper && `url("${theme.wallpaper}")`,
    '--chat-theme-background': theme.background,
    '--chat-theme-composer-image': theme.composerImage && `url("${theme.composerImage}")`,
    '--chat-theme-composer': theme.composer,
    '--chat-theme-composer-text': theme.composerText,
    '--chat-theme-composer-icon': theme.composerIcon,
    '--chat-theme-send-color': theme.sendColor,
    '--chat-theme-send-text': theme.sendText,
    ...bubbleVars('in', theme.receive),
    ...bubbleVars('out', theme.send),
    ...bubbleVars('in-group', theme.receiveGroup),
    ...bubbleVars('out-group', theme.sendGroup),
  } as CSSProperties
}
