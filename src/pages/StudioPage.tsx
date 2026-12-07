import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { isNativeStreamAvailable, nativeStreamFetchOrThrow } from '../native/streamHttp'
import { getVpsUrl } from '../storage/vpsConfig'
import { supabase } from '../supabase/client'

type StudioTool = {
  id: string
  label: string
  status: 'running' | 'completed' | 'failed' | 'interrupted'
}
type StudioMessage = { id: string; role: 'user' | 'assistant'; text: string; tools?: StudioTool[] }
type StudioState = { messages: StudioMessage[]; running: boolean; blocked: boolean; error: string | null }
type StudioEvent = { type: 'start' } | { type: 'delta'; text: string } | { type: 'tool'; tool: StudioTool } | ({ type: 'done' } & StudioState)

async function studioRequest(signal: AbortSignal, text?: string) {
  const base = getVpsUrl()
  if (!base) throw new Error('请先填写 VPS 地址。')
  const url = new URL(base)
  if (url.protocol !== 'https:') throw new Error('Studio 需要 HTTPS 的 VPS 地址。')
  const { data } = await supabase?.auth.getSession() ?? {}
  if (!data?.session?.access_token) throw new Error('请重新登录后使用 Studio。')
  const endpoint = base + '/api/studio/codex'
  const init = {
    method: text === undefined ? 'GET' : 'POST',
    signal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
    body: text === undefined ? undefined : JSON.stringify({ text }),
  }
  const res = isNativeStreamAvailable()
    ? await nativeStreamFetchOrThrow(endpoint, { ...init, rejectRedirects: true })
    : await fetch(endpoint, { ...init, redirect: 'error' })
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel()
    throw new Error('Studio 网关发生重定向。请在设置中填写最终的 HTTPS 地址。')
  }
  if (!res.ok) {
    const error = await res.json().catch(() => ({}))
    throw new Error(typeof error.error === 'string' ? error.error : '暂时无法连接 Studio 网关。')
  }
  return res
}

async function readStudioEvents(response: Response, receive: (event: StudioEvent) => void) {
  if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
    throw new Error('VPS 未返回 Studio 消息流。')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false
  try {
    while (true) {
      const result = await reader.read()
      buffer += decoder.decode(result.value, { stream: !result.done })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        const json = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5)).join('\n')
        if (!json) continue
        const event = JSON.parse(json) as StudioEvent
        receive(event)
        if (event.type === 'done') done = true
      }
      if (result.done) break
    }
  } finally {
    reader.releaseLock()
  }
  if (!done) throw new Error('连接已中断。请刷新会话状态。')
}

const toolStatus = { running: '进行中', completed: '已完成', failed: '失败', interrupted: '结果未确认' }

function ToolRecords({ tools }: { tools: StudioTool[] }) {
  if (!tools.length) return null
  return <details className="studio-tools">
    <summary>工具记录 · {tools.length} 步</summary>
    <ol>{tools.map((tool) => <li key={tool.id}><span>{tool.label}</span><small>{toolStatus[tool.status]}</small></li>)}</ol>
  </details>
}

export default function StudioPage() {
  const [state, setState] = useState<StudioState | null>(null)
  const [draft, setDraft] = useState('')
  const [partial, setPartial] = useState('')
  const [outgoing, setOutgoing] = useState('')
  const [tools, setTools] = useState<StudioTool[]>([])
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const request = useRef<AbortController | null>(null)
  const hasVps = Boolean(getVpsUrl())

  const refresh = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await studioRequest(signal)
      const next = await response.json() as StudioState
      if (signal.aborted) return
      setState(next)
      setError('')
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '无法加载会话。')
    }
  }, [])

  useEffect(() => {
    if (!hasVps || sending) return
    const controller = new AbortController()
    let timer: number | undefined
    const poll = async () => {
      await refresh(controller.signal)
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 3000)
    }
    if (state?.running) void poll()
    else void refresh(controller.signal)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [hasVps, sending, state?.running, refresh])

  useEffect(() => () => request.current?.abort(), [])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || !state || sending || state.running || state.blocked) return
    const text = draft.trim()
    const controller = new AbortController()
    request.current = controller
    let accepted = false
    setSending(true)
    setError('')
    setPartial('')
    setTools([])
    try {
      await readStudioEvents(await studioRequest(controller.signal, text), (update) => {
        if (update.type === 'start') {
          accepted = true
          setDraft('')
          setOutgoing(text)
        } else if (update.type === 'delta') {
          setPartial((value) => value + update.text)
        } else if (update.type === 'tool') {
          setTools((records) => records.some((tool) => tool.id === update.tool.id)
            ? records.map((tool) => tool.id === update.tool.id ? update.tool : tool)
            : [...records, update.tool])
        } else if (update.type === 'done') {
          setState(update)
        }
      })
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (accepted) setState((value) => value && { ...value, running: true })
        else setState(null)
        setError(cause instanceof Error ? cause.message : '发送失败，请查看会话状态。')
      }
    } finally {
      if (!controller.signal.aborted) {
        setSending(false)
        setPartial('')
        setOutgoing('')
        setTools([])
      }
    }
  }

  return (
    <main className="blue-page blue-simple studio-chat" data-nimbus-scroll="studio">
      <header className="blue-page-heading blue-simple-heading"><h1>编码工作台</h1></header>
      <section className="blue-surface studio-conversation" aria-label="与阿 G 的会话">
        <header><h2>阿 G</h2><small>{sending || state?.running ? '处理中…' : 'Codex · 只读工作区'}</small></header>
        {!hasVps ? <p>先在设置填写 VPS 地址，再连接阿 G。<Link to="/settings/preferences?section=vps">打开 VPS 设置</Link></p>
          : !state && !error ? <p role="status">正在连接…</p> : null}
        {state?.messages.map(({ id, role, text, tools }) => <article key={id}>
          {tools && <ToolRecords tools={tools} />}
          {text && <p className={`studio-message studio-message--${role}`}>{text}</p>}
        </article>)}
        {outgoing && <p className="studio-message studio-message--user">{outgoing}</p>}
        <ToolRecords tools={tools} />
        {partial && <p className="studio-message studio-message--assistant">{partial}</p>}
        {(error || state?.error) && <p role="status">{error || state?.error}</p>}
        {hasVps && error && !sending && <button className="ghost" type="button" onClick={() => {
          const controller = new AbortController()
          request.current?.abort()
          request.current = controller
          void refresh(controller.signal)
        }}>刷新会话</button>}
        {state && !state.blocked && <form onSubmit={(event) => void send(event)}>
          <textarea aria-label="给阿 G 的消息" placeholder="给阿 G 发消息…" rows={2} maxLength={8000}
            value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button className="btn-primary" type="submit" disabled={sending || state.running || !draft.trim()}>发送</button>
        </form>}
      </section>
    </main>
  )
}
