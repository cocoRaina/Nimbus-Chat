import { useEffect, useRef, useState } from 'react'
import ConfirmDialog from '../components/ConfirmDialog'

type Preview = { id: string; base: string; diff: string; paths: string[] }

export default function StudioActions({ request, busy, suggestedDiff }: {
  request: (signal: AbortSignal, resource: string, body: object) => Promise<Response>
  busy: boolean
  suggestedDiff?: string
}) {
  const [manualPatch, setManualPatch] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [result, setResult] = useState<{ url: string } | null>(null)
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const active = useRef<AbortController | null>(null)
  const patch = suggestedDiff ?? manualPatch

  useEffect(() => () => active.current?.abort(), [])

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (busy || active.current) return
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

  return <details className={suggestedDiff ? 'studio-change-card' : 'studio-stat studio-change-card'}>
    <summary>{suggestedDiff ? '小 G 提出的改动' : '从 Git 补丁创建草稿 PR'}</summary>
    {!suggestedDiff && <label>Git 补丁
      <textarea value={manualPatch} disabled={working} rows={4} maxLength={48_000}
        onChange={(event) => {
          setManualPatch(event.target.value)
          setPreview(null)
          setResult(null)
          setMessage('')
        }} />
    </label>}
    {!preview && <button className="studio-status-action" type="button" disabled={busy || working || !patch.trim()}
      onClick={() => void run(async (signal) => {
        const response = await request(signal, 'github/preview', { patch })
        setPreview(await response.json() as Preview)
      })}>{working ? '正在生成预览…' : '预览改动'}</button>}
    {preview && <>
      <p>{preview.paths.length} 个文件 · 基于 <code>{preview.base.slice(0, 8)}</code></p>
      <pre tabIndex={0} aria-label="GitHub 改动预览">{preview.diff}</pre>
      {result ? <p><a href={result.url} target="_blank" rel="noreferrer">查看 GitHub 草稿 PR</a></p>
        : <button className="studio-status-action" type="button" disabled={busy || working}
            onClick={() => setConfirmOpen(true)}>{working ? '正在创建…' : '创建草稿 PR'}</button>}
    </>}
    {message && <p role="status">{message}</p>}
    <ConfirmDialog open={confirmOpen} title="创建草稿 PR？"
      description="这份改动会提交到新的 GitHub 分支，并创建草稿 PR。"
      confirmLabel="创建草稿 PR" confirmDisabled={busy || working}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => {
        setConfirmOpen(false)
        if (!preview || result) return
        void run(async (signal) => {
          const response = await request(signal, 'github/draft', { confirm: true, id: preview.id })
          setResult(await response.json() as { url: string })
        })
      }} />
  </details>
}
