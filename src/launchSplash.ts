import atlasUrl from './assets/nimbus-launch.webp'
import './launchSplash.css'

const frameWidth = 540
const frameHeight = 290
const frameColumns = 6
const frameCount = 36
const frameDuration = 40
const contactTime = 1160
const fadeTime = 1410
const duration = 1820
const prepareTimeout = 160

export function startLaunchSplash(enabled: boolean, revealNative: () => void) {
  const isHomeLaunch = ['', '#', '#/'].includes(window.location.hash)
  if (!enabled || !isHomeLaunch || window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
    requestAnimationFrame(revealNative)
    return
  }

  const overlay = document.createElement('div')
  overlay.className = 'launch-splash'
  overlay.setAttribute('aria-hidden', 'true')

  const stage = document.createElement('div')
  stage.className = 'launch-splash__stage'
  const canvas = document.createElement('canvas')
  canvas.width = frameWidth
  canvas.height = frameHeight
  const glow = document.createElement('div')
  glow.className = 'launch-splash__glow'
  const context = canvas.getContext('2d')
  if (!context) {
    requestAnimationFrame(revealNative)
    return
  }

  stage.append(canvas, glow)
  overlay.append(stage)
  document.body.append(overlay)

  const atlas = new Image()
  let animationFrame = 0
  let previousFrame = -1
  let finished = false
  let revealed = false
  let deadline: number

  function reveal() {
    if (revealed) return
    revealed = true
    revealNative()
  }

  function finish() {
    if (finished) return
    finished = true
    window.clearTimeout(deadline)
    cancelAnimationFrame(animationFrame)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    atlas.onload = null
    atlas.onerror = null
    overlay.remove()
    reveal()
  }

  function onVisibilityChange() {
    if (document.hidden) finish()
  }

  atlas.onerror = finish
  atlas.onload = () => {
    if (finished) return
    window.clearTimeout(deadline)
    deadline = window.setTimeout(finish, duration)
    const start = performance.now()

    function paint(now: number) {
      const elapsed = Math.max(0, now - start)
      if (elapsed >= duration) {
        finish()
        return
      }

      const frame = Math.min(frameCount - 1, Math.floor(elapsed / frameDuration))
      if (context && frame !== previousFrame) {
        const x = (frame % frameColumns) * frameWidth
        const y = Math.floor(frame / frameColumns) * frameHeight
        context.clearRect(0, 0, frameWidth, frameHeight)
        context.drawImage(atlas, x, y, frameWidth, frameHeight, 0, 0, frameWidth, frameHeight)
        previousFrame = frame
      }

      if (elapsed >= contactTime) {
        const age = elapsed - contactTime
        glow.style.opacity = String(Math.min(age / 35, 1) * Math.exp(-age / 260))
        glow.style.scale = String(0.23 + 0.77 * Math.min(age / 280, 1))
      }
      if (elapsed >= fadeTime) {
        const fade = (elapsed - fadeTime) / (duration - fadeTime)
        overlay.style.opacity = String(1 - fade * fade * (3 - 2 * fade))
      }
      animationFrame = requestAnimationFrame(paint)
    }

    paint(start)
    reveal()
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  deadline = window.setTimeout(finish, prepareTimeout)
  atlas.src = atlasUrl
}
