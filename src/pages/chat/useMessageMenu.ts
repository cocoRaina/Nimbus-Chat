import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { buzz } from './buzz'

export function useMessageMenu() {
  const [openActionsId, setOpenActionsId] = useState<string | null>(null)
  const [actionsMenuPosition, setActionsMenuPosition] = useState<{ top: number; left: number } | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const longPressTargetRef = useRef<{ id: string; element: HTMLElement | null } | null>(null)
  const actionsMenuRef = useRef<HTMLDivElement | null>(null)
  // Rect of the bubble that opened the menu — used by the layout-flip
  // effect below to decide above vs below placement. Ref rather than
  // state because we only need it during the post-render measurement.
  const actionsAnchorRef = useRef<DOMRect | null>(null)
  // TG 式长按抬起：被按气泡的 DOM 节点 + 打开瞬间的位置，portal 里克隆浮起。
  const liftedBubbleRef = useRef<{ element: HTMLElement; rect: DOMRect } | null>(null)
  // useCallback for handlers passed into MessageRow — keep refs stable
  // so the memoised row doesn't churn on every parent render.
  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    longPressTargetRef.current = null
  }, [])

  useEffect(() => cancelLongPress, [cancelLongPress])

  const startLongPress = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, messageId: string) => {
      if (event.pointerType === 'mouse') return
      cancelLongPress()
      const element = event.currentTarget
      longPressTargetRef.current = { id: messageId, element }
      longPressTimerRef.current = window.setTimeout(() => {
        const target = longPressTargetRef.current
        longPressTimerRef.current = null
        if (!target || target.id !== messageId) return
        const rect = target.element?.getBoundingClientRect()
        if (rect) {
          actionsAnchorRef.current = rect
          // TG 式抬起：记住被按的气泡，portal 里克隆一份浮在遮罩上。
          liftedBubbleRef.current = target.element ? { element: target.element, rect } : null
          // Initial guess — the layout effect refines this once the menu
          // is in the DOM and we know its actual height.
          setActionsMenuPosition({ top: rect.bottom + 4, left: rect.left })
        }
        buzz()
        setOpenActionsId(messageId)
      }, 500)
    },
    [cancelLongPress]
  )

  const handleContextMenuOpen = useCallback((event: ReactMouseEvent<HTMLDivElement>, messageId: string) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    actionsAnchorRef.current = rect
    liftedBubbleRef.current = { element: event.currentTarget, rect }
    setActionsMenuPosition({ top: rect.bottom + 4, left: rect.left })
    setOpenActionsId(messageId)
  }, [])

  useEffect(() => {
    if (!openActionsId) {
      setActionsMenuPosition(null)
      return
    }
    // Position is captured at open-time by startLongPress / handleContextMenuOpen.
    // On scroll or resize the menu would drift off the originating bubble — closing
    // it is the cleanest behaviour (also matches iOS native action menus).
    const closeOnViewportChange = () => setOpenActionsId(null)
    window.addEventListener('resize', closeOnViewportChange)
    window.addEventListener('scroll', closeOnViewportChange, true)
    return () => {
      window.removeEventListener('resize', closeOnViewportChange)
      window.removeEventListener('scroll', closeOnViewportChange, true)
    }
  }, [openActionsId])

  // After the menu renders, measure it and flip above the bubble if there's
  // no room below. Without this the menu sat off-screen / under the input
  // when the user long-pressed a bubble near the bottom (her 17:41 screenshot).
  // Runs synchronously before paint via useLayoutEffect so there's no flash.
  useLayoutEffect(() => {
    if (!openActionsId) return
    const anchor = actionsAnchorRef.current
    const menu = actionsMenuRef.current
    if (!anchor || !menu) return
    const menuH = menu.offsetHeight
    const menuW = menu.offsetWidth
    const vh = window.innerHeight
    const vw = window.innerWidth
    const margin = 8
    let top = anchor.bottom + 4
    if (top + menuH > vh - margin) {
      const above = anchor.top - menuH - 4
      top = above >= margin ? above : Math.max(margin, vh - menuH - margin)
    }
    let left = anchor.left
    if (left + menuW > vw - margin) left = vw - menuW - margin
    if (left < margin) left = margin
    setActionsMenuPosition({ top, left })
  }, [openActionsId])

  useEffect(() => {
    if (!openActionsId) {
      return
    }

    const handleClick = (event: MouseEvent) => {
      if (actionsMenuRef.current?.contains(event.target as Node)) {
        return
      }
      setOpenActionsId(null)
    }

    document.addEventListener('click', handleClick)
    return () => {
      document.removeEventListener('click', handleClick)
    }
  }, [openActionsId])

  return {
    openActionsId,
    setOpenActionsId,
    actionsMenuPosition,
    actionsMenuRef,
    liftedBubbleRef,
    cancelLongPress,
    startLongPress,
    handleContextMenuOpen,
  }
}
