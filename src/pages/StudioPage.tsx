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

export default function StudioPage({ enabledModels }: { enabledModels: string[] }) {
  const [query, setQuery] = useSearchParams()
  const inConversation = query.get('view') === 'chat'
  const [state, setState] = useState<StudioState | null>(null)
  const [draft, setDraft] = useState('')
  const [chosenXiaojiModel, setChosenXiaojiModel] = useState('')
  const xiaojiModel = enabledModels.includes(chosenXiaojiModel) ? chosenXiaojiModel : ''
  const transcript = useRef<HTMLDivElement>(null)
  const followConversation = useRef(true)
  const participants: Participants = query.get('mode') === 'both' ? 'both' : 'codex'
  function openConversation(mode: Participants = participants, replace = false) {
    if (!inConversation) {
      followConversation.current = true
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

  async function send(event: FormEvent<HTMLFormElement>, mode = participants) {
    event.preventDefault()
    if (!draft.trim() || !state || sending || state.running || state.blocked ||
        (mode === 'both' && !state.xiaojiAvailable)) return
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
      await readStudioEvents(await studioRequest(controller.signal, text, 'codex', mode, {
        text,
        participants: mode,
        ...(!modelError && selectedModel ? { model: selectedModel.id } : {}),
        ...(mode === 'both' && xiaojiModel ? { xiaojiModel } : {}),
      }), (update) => {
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

  const busy = sending || Boolean(state?.running)
  const requestChange = (signal: AbortSignal, resource: string, payload: object) =>
    studioRequest(signal, undefined, resource, 'codex', payload)
  const requestMaintenance = (signal: AbortSignal, resource: string, payload?: object) =>
    studioRequest(signal, undefined, resource, 'codex', payload)
  const recent = state?.messages.filter(({ role }) => role === 'user').at(-1)

  if (!inConversation) return (
    <main className="blue-page blue-simple studio-chat studio-home" data-nimbus-scroll="studio">
      <header className="studio-banner">
        <img className="studio-banner-image" src={studioWindow} alt="" fetchPriority="high" />
        <div className="studio-banner-content">
          <h1>Studio</h1>
          <p className="studio-repo">Nimbus-Chat · main</p>
        </div>
      </header>
      <form className="studio-start" onSubmit={(event) => {
        openConversation('codex')
        void send(event, 'codex')
      }}>
        <input aria-label="排查任务" placeholder="Nimbus 变慢了，帮我看看…" maxLength={8000}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className="studio-send" type="submit" aria-label="开始排查" disabled={busy || !state || state.blocked || !draft.trim()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3 9 14M22 3l-6 18-7-7-7-3 20-8Z" /></svg>
        </button>
      </form>
      {hasVps && <section className="studio-vps-card" aria-label="VPS 状态">
        <h2>VPS 状态</h2>
        <p data-online={patrol?.services?.length ? patrol.services.every((service) => service.online) : undefined}>
          {patrol?.services?.length ? patrol.services.every((service) => service.online) ? '服务在线' : '有服务离线' : '巡检状态未知'}
        </p>
        <div className="studio-vps-actions">
          <details className="studio-stat">
            <summary>查看巡检</summary>
            {patrol ? <ul>
              <li>检查于 {new Date(patrol.checkedAt).toLocaleString()}</li>
              <li>内存 {patrol.memoryUsed}% · 根磁盘 {patrol.diskUsed === null ? '未知' : patrol.diskUsed + '%'}</li>
              <li>1 分钟平均负载 {patrol.load1}</li>
              {patrol.services?.map(({ name, online }) => <li key={name}>{name} · {online ? '在线' : '离线'}</li>)}
            </ul> : <p>暂时无法读取巡检数据。</p>}
          </details>
          <StudioMaintenance request={requestMaintenance} />
        </div>
      </section>}
      {recent && <section className="studio-recent" aria-labelledby="studio-recent-title">
        <h2 id="studio-recent-title">最近任务</h2>
        <button type="button" onClick={() => openConversation()}>
          <span>{recent.text}</span><span aria-hidden="true">›</span>
        </button>
      </section>}
      {!hasVps && <p><Link to="/settings/preferences?section=vps">设置 VPS 地址</Link></p>}
      {error && <p role="status">{error}</p>}
      {hasVps && <section className="studio-overview" aria-label="运行状态">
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
        <Link className="studio-console studio-stat" to="/console">Console <span aria-hidden="true">›</span></Link>
        {state?.githubAvailable && <StudioActions request={requestChange} busy={busy} />}
      </section>}
    </main>
  )

  const collaboration = participants === 'both'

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
      </header>

      {hasVps && <div className="studio-model-control">
        <label htmlFor="studio-model">小 G 模型</label>
        {modelError ? <button type="button" onClick={() => setModelRefresh((value) => value + 1)}>模型暂不可选 · 重试</button>
          : <select id="studio-model" aria-label="小 G 模型" value={selectedModel?.id ?? ''} disabled={busy || !models?.length}
              onChange={(event) => setChosenModel(event.target.value)}>
            <option value="">{models ? '跟随会话' : '读取模型…'}</option>
            {models?.map(({ id, label, isDefault }) => <option key={id} value={id}>{label}{isDefault ? '（默认）' : ''}</option>)}
          </select>}
        {collaboration && <select id="studio-xiaoji-model" aria-label="小机模型"
          value={xiaojiModel} disabled={busy || !state?.xiaojiAvailable}
          onChange={(event) => setChosenXiaojiModel(event.target.value)}>
          <option value="">小机 · 默认模型</option>
          {[...new Set(enabledModels)].filter(Boolean).map((id) => <option key={id} value={id}>{id}</option>)}
        </select>}
      </div>}
      <div className="studio-transcript" ref={transcript} onScroll={(event) => {
        const log = event.currentTarget
        followConversation.current = log.scrollHeight - log.scrollTop - log.clientHeight < 56
      }}>
        {!hasVps ? <p className="studio-empty"><Link to="/settings/preferences?section=vps">设置 VPS 地址</Link></p>
          : !state && !error ? <p className="studio-empty" role="status">正在连接…</p> : null}
        {state && state.messages.length === 0 && !outgoing && !busy &&
          <div className="studio-empty">
            <StudioAvatar peer={collaboration} />
            <p>{collaboration ? '你想和小 G、小机一起排查什么？' : '想让小 G 帮你检查什么？'}</p>
          </div>}

        {state?.messages.map(({ id, role, speaker, text, tools }) => {
          const patchBlock = state.githubAvailable && role === 'assistant' && !speaker
            ? text.match(/^```diff\r?\n(diff --git [\s\S]*?)\r?\n```[ \t]*$/m)
            : null
          const visibleText = patchBlock ? text.replace(patchBlock[0], '').trim() : text
          return <article className={`studio-turn studio-turn--${role}`} key={id}>
            {role === 'assistant' && <div className="studio-speaker">
              <StudioAvatar peer={speaker === 'xiaoji'} />
              <strong>{speaker === 'xiaoji' ? '小机' : '小 G'}</strong>
            </div>}
            {visibleText && (role === 'assistant' ? <StudioReply text={visibleText} /> : <p className="studio-message studio-message--user">{visibleText}</p>)}
            {tools && <ToolRecords tools={tools} />}
            {patchBlock && <StudioActions request={requestChange} busy={busy} suggestedDiff={patchBlock[1]} />}
          </article>
        })}
        {outgoing && <p className="studio-message studio-message--user">{outgoing}</p>}
        {(partial || tools.length > 0) && <article className="studio-turn studio-turn--assistant">
          <div className="studio-speaker"><StudioAvatar /><strong>小 G</strong></div>
          {partial && <StudioReply text={partial} />}
          <ToolRecords tools={tools} />
        </article>}
        {collaboration && state && !state.xiaojiAvailable && <p role="status">小机暂时不可用。</p>}
        {(error || state?.error) && <p role="status">{error || state?.error}</p>}
        {hasVps && error && !sending && <button className="ghost" type="button" onClick={() => {
          const controller = new AbortController()
          request.current?.abort()
          request.current = controller
          void refresh(controller.signal)
        }}>刷新会话</button>}
        {hasVps && <StudioMaintenance request={requestMaintenance} />}
      </div>

      {state && !state.blocked && <form className="studio-composer" onSubmit={(event) => void send(event)}>
        <select className="studio-send-mode" aria-label="发送给" value={participants} disabled={busy}
          onChange={(event) => openConversation(event.target.value === 'both' ? 'both' : 'codex', true)}>
          <option value="codex">小 G</option>
          <option value="both" disabled={!state.xiaojiAvailable}>三方协作</option>
        </select>
        <textarea aria-label="工作台消息" placeholder={collaboration ? '发给小 G 和小机…' : '发给小 G…'}
          rows={1} maxLength={8000} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className="studio-send" type="submit" aria-label="发送" disabled={busy || !draft.trim() || (collaboration && !state.xiaojiAvailable)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3 9 14M22 3l-6 18-7-7-7-3 20-8Z" /></svg>
        </button>
      </form>}
    </main>
  )
}
