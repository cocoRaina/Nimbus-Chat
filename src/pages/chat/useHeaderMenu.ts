import { useEffect, useRef, useState } from 'react'

export function useHeaderMenu() {
  const [openHeaderMenu, setOpenHeaderMenu] = useState(false)
  const [headerMenuPosition, setHeaderMenuPosition] = useState({ top: 0, right: 0 })
  const headerMenuRef = useRef<HTMLDivElement | null>(null)
  // The header menu is rendered via createPortal into document.body, so
  // it's NOT a DOM descendant of headerMenuRef (the .header-actions
  // wrap). Click-outside has to test both refs or taps on items inside
  // the portal close the menu — and worse, for native <select> elements
  // the menu unmounts before the system picker has bound to the select,
  // so the picker silently cancels and the dropdown can't be opened at all.
  const headerMenuPortalRef = useRef<HTMLDivElement | null>(null)
  const headerMenuButtonRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!openHeaderMenu) {
      return
    }

    const updateHeaderMenuPosition = () => {
      const triggerRect = headerMenuButtonRef.current?.getBoundingClientRect()
      if (!triggerRect) {
        return
      }
      setHeaderMenuPosition({
        top: triggerRect.bottom + 6,
        right: Math.max(window.innerWidth - triggerRect.right, 12),
      })
    }

    updateHeaderMenuPosition()
    window.addEventListener('resize', updateHeaderMenuPosition)
    window.addEventListener('scroll', updateHeaderMenuPosition, true)

    return () => {
      window.removeEventListener('resize', updateHeaderMenuPosition)
      window.removeEventListener('scroll', updateHeaderMenuPosition, true)
    }
  }, [openHeaderMenu])

  useEffect(() => {
    if (!openHeaderMenu) {
      return
    }
    const handleClick = (event: MouseEvent) => {
      const target = event.target as Node
      if (headerMenuRef.current?.contains(target)) return
      if (headerMenuPortalRef.current?.contains(target)) return
      setOpenHeaderMenu(false)
    }
    document.addEventListener('click', handleClick)
    return () => {
      document.removeEventListener('click', handleClick)
    }
  }, [openHeaderMenu])

  return {
    openHeaderMenu,
    setOpenHeaderMenu,
    headerMenuPosition,
    headerMenuRef,
    headerMenuPortalRef,
    headerMenuButtonRef,
  }
}
