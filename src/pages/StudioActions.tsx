import { useEffect, useRef, useState } from 'react'

type Request = (
  signal: AbortSignal,
  resource: string,
  body?: object,
) => Promise<Response>

type Preview = { id: string; base: string; diff: string; paths: string[] }

export default function StudioActions({ request, instance, repairAvailable, githubAvailable, busy, suggestedDiff, initiallyOpen = false }: {
  request: Request
  instance?: string
  repairAvailable?: boolean
  githubAvailable?: boolean
  busy: boolean
  suggestedDiff?: string
  initiallyOpen?: boolean
}) {
  const [patch, setPatch] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [result, setResult] = useState<{ url: string } | null>(null)
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => active.current?.abort(), [])

  function changePatch(value: string) {
    setPatch(value)
    setPreview(null)
    setResult(null)
    setMessage('')
  }

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setMessage('')
    setWorking(true)
    try { await action(controller.signal) }
    catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '操作暂未确认。')
    } finally {
      active.current = null
      if (!controller.signal.aborted) setWorking(false)
    }
  }

  async function restart(signal: AbortSignal) {
    const current = await request(signal, 'codex')
    const baseline = await current.json() as { instance?: string }
    if (!baseline.instance) throw new Error('暂时无法确认当前网关版本。')
    await request(signal, 'repair/restart', { confirm: true })
    setMessage('已提交重启，正在检查网关恢复情况…')
    const check = new AbortController()
    const abortCheck = () => check.abort()
    signal.addEventListener('abort', abortCheck, { once: true })
    const timeout = window.setTimeout(abortCheck, 35_000)
    try {
      while (!check.signal.aborted && !signal.aborted) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        if (check.signal.aborted || signal.aborted) break
        try {
          const response = await request(check.signal, 'codex')
          const next = await response.json() as { instance?: string }
          if (next.instance && next.instance !== baseline.instance) {
            if (!signal.aborted) setMessage('已确认网关重启并恢复响应。')
            return
          }
        } catch {
          // Reverse proxy can briefly return an error while PM2 restarts the gateway.
        }
      }
      if (!signal.aborted) setMessage('尚未确认网关恢复，请打开 Console 查看状态。')
    } finally {
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abortCheck)
    }
  }

  if (!repairAvailable && !githubAvailable) return null

  return <details className="blue-surface studio-tools studio-actions" open={initiallyOpen}>
    <summary>修复与改动</summary>
    {repairAvailable && <section aria-label="VPS 修复">
      <button className="ghost" type="button" disabled={busy || working || !instance} onClick={() => {
        if (window.confirm('重启 Nimbus API？网关连接可能短暂中断，工作台会自动检查恢复。')) void run(restart)
      }}>重启 Nimbus API</button>
    </section>}
    {githubAvailable && <section aria-label="GitHub 改动">
      {suggestedDiff && <button className="ghost" type="button" disabled={working}
        onClick={() => changePatch(suggestedDiff)}>使用小 G 提出的补丁</button>}
      <label>Git 补丁
        <textarea value={patch} onChange={(event) => changePatch(event.target.value)}
          placeholder="粘贴 unified diff" rows={4} maxLength={48_000} disabled={working} />
      </label>
      <button className="ghost" type="button" disabled={working || !patch.trim()} onClick={() => void run(async (signal) => {
        setPreview(null)
        setResult(null)
        const response = await request(signal, 'github/preview', { patch })
        setPreview(await response.json() as Preview)
      })}>预览改动</button>
      {preview && <>
        <p>基于 <code>{preview.base.slice(0, 8)}</code>，{preview.paths.length} 个文件</p>
        <pre tabIndex={0} aria-label="GitHub 改动预览">{preview.diff}</pre>
        <button className="btn-primary" type="button" disabled={working || !!result} onClick={() => {
          if (!window.confirm('将这份已预览的改动推到新分支，并创建 GitHub 草稿 PR？')) return
          void run(async (signal) => {
            const response = await request(signal, 'github/draft', { confirm: true, id: preview.id })
            setResult(await response.json() as { url: string })
          })
        }}>创建草稿 PR</button>
      </>}
      {result && <p><a href={result.url} target="_blank" rel="noreferrer">查看 GitHub 草稿 PR</a></p>}
    </section>}
    {message && <p role="status">{message}</p>}
  </details>
}
