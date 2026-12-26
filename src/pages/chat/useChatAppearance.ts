import { useChatThemes } from '../../hooks/useChatThemes'
import { chatThemeStyle } from '../../storage/chatThemes'
import { useCallback, useMemo, useState } from 'react'
import {
  WALLPAPERS,
  type WallpaperId,
  getWallpaper,
  setWallpaper,
  getSoundEnabled,
} from '../../storage/chatFeel'
import type { ChatPageProps } from '../ChatPage'

export function useChatAppearance({ user }: Pick<ChatPageProps, 'user'>) {
  const { active: chatTheme } = useChatThemes(user?.id ?? 'local')
  const themeStyle = useMemo(() => chatThemeStyle(chatTheme), [chatTheme])
  const themedWallpaper = Boolean(chatTheme?.wallpaper || chatTheme?.background)
  const [wallpaper, setWallpaperState] = useState<WallpaperId>(() => getWallpaper())
  const [soundEnabled, setSoundEnabledState] = useState(() => getSoundEnabled())
  const cycleWallpaper = useCallback(() => {
    setWallpaperState((current) => {
      const idx = WALLPAPERS.findIndex((w) => w.id === current)
      const next = WALLPAPERS[(idx + 1) % WALLPAPERS.length].id
      setWallpaper(next)
      return next
    })
  }, [])

  return {
    chatTheme,
    themeStyle,
    themedWallpaper,
    wallpaper,
    soundEnabled,
    setSoundEnabledState,
    cycleWallpaper,
  }
}
