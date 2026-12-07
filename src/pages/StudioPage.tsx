import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { isNativeStreamAvailable, nativeStreamFetchOrThrow } from '../native/streamHttp'
import { getVpsUrl } from '../storage/vpsConfig'
import studioWindow from '../assets/studio-window.webp'
import StudioActions from './StudioActions'
import { supabase } from '../supabase/client'

type StudioTool = {
  id: string
  label: string
  status: 'running' | 'completed' | 'failed' | 'interrupted'
}
type StudioMessage = { id: string; role: 'user' | 'assistant'; speaker?: 'xiaoji'; text: string; tools?: StudioTool[] }
type StudioState = { messages: StudioMessage[]; running: boolean; blocked: boolean; error: string | null; xiaojiAvailable?: boolean; instance?: string; repairAvailable?: boolean; githubAvailable?: boolean }
type StudioEvent = { type: 'start' } | { type: 'delta'; text: string } | { type: 'tool'; tool: StudioTool } | ({ type: 'done' } & StudioState)

type Patrol = {
  checkedAt: string
  memoryUsed: number
  diskUsed: number | null
  load1: number
  services: { name: string; online: boolean }[] | null
}

type Quota = {
  checkedAt: number
  windows: {
    key: 'primary' | 'secondary'
    usedPercent: number
    durationMins: number | null
    resetsAt: number | null
  }[]
}

type Participants = 'codex' | 'both'

async function studioRequest(signal: AbortSignal, text?: string, resource = 'codex', participants: Participants = 'codex', payload?: object) {
  const base = getVpsUrl()
  if (!base) throw new Error('请先填写 VPS 地址。')
  const url = new URL(base)
  if (url.protocol !== 'https:') throw new Error('Studio 需要 HTTPS 的 VPS 地址。')
  const { data } = await supabase?.auth.getSession() ?? {}
  if (!data?.session?.access_token) throw new Error('请重新登录后使用 Studio。')
  const endpoint = base + '/api/studio/' + resource
  const body = payload ?? (text === undefined ? undefined : { text, participants })
  const init = {
    method: body === undefined ? 'GET' : 'POST',
    signal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
  const res = isNativeStreamAvailable()
    ? await nativeStreamFetchOrThrow(endpoint, { ...init, rejectRedirects: true }, resource.startsWith('github/') ? 150_000 : undefined)
    : await fetch(endpoint, { ...init, redirect: 'error' })
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel()
    throw new Error('Studio 网关发生重定向。请在设置中填写最终的 HTTPS 地址。')
  }
  if (!res.ok) {
    const error = await res.json().catch(() => ({}))
    if (res.status === 401) throw new Error('请重新登录 Nimbus 后再打开 Studio。')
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

function quotaLabel(duration: number | null, key: Quota['windows'][number]['key']) {
  if (!duration) return key === 'primary' ? '主要限额' : '补充限额'
  if (duration % 1440 === 0) return `${duration / 1440} 天限额`
  if (duration % 60 === 0) return `${duration / 60} 小时限额`
  return `${duration} 分钟限额`
}

export default function StudioPage() {
  const [query, setQuery] = useSearchParams()
  const inConversation = query.get('view') === 'chat'
  const [state, setState] = useState<StudioState | null>(null)
  const [draft, setDraft] = useState('')
  const participants: Participants = query.get('mode') === 'both' ? 'both' : 'codex'
  function openConversation(mode: Participants = participants, replace = false) {
    setQuery({ view: 'chat', mode }, { replace })
  }
  const [patrol, setPatrol] = useState<Patrol | null>(null)
  const [quota, setQuota] = useState<Quota | null>(null)
  const [quotaFailed, setQuotaFailed] = useState(false)
  const [quotaRefresh, setQuotaRefresh] = useState(0)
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

  useEffect(() => {
    if (!hasVps) return
    const controller = new AbortController()
    const refreshPatrol = async () => {
      try {
        const response = await studioRequest(controller.signal, undefined, 'patrol')
        const data = await response.json() as { report: Patrol | null }
        if (!controller.signal.aborted) setPatrol(data.report)
      } catch {
        if (!controller.signal.aborted) setPatrol(null)
      }
    }
    void refreshPatrol()
    const timer = window.setInterval(() => void refreshPatrol(), 60_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [hasVps])

  useEffect(() => {
    if (!hasVps) return
    const controller = new AbortController()
    const refreshQuota = async () => {
      try {
        const response = await studioRequest(controller.signal, undefined, 'quota')
        const next = await response.json() as Quota
        if (!controller.signal.aborted) {
          setQuota(next)
          setQuotaFailed(false)
        }
      } catch {
        if (!controller.signal.aborted) setQuotaFailed(true)
      }
    }
    void refreshQuota()
    const timer = window.setInterval(() => void refreshQuota(), 60_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [hasVps, quotaRefresh])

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
      await readStudioEvents(await studioRequest(controller.signal, text, 'codex', state.xiaojiAvailable ? participants : 'codex'), (update) => {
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
          setState((previous) => ({ ...previous, ...update }))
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

  const suggestedDiff = state?.messages.slice().reverse().find(({ role, speaker, text }) =>
    role === 'assistant' && !speaker && /```diff\r?\n/.test(text))?.text.match(/```diff\r?\n([\s\S]*?)\r?\n```/)?.[1]

  const recent = state?.messages.filter(({ role }) => role === 'user').at(-1)

  if (!inConversation) return (
    <main className="blue-page blue-simple studio-chat studio-home" data-nimbus-scroll="studio">
      <header className="studio-banner">
        <img src={studioWindow} alt="" fetchPriority="high" />
        <div className="studio-banner-content">
          <div className="studio-heading"><h1>Studio</h1><Link to="/console">Console <span aria-hidden="true">›</span></Link></div>
          <span className="studio-repo">Nimbus-Chat · main</span>
        </div>
      </header>
      <div className="studio-modes" aria-label="选择会话模式">
        <button type="button" onClick={() => openConversation('codex')}>
          <span className="studio-badge" aria-hidden="true">G</span><strong>小 G</strong><span aria-hidden="true">›</span>
        </button>
        <button type="button" disabled={!state?.xiaojiAvailable} onClick={() => openConversation('both')}>
          <span className="studio-badge studio-badge--peer" aria-hidden="true">合</span><strong>三方协作</strong><span aria-hidden="true">›</span>
        </button>
      </div>
      {recent && <section className="studio-recent" aria-labelledby="studio-recent-title">
        <h2 id="studio-recent-title">最近会话</h2>
        <button type="button" onClick={() => openConversation()}>
          <span>{recent.text}</span><span aria-hidden="true">›</span>
        </button>
      </section>}
      {!hasVps && <p><Link to="/settings/preferences?section=vps">设置 VPS 地址</Link></p>}
      {error && <p role="status">{error}</p>}
      {hasVps && <div className="studio-overview">
        {patrol && <details className="studio-stat">
          <summary><strong>VPS 巡检</strong>
            <small>{patrol.services?.length ? patrol.services.every((service) => service.online) ? '服务在线' : '有服务离线' : '状态未知'}</small>
          </summary>
          <small>{new Date(patrol.checkedAt).toLocaleString()}</small>
          <ul>
            <li>内存 {patrol.memoryUsed}% · 根磁盘 {patrol.diskUsed === null ? '未知' : patrol.diskUsed + '%'}</li>
            <li>1 分钟平均负载 {patrol.load1}</li>
            {patrol.services?.map(({ name, online }) => <li key={name}>{name} · {online ? '在线' : '离线'}</li>)}
            {!patrol.services && <li>服务状态暂不可用</li>}
          </ul>
        </details>}
        <details className="studio-stat">
          <summary><strong>Codex 额度</strong>
            <small>{quota?.windows.length ? `已用 ${quota.windows[0].usedPercent}%` : quotaFailed ? '暂不可用' : '连接中'}</small>
          </summary>
          {quota?.windows.length ? <ul>
            {quota.windows.map((window) => <li key={window.key}>
              {quotaLabel(window.durationMins, window.key)} · 已用 {window.usedPercent}%
              {window.resetsAt && <small>重置于 {new Date(window.resetsAt * 1000).toLocaleString()}</small>}
            </li>)}
          </ul> : <p role="status">{quotaFailed ? '暂时无法读取额度。' : quota ? '当前账号未返回额度数据。' : '正在读取额度…'}</p>}
          {quota && <small>{quotaFailed ? '上次读取于' : '更新于'} {new Date(quota.checkedAt).toLocaleTimeString()}</small>}
          <button className="ghost" type="button" onClick={() => setQuotaRefresh((value) => value + 1)}>刷新额度</button>
        </details>
      </div>}
    </main>
  )

  return (
    <main className="blue-page blue-simple studio-chat studio-thread" data-nimbus-scroll="studio">
      <header className="studio-thread-header">
        <Link to="/studio" aria-label="返回 Studio">←</Link>
        <div><h1>{participants === 'both' ? '三方协作' : '小 G'}</h1><small>Nimbus-Chat</small></div>
        <span className="studio-badge" aria-hidden="true">G</span>
        {participants === 'both' && <span className="studio-badge studio-badge--peer" aria-hidden="true">机</span>}
      </header>
      <StudioActions
        request={(signal, resource, payload) => studioRequest(signal, undefined, resource, 'codex', payload)}
        instance={state?.instance}
        repairAvailable={state?.repairAvailable}
        githubAvailable={state?.githubAvailable}
        busy={sending || Boolean(state?.running)}
        suggestedDiff={suggestedDiff}
      />
      <section className="blue-surface studio-conversation" aria-label="工作台会话">
        <p className="studio-thread-mode">{sending || state?.running ? '处理中…' : '只读工作区'}</p>
        {!hasVps ? <p>先在设置填写 VPS 地址，再连接阿 G。<Link to="/settings/preferences?section=vps">打开 VPS 设置</Link></p>
          : !state && !error ? <p role="status">正在连接…</p> : null}
        {state?.messages.map(({ id, role, speaker, text, tools }) => <article className={`studio-turn studio-turn--${role}`} key={id}>
          {role === 'assistant' && <div className="studio-speaker">
            <span className={`studio-badge${speaker === 'xiaoji' ? ' studio-badge--peer' : ''}`} aria-hidden="true">
              {speaker === 'xiaoji' ? '机' : 'G'}
            </span>
            <strong>{speaker === 'xiaoji' ? '小机' : '小 G'}</strong>
          </div>}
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
        {state && !state.blocked && <form className="studio-composer" onSubmit={(event) => void send(event)}>
          {state.xiaojiAvailable && <select aria-label="回复对象" disabled={sending}
            value={participants} onChange={(event) => openConversation(event.target.value as Participants, true)}>
            <option value="codex">小 G</option>
            <option value="both">三方协作</option>
          </select>}
          <textarea aria-label="工作台消息" placeholder="发消息…" rows={2} maxLength={8000}
            value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button className="btn-primary" type="submit" disabled={sending || state.running || !draft.trim()}>发送</button>
        </form>}
      </section>
    </main>
  )
}
