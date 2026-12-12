import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { modalBackStack } from './useModalBack'

export function consumeBack() {
  if (modalBackStack.consume()) return true
  for (const type of ['nimbus:drawerback', 'nimbus:backbutton']) {
    if (!window.dispatchEvent(new Event(type, { cancelable: true }))) return true
  }
  return false
}

export function useRouteBack(fallback: string) {
  const navigate = useNavigate()
  return useCallback(() => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(fallback, { replace: true })
  }, [fallback, navigate])
}

export function useAppBack(fallback = '/') {
  const routeBack = useRouteBack(fallback)
  return useCallback(() => {
    if (!consumeBack()) routeBack()
  }, [routeBack])
}
