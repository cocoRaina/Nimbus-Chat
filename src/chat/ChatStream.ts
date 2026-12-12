// Track connection activity separately from reply content because relays can
// keep sending heartbeats after generation has stalled.
const CONNECTION_IDLE_MS = 180_000
const CONTENT_IDLE_MS = 300_000
const FOREGROUND_IDLE_MS = 8_000
const WATCHDOG_INTERVAL_MS = 4_000

export class ChatStream {
  private readonly controller = new AbortController()
  private lastChunkAt = Date.now()
  private lastContentAt = this.lastChunkAt
  private readonly watchdog = setInterval(() => this.checkForStall(), WATCHDOG_INTERVAL_MS)
  private detectedStall: 'connection' | 'content' | null = null

  get signal() {
    return this.controller.signal
  }

  get stallReason() {
    return this.detectedStall
  }

  markChunk() {
    this.lastChunkAt = Date.now()
  }

  markContent() {
    this.lastContentAt = Date.now()
  }

  resetActivity() {
    this.lastChunkAt = Date.now()
    this.lastContentAt = this.lastChunkAt
  }

  checkOnForeground() {
    // Mobile can leave a dead background connection waiting indefinitely.
    if (Date.now() - this.lastChunkAt > FOREGROUND_IDLE_MS) this.abort()
  }

  abort() {
    this.dispose()
    this.controller.abort()
  }

  dispose() {
    clearInterval(this.watchdog)
  }

  private checkForStall() {
    const now = Date.now()
    const idleMs = now - this.lastChunkAt
    const noContentMs = now - this.lastContentAt

    if (idleMs > CONNECTION_IDLE_MS) {
      this.detectedStall = 'connection'
      console.warn('流式响应停滞（无任何字节），主动中断', { idleMs })
      this.abort()
    } else if (noContentMs > CONTENT_IDLE_MS) {
      this.detectedStall = 'content'
      console.warn('流式响应空转（有字节无内容），主动中断', { noContentMs })
      this.abort()
    }
  }
}
