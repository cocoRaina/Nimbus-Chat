export function createBackStack() {
  const layers = new Map<symbol, { priority: number; close: () => void }>()

  return {
    register(priority: number, close: () => void) {
      const id = Symbol()
      layers.set(id, { priority, close })
      return () => { layers.delete(id) }
    },
    consume() {
      let top: { priority: number; close: () => void } | undefined
      for (const layer of layers.values()) {
        if (!top || layer.priority >= top.priority) top = layer
      }
      if (!top) return false
      top.close()
      return true
    },
  }
}
