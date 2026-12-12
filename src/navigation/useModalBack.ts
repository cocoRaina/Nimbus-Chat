import { useEffect, useEffectEvent } from 'react'
import { createBackStack } from './backStack'

export const modalBackStack = createBackStack()

export function useModalBack(open: boolean, onClose: () => void, priority = 0) {
  const close = useEffectEvent(onClose)

  useEffect(() => {
    if (open) return modalBackStack.register(priority, () => close())
  }, [open, priority])
}
