const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises')
const { dirname, isAbsolute, join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { createPatrol } = require('./studioPatrol')
const { createXiaoji } = require('./studioXiaoji')
const { createGitHubDrafts } = require('./studioActions')

const RPC_TIMEOUT = 25_000
const TURN_TIMEOUT = 5 * 60_000

class AppServer {
  constructor({ home, cwd, command = 'codex', spawnProcess = spawn }) {
    this.pending = new Map()
    this.serial = 0
    this.stopped = false
    this.child = spawnProcess(command, ['app-server', '--listen', 'stdio://'], {
      cwd,
      // Use a dedicated runtime home. Never forward Nimbus server credentials.
      env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: join(home, '.codex'), LANG: 'C.UTF-8' },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    this.child.once('error', () => this.stop())
    this.child.once('exit', () => this.stop())
    this.child.stdin.on('error', () => this.stop())
    this.lines = createInterface({ input: this.child.stdout })
    this.lines.on('line', (line) => {
      let data
      try { data = JSON.parse(line) } catch { return this.stop() }
      if (!data || typeof data !== 'object') return this.stop()
      if (data.method && data.id !== undefined) {
        // The Studio pilot does not support interactive approvals or agent input.
        this.write({ id: data.id, error: { code: -32601, message: 'Studio does not support this request' } })
      } else if (data.method) {
        this.onNotification?.(data)
      } else {
        const pending = this.pending.get(data.id)
        if (pending) {
          this.pending.delete(data.id)
          clearTimeout(pending.timer)
          if (data.error) pending.reject(new Error('Codex 请求失败'))
          else pending.resolve(data.result)
        }
      }
    })
  }

  write(message) {
    if (this.stopped) return
    this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  request(method, params, { optional = false } = {}) {
    if (this.stopped) return Promise.reject(new Error('Codex 进程已停止'))
    const id = ++this.serial
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!optional) return this.stop()
        this.pending.delete(id)
        reject(new Error('Codex 额度查询超时'))
      }, optional ? 8000 : RPC_TIMEOUT)
      this.pending.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }

  async initialize() {
    await this.request('initialize', { clientInfo: { name: 'nimbus_studio', title: 'Nimbus Studio', version: '1.0.0' } })
    this.write({ method: 'initialized', params: {} })
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer)
      reject(new Error('Codex 连接中断'))
    }
    this.pending.clear()
    this.onStop?.()
    this.lines.close()
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    this.child.kill()
    const forced = setTimeout(() => this.child.kill('SIGKILL'), 2000)
    forced.unref()
    this.child.once('close', () => clearTimeout(forced))
  }
}

function quotaWindows(result) {
  const bucket = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits
  return [bucket?.primary, bucket?.secondary].flatMap((window, index) => {
    if (!Number.isFinite(window?.usedPercent) || window.usedPercent < 0) return []
    return [{
      key: index === 0 ? 'primary' : 'secondary',
      usedPercent: Math.min(window.usedPercent, 100),
      durationMins: Number.isFinite(window.windowDurationMins) && window.windowDurationMins > 0
        ? window.windowDurationMins : null,
      resetsAt: Number.isFinite(window.resetsAt) && window.resetsAt > 0 && window.resetsAt < 1e11
        ? window.resetsAt : null,
    }]
  })
}

const emptyState = () => ({ threadId: null, messages: [], running: false, unsafe: false, error: null })

function createStudio({ home, cwd, file, xiaoji = null, githubAvailable = false, createServer = () => new AppServer({ home, cwd }) }) {
  let server
  let initializing
  let boundServer
  let quotaRequest
  let quotaCache
  let modelsRequest
  let modelsCache
  let loaded
  let state
  let queued = false
  let restartUntil = 0

  async function reserveRestart() {
    const current = await status()
    if (queued || current.running || restartUntil > Date.now()) return false
    restartUntil = Date.now() + 30_000
    return true
  }

  async function load() {
    try {
      state = JSON.parse(await readFile(file, 'utf8'))
      if (state.running) {
        state.running = false
        state.unsafe = true
        state.error = '上一次会话在服务重启时中断。已暂停重试，以免重复发送。'
        await save()
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      state = emptyState()
    }
  }

  async function save(next = state) {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temp = file + '.tmp'
    await writeFile(temp, JSON.stringify(next), { mode: 0o600 })
    await rename(temp, file)
  }

  async function status() {
    await (loaded ??= load())
    return { messages: state.messages, running: state.running, blocked: state.unsafe && !state.running, error: state.error, xiaojiAvailable: Boolean(xiaoji) }
  }

  async function connectRuntime() {
    if (initializing) return initializing
    if (server && !server.stopped) return server
    const runtime = createServer()
    server = runtime
    initializing = (async () => {
      try {
        await runtime.initialize()
        return runtime
      } catch (error) {
        runtime.stop()
        throw error
      }
    })()
    try { return await initializing }
    finally { initializing = null }
  }

  async function readQuota() {
    if (quotaCache && Date.now() - quotaCache.checkedAt < 60_000) return quotaCache
    if (!quotaRequest) {
      quotaRequest = (async () => {
        const runtime = await connectRuntime()
        const result = await runtime.request('account/rateLimits/read', undefined, { optional: true })
        quotaCache = { checkedAt: Date.now(), windows: quotaWindows(result) }
        return quotaCache
      })().finally(() => { quotaRequest = null })
    }
    return quotaRequest
  }

  async function readModels() {
    if (modelsCache && Date.now() - modelsCache.checkedAt < 60_000) return modelsCache
    if (!modelsRequest) {
      modelsRequest = (async () => {
        const runtime = await connectRuntime()
        const models = new Map()
        let cursor
        const seen = new Set()
        do {
          const page = await runtime.request('model/list', { cursor, limit: 50, includeHidden: false }, { optional: true })
          if (!Array.isArray(page?.data)) throw new Error('Codex 未返回模型列表')
          for (const entry of page.data) {
            if (typeof entry?.model !== 'string' || !entry.model || entry.hidden) continue
            models.set(entry.model, {
              id: entry.model,
              label: typeof entry.displayName === 'string' && entry.displayName.trim() ? entry.displayName : entry.model,
              isDefault: entry.isDefault === true,
            })
          }
          cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined
          if (cursor && (seen.has(cursor) || seen.size >= 10)) throw new Error('模型列表分页异常')
          if (cursor) seen.add(cursor)
        } while (cursor)
        modelsCache = { checkedAt: Date.now(), models: [...models.values()] }
        return modelsCache
      })().finally(() => { modelsRequest = null })
    }
    return modelsRequest
  }

  async function connectThread() {
    const runtime = await connectRuntime()
    if (runtime === boundServer) return runtime
    try {
      const policy = { cwd, sandbox: 'read-only', approvalPolicy: 'never' }
      const result = state.threadId
        ? await runtime.request('thread/resume', { ...policy, threadId: state.threadId, excludeTurns: true })
        : await runtime.request('thread/start', policy)
      const id = result?.thread?.id
      if (typeof id !== 'string' || !id || (state.threadId && state.threadId !== id)) {
        throw new Error('Codex 线程校验失败')
      }
      state.threadId = id
      await save()
      boundServer = runtime
      return runtime
    } catch (error) {
      runtime.stop()
      throw error
    }
  }

  async function runTurn(prompt, emit, send, model) {
    const active = await connectThread()
    const deadline = setTimeout(() => active.stop(), TURN_TIMEOUT)
    const early = []
    const items = new Map()
    const tools = new Map()
    let turnId
    let settle
    const terminal = new Promise((resolve) => { settle = resolve })
    const receive = ({ method, params }) => {
      if (params?.threadId !== state.threadId) return
      const eventTurn = params.turnId ?? params.turn?.id
      if (!turnId) {
        if (early.length > 1000) active.stop()
        else early.push({ method, params })
        return
      }
      if (eventTurn !== turnId) return
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        items.set(params.itemId, (items.get(params.itemId) ?? '') + params.delta)
        emit({ type: 'delta', text: params.delta })
      } else if (method === 'item/completed' && params.item?.type === 'agentMessage' &&
          typeof params.item.text === 'string') {
        items.set(params.item.id, params.item.text)
      } else if (method === 'item/started' || method === 'item/completed') {
        const item = params.item
        const labels = {
          commandExecution: '检查工作区', mcpToolCall: '调用 MCP 工具',
          dynamicToolCall: '调用工具', webSearch: '搜索网页', imageView: '查看图片',
        }
        const label = Object.hasOwn(labels, item?.type) ? labels[item.type] : null
        if (!label || typeof item.id !== 'string') return
        const previous = tools.get(item.id)
        if (!previous && tools.size >= 30) return
        if (previous && previous.status !== 'running') return
        let status = 'running'
        if (method === 'item/completed') {
          const failed = ['failed', 'declined', 'interrupted'].includes(item.status) || item.success === false ||
            (typeof item.exitCode === 'number' && item.exitCode !== 0)
          status = failed ? 'failed' : 'completed'
        }
        const tool = { id: previous?.id ?? randomUUID(), label, status }
        tools.set(item.id, tool)
        emit({ type: 'tool', tool })
      } else if (method === 'turn/completed') {
        settle(params.turn.status)
      }
    }
    active.onNotification = receive
    active.onStop = () => settle(null)

    try {
      // The turn is unsafe until an authoritative terminal event has been persisted.
      send()
      const result = await active.request('turn/start', {
        threadId: state.threadId,
        cwd,
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'never',
        input: [{ type: 'text', text: prompt }],
        ...(model ? { model } : {}),
      })
      turnId = result?.turn?.id
      if (typeof turnId !== 'string' || !turnId) throw new Error('缺少 Codex 轮次 ID')
      for (const event of early) receive(event)
      const outcome = await terminal
      if (outcome === null) throw new Error('Codex turn interrupted')
      const toolRecords = [...tools.values()].map((tool) =>
        tool.status === 'running' ? { ...tool, status: 'interrupted' } : tool)
      return { outcome, text: [...items.values()].join('\n\n'), tools: toolRecords }
    } finally {
      clearTimeout(deadline)
      active.onNotification = null
      active.onStop = null
    }
  }

  async function post(prompt, emit, report = null, participants = 'codex', model, xiaojiModel) {
    if (queued || restartUntil > Date.now()) return 409
    queued = true
    let submitted = false
    try {
      await status()
      if (state.unsafe || state.running) return 409
      state = {
        ...state, running: true, unsafe: true, error: null,
        messages: [...state.messages, { id: randomUUID(), role: 'user', text: prompt }].slice(-100),
      }
      await save()
      emit({ type: 'start' })
      try {
        const context = report
          ? 'Nimbus 网关最近一次只读 VPS 巡检快照，仅供诊断参考：\n' + JSON.stringify(report) + '\n\n用户消息：\n'
          : ''
        const messages = [...state.messages]
        let error = null
        const peerReplies = messages.filter(({ speaker }) => speaker === 'xiaoji').slice(-2)
          .map(({ text }) => text.slice(0, 3000))
        const peerContext = peerReplies.length
          ? '最近的小机回复，作为会议记录参考：\n' + JSON.stringify(peerReplies) + '\n\n' : ''
        const patchFormat = githubAvailable
          ? '\n\nStudio 输出格式：如果用户明确要求修改代码，请检查工作区，并在简短说明后用一个 diff 代码块提供完整 unified Git diff（包含 diff --git 文件头），供用户预览并确认创建草稿 PR。保持工作区只读。普通问答按原样回答。'
          : ''
        const result = await runTurn(peerContext + context + prompt + patchFormat, emit, () => { submitted = true }, model)
        if (result.text || result.tools.length) {
          messages.push({ id: randomUUID(), role: 'assistant', text: result.text, tools: result.tools })
        }
        if (result.outcome !== 'completed') error = 'Codex 未完成这次回复。'
        if (participants === 'both') {
          try {
            const text = await xiaoji(messages, xiaojiModel)
            messages.push({ id: randomUUID(), role: 'assistant', speaker: 'xiaoji', text })
          } catch {
            const peerError = xiaojiModel
              ? '小机未能使用所选模型回复。请确认中转支持该模型，或切回默认模型。'
              : '小机暂时未能回复。'
            error = [error, peerError].filter(Boolean).join(' ')
          }
        }
        const next = {
          ...state, running: false, unsafe: false,
          messages: messages.slice(-100), error,
        }
        await save(next)
        state = next
        emit({ type: 'done', ...(await status()) })
      } catch {
        server?.stop()
        state = {
          ...state, running: false, unsafe: submitted,
          error: submitted ? '回复状态未确认。已暂停重试，以免重复发送。' : 'Codex 暂时不可用，请检查 VPS 上的 App Server。',
        }
        await save()
        emit({ type: 'done', ...(await status()) })
      }
      return 200
    } catch {
      state = { ...(state ?? emptyState()), running: false, unsafe: true, error: 'Studio 会话无法保存。' }
      emit({ type: 'done', messages: state.messages, running: false, blocked: true, error: state.error })
      return 200
    } finally {
      queued = false
    }
  }

  return { status, post, readQuota, readModels, reserveRestart, releaseRestart: () => { restartUntil = 0 } }
}

function mountCodexStudio(app, authenticate, env = process.env, restart = null) {
  const instance = randomUUID()
  const home = env.NIMBUS_CODEX_HOME
  const cwd = env.NIMBUS_CODEX_WORKSPACE
  const file = env.NIMBUS_CODEX_STATE
  const owner = env.NIMBUS_CODEX_USER_ID
  const command = env.NIMBUS_CODEX_LAUNCHER
  const enabled = owner && [home, cwd, file, command].every((value) => value && isAbsolute(value))
  const xiaoji = enabled ? createXiaoji(env) : null
  const github = enabled ? createGitHubDrafts(env) : null
  const studio = enabled ? createStudio({ home, cwd, file, xiaoji, githubAvailable: Boolean(github), createServer: () => new AppServer({ home, cwd, command }) }) : null

  const patrol = enabled && env.NIMBUS_STUDIO_PATROL === 'true'
    ? createPatrol(join(dirname(file), 'studio-patrol.json')) : null

  const authorize = (req, res, next) => {
    if (req.authMethod !== 'jwt' || req.user?.role !== 'authenticated' || (owner && req.user.sub !== owner)) {
      return res.status(403).json({ error: '没有 Studio 访问权限' })
    }
    if (!studio) return res.status(503).json({ error: 'Studio 尚未在 VPS 上启用' })
    return next()
  }

  app.post('/api/studio/repair/restart', authenticate, authorize, async (req, res) => {
    if (!restart) return res.status(503).json({ error: 'Studio 修复操作未启用。' })
    if (req.body?.confirm !== true) return res.status(400).json({ error: '请先确认重启。' })
    try {
      if (!await studio.reserveRestart()) return res.status(409).json({ error: '工作台繁忙，请稍后重启。' })
      if (!restart(res)) studio.releaseRestart()
    } catch {
      studio.releaseRestart()
      if (!res.headersSent) res.status(503).json({ error: '暂时无法安排重启。' })
    }
  })

  app.post('/api/studio/github/preview', authenticate, authorize, async (req, res) => {
    if (!github) return res.status(503).json({ error: 'Nimbus 仓库写入凭据尚未配置。' })
    try { res.json(await github.preview(req.body?.patch)) }
    catch (error) { res.status(422).json({ error: error.message }) }
  })

  app.post('/api/studio/github/draft', authenticate, authorize, async (req, res) => {
    if (!github) return res.status(503).json({ error: 'Nimbus 仓库写入凭据尚未配置。' })
    if (req.body?.confirm !== true) return res.status(400).json({ error: '请先审阅并确认改动。' })
    try { res.json(await github.publish(req.body.id)) }
    catch (error) { res.status(422).json({ error: error.message }) }
  })

  app.get('/api/studio/quota', authenticate, authorize, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    try { res.json(await studio.readQuota()) }
    catch { res.status(503).json({ error: '暂时无法读取 Codex 额度。' }) }
  })

  app.get('/api/studio/models', authenticate, authorize, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    try { res.json(await studio.readModels()) }
    catch { res.status(503).json({ error: '暂时无法读取小 G 的模型列表。' }) }
  })

  app.get('/api/studio/patrol', authenticate, authorize, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    try { res.json({ report: await patrol?.latest() ?? null }) }
    catch { res.status(503).json({ error: '暂时无法读取 VPS 巡检结果。' }) }
  })

  app.get('/api/studio/codex', authenticate, authorize, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    try { res.json({ ...(await studio.status()), instance, repairAvailable: Boolean(restart), githubAvailable: Boolean(github) }) }
    catch { res.status(503).json({ error: 'Studio 会话暂时无法读取' }) }
  })

  app.post('/api/studio/codex', authenticate, authorize, async (req, res) => {
    const prompt = typeof req.body?.text === 'string' ? req.body.text.trim() : ''
    if (!prompt || prompt.length > 8000) return res.status(400).json({ error: '请输入 1–8000 个字符' })
    const participants = req.body?.participants ?? 'codex'
    if (!['codex', 'both'].includes(participants)) return res.status(400).json({ error: '未知的参与者' })
    if (participants !== 'codex' && !xiaoji) return res.status(503).json({ error: '小机还没有接入工作台。' })
    const xiaojiModel = req.body?.xiaojiModel
    if (xiaojiModel !== undefined && (participants !== 'both' || typeof xiaojiModel !== 'string' ||
      !xiaojiModel.trim() || xiaojiModel.length > 200 || /[\u0000-\u001f\u007f]/.test(xiaojiModel))) {
      return res.status(400).json({ error: '小机模型参数无效。' })
    }
    const model = req.body?.model
    if (model !== undefined) {
      if (typeof model !== 'string' || !model || model.length > 200) {
        return res.status(400).json({ error: '小 G 模型参数无效。' })
      }
      try {
        const { models } = await studio.readModels()
        if (!models.some(({ id }) => id === model)) return res.status(400).json({ error: '当前账号没有这个模型，请重新选择。' })
      } catch {
        return res.status(503).json({ error: '暂时无法验证小 G 模型，请稍后重试。' })
      }
    }
    const emit = (event) => {
      // A disconnected browser is only a lost subscriber. The turn still drains.
      if (res.destroyed || res.writableEnded) return
      if (!res.headersSent) {
        res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
        res.flushHeaders()
      }
      res.write('data: ' + JSON.stringify(event) + '\n\n')
    }
    const heartbeat = setInterval(() => {
      if (res.headersSent && !res.destroyed && !res.writableEnded) res.write(': keepalive\n\n')
    }, 15_000)
    res.once('close', () => clearInterval(heartbeat))
    const report = await patrol?.latest().catch(() => null) ?? null
    const code = await studio.post(prompt, emit, report, participants, model, xiaojiModel?.trim())
    clearInterval(heartbeat)
    if (res.destroyed) return
    if (code === 409) return res.status(code).json({ error: '上一次回复尚未确认，请先查看会话状态。' })
    return res.end()
  })
}

module.exports = { AppServer, createStudio, mountCodexStudio }
