import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { isNativeStreamAvailable, nativeStreamFetchOrThrow } from '../native/streamHttp'
import { getVpsUrl } from '../storage/vpsConfig'
import studioWindow from '../assets/studio-window.webp'
import studioG from '../assets/studio-g.webp'
import studioXiaoji from '../assets/studio-xiaoji.webp'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import StudioMaintenance from './StudioMaintenance'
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
type StudioModel = { id: string; label: string; isDefault: boolean }

async function studioRequest(signal: AbortSignal, text?: string, resource = 'codex', participants: Participants = 'codex', payload?: object) {
  const base = getVpsUrl()
  if (!base) throw new Error('请先填写 VPS 地址。')
  const url = new URL(base)
  if (url.protocol !== 'https:') throw new Error('Studio 需要 HTTPS 的 VPS 地址。')
  const { data } = await supabase?.auth.getSession() ?? {}
  if (!data?.session?.access_token) throw new Error('请重新登录后使用 Studio。')
  const maintenance = resource.startsWith('maintenance/')
  const endpoint = base + (maintenance ? '/api/' : '/api/studio/') + resource
  const body = payload ?? (text === undefined ? undefined : { text, participants })
  const init = {
    method: body === undefined ? 'GET' : 'POST',
    signal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
  const res = isNativeStreamAvailable()
    ? await nativeStreamFetchOrThrow(endpoint, { ...init, rejectRedirects: true }, resource.startsWith('github/') ? 150_000 : maintenance ? 45_000 : undefined)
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

function StudioAvatar({ peer = false }: { peer?: boolean }) {
  return <img className="studio-avatar" src={peer ? studioXiaoji : studioG} alt="" />
}

function StudioReply({ text }: { text: string }) {
  return <div className="studio-message studio-message--assistant studio-markdown">
    <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}
      components={{ a: (props) => <a href={props.href} target="_blank" rel="noopener noreferrer">{props.children}</a> }}>
      {text}
    </ReactMarkdown>
  </div>
}

function ToolRecords({ tools }: { tools: StudioTool[] }) {
  if (!tools.length) return null
  return <details className="studio-timeline">
    <summary>工具记录 <small>{tools.length} 步</small></summary>
    <ol>{tools.map((tool) => <li key={tool.id} data-status={tool.status}>
      <span>{tool.label}</span><small>{toolStatus[tool.status]}</small>
    </li>)}</ol>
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
  const [showActions, setShowActions] = useState(false)
  const transcript = useRef<HTMLDivElement>(null)
  const followConversation = useRef(true)
  const participants: Participants = query.get('mode') === 'both' ? 'both' : 'codex'
  function openConversation(mode: Participants = participants, replace = false) {
    if (!inConversation) {
      followConversation.current = true
      setShowActions(false)
    }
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

  const [models, setModels] = useState<StudioModel[] | null>(null)
  const [chosenModel, setChosenModel] = useState('')
  const [modelError, setModelError] = useState(false)
  const [modelRefresh, setModelRefresh] = useState(0)
  const selectedModel = models?.find(({ id }) => id === chosenModel)

  useEffect(() => {
    if (!hasVps || !inConversation) return
    const controller = new AbortController()
    setModelError(false)
    void studioRequest(controller.signal, undefined, 'models')
      .then((response) => response.json())
      .then((result: { models: StudioModel[] }) => {
        if (!Array.isArray(result.models)) throw new Error('模型列表无效')
        if (!controller.signal.aborted) setModels(result.models)
      })
      .catch(() => { if (!controller.signal.aborted) setModelError(true) })
    return () => controller.abort()
  }, [hasVps, inConversation, modelRefresh])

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

  useLayoutEffect(() => {
    const log = transcript.current
    if (inConversation && log && followConversation.current) log.scrollTop = log.scrollHeight
  }, [inConversation, state?.messages, outgoing, partial, tools, sending])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || !state || sending || state.running || state.blocked ||
        (participants === 'both' && !state.xiaojiAvailable)) return
    followConversation.current = true
    const text = draft.trim()
    const controller = new AbortController()
    request.current = controller
    let accepted = false
    setSending(true)
    setError('')
    setPartial('')
    setTools([])
    try {
      await readStudioEvents(await studioRequest(controller.signal, text, 'codex', participants, { text, participants, ...(!modelError && selectedModel ? { model: selectedModel.id } : {}) }), (update) => {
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
        <div className="studio-banner-content">
          <div className="studio-heading"><h1>Studio</h1><Link to="/console">Console <span aria-hidden="true">›</span></Link></div>
          <p className="studio-repo">Nimbus-Chat</p>
        </div>
        <img className="studio-banner-image" src={studioWindow} alt="" />
      </header>
      <div className="studio-modes" aria-label="选择会话模式">
        <button type="button" onClick={() => openConversation('codex')}>
          <span className="studio-mode-avatars"><StudioAvatar /></span><span className="studio-mode-copy"><strong>小 G</strong><small>单独对话</small></span><span aria-hidden="true">›</span>
        </button>
        <button type="button" disabled={!state?.xiaojiAvailable} onClick={() => openConversation('both')}>
          <span className="studio-mode-avatars"><StudioAvatar /><StudioAvatar peer /></span><span className="studio-mode-copy"><strong>三方协作</strong><small>你、小 G 和小机</small></span><span aria-hidden="true">›</span>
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
      {hasVps && <section className="studio-overview" aria-label="运行状态">
        <h2>运行状态</h2>
        <StudioMaintenance request={(signal, resource, payload) =>
          studioRequest(signal, undefined, resource, 'codex', payload)} />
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
          <button className="studio-status-action" type="button" onClick={() => setQuotaRefresh((value) => value + 1)}>刷新额度</button>
        </details>
      </section>}
    </main>
  )

  const collaboration = participants === 'both'
  const busy = sending || Boolean(state?.running)
  const canAct = Boolean(state?.repairAvailable || state?.githubAvailable)

  return (
    <main className="studio-chat studio-thread">
      <header className="studio-thread-header">
        <Link to="/studio" aria-label="返回 Studio">←</Link>
        <div className="studio-thread-title">
          <h1>{collaboration ? '三方协作' : '小 G'}</h1>
          <small>Nimbus-Chat · {busy ? '处理中' : '只读工作区'}</small>
        </div>
        <div className="studio-thread-avatars" aria-label={collaboration ? '小 G 和小机' : '小 G'}>
          <StudioAvatar />
          {collaboration && <StudioAvatar peer />}
        </div>
        {canAct && <button type="button" className="studio-thread-more" aria-label="修复与改动"
          aria-expanded={showActions} onClick={() => setShowActions((value) => !value)}>···</button>}
      </header>

      <div className="studio-transcript" ref={transcript} onScroll={(event) => {
        const log = event.currentTarget
        followConversation.current = log.scrollHeight - log.scrollTop - log.clientHeight < 56
      }}>
        <div hidden={!showActions}><StudioActions
          initiallyOpen
          request={(signal, resource, payload) => studioRequest(signal, undefined, resource, 'codex', payload)}
          instance={state?.instance}
          repairAvailable={state?.repairAvailable}
          githubAvailable={state?.githubAvailable}
          busy={busy}
          suggestedDiff={suggestedDiff}
        /></div>
        {!hasVps ? <p className="studio-empty"><Link to="/settings/preferences?section=vps">设置 VPS 地址</Link></p>
          : !state && !error ? <p className="studio-empty" role="status">正在连接…</p> : null}
        {state && state.messages.length === 0 && !outgoing && !busy &&
          <div className="studio-empty">
            <StudioAvatar peer={collaboration} />
            <p>{collaboration ? '你想和小 G、小机一起排查什么？' : '想让小 G 帮你检查什么？'}</p>
          </div>}

        {state?.messages.map(({ id, role, speaker, text, tools }) => <article className={`studio-turn studio-turn--${role}`} key={id}>
          {role === 'assistant' && <div className="studio-speaker">
            <StudioAvatar peer={speaker === 'xiaoji'} />
            <strong>{speaker === 'xiaoji' ? '小机' : '小 G'}</strong>
          </div>}
          {text && (role === 'assistant' ? <StudioReply text={text} /> : <p className="studio-message studio-message--user">{text}</p>)}
          {tools && <ToolRecords tools={tools} />}
        </article>)}
        {outgoing && <p className="studio-message studio-message--user">{outgoing}</p>}
        {(partial || tools.length > 0) && <article className="studio-turn studio-turn--assistant">
          <div className="studio-speaker"><StudioAvatar /><strong>小 G</strong></div>
          {partial && <StudioReply text={partial} />}
          <ToolRecords tools={tools} />
        </article>}
        {suggestedDiff && state?.githubAvailable && !showActions && <button type="button" className="studio-review"
          onClick={() => { setShowActions(true); if (transcript.current) transcript.current.scrollTop = 0 }}>查看改动</button>}
        {collaboration && state && !state.xiaojiAvailable && <p role="status">小机暂时不可用。</p>}
        {(error || state?.error) && <p role="status">{error || state?.error}</p>}
        {hasVps && error && !sending && <button className="ghost" type="button" onClick={() => {
          const controller = new AbortController()
          request.current?.abort()
          request.current = controller
          void refresh(controller.signal)
        }}>刷新会话</button>}
      </div>

      {hasVps && <div className="studio-model-control">
        <label htmlFor="studio-model">小 G 模型</label>
        {modelError ? <button type="button" onClick={() => setModelRefresh((value) => value + 1)}>模型暂不可选 · 重试</button>
          : <select id="studio-model" aria-label="小 G 模型" value={selectedModel?.id ?? ''} disabled={busy || !models?.length}
              onChange={(event) => setChosenModel(event.target.value)}>
            <option value="">{models ? '跟随会话' : '读取模型…'}</option>
            {models?.map(({ id, label, isDefault }) => <option key={id} value={id}>{label}{isDefault ? '（默认）' : ''}</option>)}
          </select>}
      </div>}
      {state && !state.blocked && <form className="studio-composer" onSubmit={(event) => void send(event)}>
        <textarea aria-label="工作台消息" placeholder={collaboration ? '发给小 G 和小机…' : '发给小 G…'}
          rows={1} maxLength={8000} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className="studio-send" type="submit" aria-label="发送" disabled={busy || !draft.trim() || (collaboration && !state.xiaojiAvailable)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3 9 14M22 3l-6 18-7-7-7-3 20-8Z" /></svg>
        </button>
      </form>}
    </main>
  )
}
