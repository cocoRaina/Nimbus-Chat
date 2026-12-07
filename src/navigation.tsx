import { useCallback, useEffect, useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'

const tabs = [
  { path: '/', label: 'Home', icon: 'M3 10l9-7 9 7v11h-6v-7H9v7H3z' },
  { path: '/chat', label: 'Chat', icon: 'M21 15a3 3 0 0 1-3 3H8l-5 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z' },
  { path: '/studio', label: 'Studio', icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9' },
  { path: '/life', label: 'Life', icon: 'M12 21v-9 M12 15C5 15 3 11 3 6c6 0 9 3 9 9z M12 12c0-6 4-9 9-9 0 6-3 9-9 9z' },
]

const isTab = (path: string) => path === '/chats' || tabs.some((tab) => tab.path === path)

function consumeBack() {
  for (const type of ['nimbus:modalback', 'nimbus:drawerback', 'nimbus:backbutton']) {
    if (!window.dispatchEvent(new Event(type, { cancelable: true }))) return true
  }
  return false
}

export function useAppBack(fallback = '/') {
  const navigate = useNavigate()
  return useCallback(() => {
    if (consumeBack()) return
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(fallback, { replace: true })
  }, [fallback, navigate])
}

const scrollPositions = new Map<string, number>()
const scrollSelector = '[data-nimbus-scroll], .app-shell__content, .memory-vault-page, .moments-page, .usage-page, .console-page'

export function AppNavigation({ enabled }: { enabled: boolean }) {
  const { pathname, search } = useLocation()
  const studioConversation = pathname === '/studio' && new URLSearchParams(search).get('view') === 'chat'
  const secondaryFallback = ['/checkin', '/health-sync', '/memory-vault', '/usage', '/export', '/console', '/snacks'].includes(pathname)
  const goBack = useAppBack(pathname.startsWith('/chat/') ? '/chats' : studioConversation ? '/studio' : secondaryFallback ? '/life' : '/')
  const [keyboard, setKeyboard] = useState(false)

  useEffect(() => {
    const cancelOverlay = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && consumeBack()) event.preventDefault()
    }
    window.addEventListener('keydown', cancelOverlay)
    if (Capacitor.getPlatform() !== 'android') {
      return () => window.removeEventListener('keydown', cancelOverlay)
    }
    const handle = CapacitorApp.addListener('backButton', () => {
      if (isTab(pathname) && pathname === '/' && !window.history.state?.idx) {
        if (!consumeBack()) void CapacitorApp.exitApp()
      } else {
        if (window.dispatchEvent(new Event('nimbus:nativeback', { cancelable: true }))) goBack()
      }
    })
    return () => {
      window.removeEventListener('keydown', cancelOverlay)
      void handle.then((listener) => listener.remove())
    }
  }, [goBack, pathname])

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let fullHeight = viewport.height
    const measure = () => {
      const target = document.activeElement
      const typing = target instanceof HTMLElement &&
        target.matches('textarea, input:not([type=button]):not([type=checkbox]), [contenteditable=true]')
      if (!typing) fullHeight = viewport.height
      setKeyboard(typing && fullHeight - viewport.height > 120)
    }
    viewport.addEventListener('resize', measure)
    window.addEventListener('focusin', measure)
    window.addEventListener('focusout', measure)
    return () => {
      viewport.removeEventListener('resize', measure)
      window.removeEventListener('focusin', measure)
      window.removeEventListener('focusout', measure)
    }
  }, [])

  useLayoutEffect(() => {
    if (pathname.startsWith('/chat/') || studioConversation) return
    const key = pathname + search
    const identify = (element: Element) => {
      const nodes = Array.from(document.querySelectorAll(scrollSelector))
      return key + ':' + nodes.indexOf(element)
    }
    const capture = (event: Event) => {
      if (event.target === document) scrollPositions.set(key, window.scrollY)
      if (event.target instanceof HTMLElement && event.target.matches(scrollSelector)) {
        scrollPositions.set(identify(event.target), event.target.scrollTop)
      }
    }
    const restored = new WeakSet<Element>()
    const restore = () => {
      for (const element of document.querySelectorAll<HTMLElement>(scrollSelector)) {
        if (restored.has(element) || !element.clientHeight) continue
        const position = scrollPositions.get(identify(element)) ?? 0
        if (position > element.scrollHeight - element.clientHeight) continue
        element.scrollTop = position
        restored.add(element)
      }
    }
    window.scrollTo(0, scrollPositions.get(key) ?? 0)
    restore()
    const observer = new MutationObserver(restore)
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true })
    document.addEventListener('scroll', capture, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('scroll', capture, true)
    }
  }, [pathname, search, studioConversation])

  if (!enabled || !isTab(pathname) || studioConversation || keyboard) return null
  return (
    <nav className="blue-tabbar" aria-label="主导航">
      {tabs.map(({ path, label, icon }) => (
        <Link key={path} to={path}
          aria-current={pathname === path || (path === '/chat' && pathname === '/chats') ? 'page' : undefined}
          onClick={(event) => {
          if (pathname === path) event.preventDefault()
        }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  )
}

export function usePageDraft(key: string): [string, Dispatch<SetStateAction<string>>] {
  const storageKey = 'nimbus.draft.' + key
  const [draft, setDraft] = useState(() => readDraft(storageKey))
  const [activeKey, setActiveKey] = useState(storageKey)
  if (activeKey !== storageKey) {
    setActiveKey(storageKey)
    setDraft(readDraft(storageKey))
  }
  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(storageKey, draft)
      else sessionStorage.removeItem(storageKey)
    } catch {
      // Keep the current draft in React when storage is unavailable.
    }
  }, [draft, storageKey])
  return [draft, setDraft]
}

function readDraft(key: string) {
  try {
    return sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}
