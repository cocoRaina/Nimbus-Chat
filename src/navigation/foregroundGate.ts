export function createForegroundGate(onForeground: () => void) {
  let foreground = false
  let nativeActive = true

  function observe(visible: boolean, nativeState?: boolean) {
    if (nativeState !== undefined) nativeActive = nativeState
    const next = visible && nativeActive
    const entering = next && !foreground
    foreground = next
    if (entering) onForeground()
  }

  return { observe }
}
