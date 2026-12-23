import { useEffect, useState } from 'react'
import { chatThemeChanged, defaultChatThemeState, loadChatThemes, type ChatThemeState } from '../storage/chatThemes'

export function useChatThemes(userId: string) {
  const [loaded, setLoaded] = useState<{ userId: string; state: ChatThemeState; error?: boolean }>()
  useEffect(() => {
    let current = true
    let changed = false
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; state: ChatThemeState }>).detail
      if (detail.userId !== userId) return
      changed = true
      setLoaded(detail)
    }
    window.addEventListener(chatThemeChanged, onChange)
    void loadChatThemes(userId).then(
      (state) => { if (current && !changed) setLoaded({ userId, state }) },
      () => { if (current && !changed) setLoaded({ userId, state: defaultChatThemeState, error: true }) },
    )
    return () => {
      current = false
      window.removeEventListener(chatThemeChanged, onChange)
    }
  }, [userId])

  const state = loaded?.userId === userId ? loaded.state : defaultChatThemeState
  const active = state.themes.find(({ id }) => id === state.activeId) ?? null
  return { ...state, active, ready: loaded?.userId === userId, error: loaded?.userId === userId && loaded.error }
}
