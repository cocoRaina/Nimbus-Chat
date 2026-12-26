const { createBackgroundChatQueue } = require('./backgroundChatQueue')

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
function getBatchReplyTime(job, batch) {
  return new Date(Math.max(Date.parse(job.createdAt), ...batch.map((row) => Date.parse(row.created_at) || 0)) + 1).toISOString()
}
const messageColumns = 'id,session_id,user_id,role,content,created_at,client_id,client_created_at,meta'

function routeBase(value) {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '')
  } catch { return null }
}

function selectBackgroundChatRoute(selection, env) {
  if (typeof selection?.model !== 'string' || !selection.model.trim() || selection.model.length > 250 ||
    !['openrouter', 'msuicode'].includes(selection.provider) ||
    !['openai', 'anthropic', 'gemini'].includes(selection.format)) return null
  const { format, model, cacheMode } = selection
  if (cacheMode !== undefined && (selection.provider !== 'msuicode' || format !== 'anthropic' ||
    !['cc', 'auto', 'cc-auto'].includes(cacheMode))) return null
  if (selection.provider === 'openrouter') {
    if (!env.OPENROUTER_API_KEY || format === 'gemini' || routeBase(selection.baseUrl) !== 'https://openrouter.ai/api') return null
    return {
      model, format, provider: 'openrouter', apiKey: env.OPENROUTER_API_KEY,
      baseUrl: format === 'anthropic' ? 'https://openrouter.ai/api' : 'https://openrouter.ai/api/v1',
    }
  }
  const base = routeBase(env.RELAY_BASE_URL)
  if (!base || !env.RELAY_API_KEY || base !== routeBase(selection.baseUrl)) return null
  return {
    model: format === 'gemini' ? model.replace(/^(?:google\/|models\/)+/, '') : model,
    ...(cacheMode ? { cacheMode } : {}),
    format, provider: 'relay', apiKey: env.RELAY_API_KEY,
    baseUrl: base + (format === 'gemini' ? '/v1beta' : format === 'openai' ? '/v1' : ''),
  }
}

function requestPayload(body) {
  if (typeof body?.id !== 'string' || !UUID.test(body.id) ||
    typeof body.sessionId !== 'string' || !UUID.test(body.sessionId)) return null

  const { validateBackgroundChatContext } = require('../src/chat/backgroundChatContext.ts')
  if (!Array.isArray(body.batchMessageIds) || body.batchMessageIds.length < 1 || body.batchMessageIds.length > 100 ||
    body.batchMessageIds.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
    new Set(body.batchMessageIds).size !== body.batchMessageIds.length ||
    !validateBackgroundChatContext(body.context)) return null
  const { systemPrompt, history, input, moodEnabled, temperature, maxTokens } = body.context
  const turn = {
    batchMessageIds: body.batchMessageIds,
    context: { systemPrompt, history: history.map(({ role, content }) => ({ role, content })), input, moodEnabled, temperature, maxTokens },
  }
  return {
    id: body.id, sessionId: body.sessionId, ...turn,
    selection: { model: body.model, format: body.format, provider: body.provider, baseUrl: body.baseUrl, cacheMode: body.cacheMode },
    reasoning: body.reasoning === true,
  }
}

const result = ({ data, error }) => {
  if (error) throw new Error('Cloud chat storage failed')
  return data
}
function mountBackgroundChat(app, { authenticate, stateFile, env = process.env, makeDb = require('@supabase/supabase-js').createClient }) {
  const enabled = env.BACKGROUND_CHAT_ENABLED === '1' && env.BACKGROUND_CHAT_OWNER_ID &&
    env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
  const db = enabled ? makeDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) : null
  // A login token is only used to call existing user-scoped Edge Functions.
  // The durable queue never stores it.
  const edgeTokens = new Map()
  const sessionQuery = (userId, sessionId) =>
    db.from('sessions').select('id,user_id').eq('user_id', userId).eq('id', sessionId)
      .abortSignal(AbortSignal.timeout(8000)).maybeSingle()

  async function putMessage(row) {
    result(await db.from('messages').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      .abortSignal(AbortSignal.timeout(10000)))
  }

  async function readBatch(userId, sessionId, ids, signal, columns = messageColumns) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const found = result(await db.from('messages').select(columns)
        .eq('user_id', userId).eq('session_id', sessionId).eq('role', 'user').in('client_id', ids)
        .abortSignal(signal))
      const byId = new Map(found.map((row) => [row.client_id, row]))
      if (ids.every((id) => byId.has(id))) return ids.map((id) => byId.get(id))
      await require('node:timers/promises').setTimeout(350, undefined, { signal })
    }
    throw new Error('The user batch has not synced to Supabase')
  }

  const queue = db && createBackgroundChatQueue({
    stateFile,
    async reconcile(job, signal) {
      edgeTokens.delete(job.id)
      const reply = result(await db.from('messages').select('id').eq('id', job.replyId)
        .eq('user_id', job.userId).eq('session_id', job.sessionId).abortSignal(signal).maybeSingle())
      return reply ? { messageId: reply.id } : null
    },
    async execute(job, signal, beginFinishing, updateProgress) {
      const { userId, sessionId, payload } = job
      try {
        const route = selectBackgroundChatRoute(payload.selection, env)
        if (!route || !result(await sessionQuery(userId, sessionId))) throw new Error('Invalid chat route or session')
        const batch = await readBatch(userId, sessionId, payload.batchMessageIds, signal)
        const lastUser = batch.at(-1)
        await db.from('proactive_queue').delete().eq('user_id', userId).eq('persist', false)
          .eq('sent', false).lte('created_at', job.createdAt).abortSignal(signal)
        const context = payload.context
        const [{ runBackgroundChat }, { createBackgroundChatTools }, { processAssistantReply }, { isUserReactionMessage }] = await Promise.all([
          import('./backgroundChatModel.mjs'), import('./backgroundChatTools.mjs'), import('../src/chat/replyText.ts'), import('../src/storage/reactions.ts'),
        ])
        const replyTime = getBatchReplyTime(job, batch)
        const batchTime = Date.parse(lastUser.client_created_at ?? lastUser.created_at)
        const displayTime = Number.isFinite(batchTime) ? new Date(batchTime + 1).toISOString() : replyTime
        const cleanDraft = (value) => processAssistantReply(value, false).content
        const cleanFlow = (flow) => flow.flatMap((event) => {
          if (event.type !== 'text') return [event]
          const content = cleanDraft(event.content)
          return content ? [{ ...event, content }] : []
        })
        let latestProgress = { draftText: '', flow: [] }
        const publish = () => updateProgress({
          draftText: cleanDraft(latestProgress.draftText).slice(0, 48000),
          flow: cleanFlow(latestProgress.flow), toolEvents: [...events], displayTime,
        })
        const files = []
        const events = []
        const token = edgeTokens.get(job.id)
        const publicKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY
        const userDb = token && publicKey ? makeDb(env.SUPABASE_URL, publicKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            headers: { Authorization: 'Bearer ' + token },
            fetch: (input, init) => fetch(input, { ...init, signal: init?.signal
              ? AbortSignal.any([signal, init.signal]) : signal }),
          },
        }) : null
        const tools = createBackgroundChatTools({
          db, userDb, userId, sessionId,
          batch, model: route.model, files, events, onToolProgress: publish,
        })
        const completion = await runBackgroundChat({
          route, userId, systemPrompt: context.systemPrompt,
          history: context.history,
          input: context.input, tools, signal,
          onProgress(progress) {
            latestProgress = progress
            publish()
          },
          settings: {
            reasoning: payload.reasoning, temperature: context.temperature,
            maxTokens: Math.max(1, Math.min(65536, context.maxTokens)),
          },
        })
        signal.throwIfAborted()
        const { buildToolDigest } = await import('../src/chat/toolDigest.ts')
        const reply = processAssistantReply(completion.content, context.moodEnabled)
        let reactionTarget = reply.reaction && [...batch].reverse().find((row) =>
          row.content.trim() && !isUserReactionMessage(row.content))
        if (reply.reaction && !reactionTarget) {
          const earlier = await db.from('messages').select('id,client_id,content')
            .eq('user_id', userId).eq('session_id', sessionId).eq('role', 'user')
            .lt('created_at', lastUser.created_at).order('created_at', { ascending: false }).limit(30)
            .abortSignal(signal)
          reactionTarget = earlier.data?.find((row) => row.content.trim() && !isUserReactionMessage(row.content))
        }
        signal.throwIfAborted()
        beginFinishing()
        await putMessage({
          id: job.replyId, user_id: userId, session_id: sessionId, role: 'assistant',
          content: reply.content, created_at: replyTime, client_created_at: displayTime, client_id: job.replyId,
          meta: {
            model: route.model, tool_calls: events, flow: cleanFlow(completion.flow),
            ...(events.length ? { toolDigest: buildToolDigest(events) } : {}),
            ...(reactionTarget ? { reactTo: { id: reactionTarget.client_id ?? reactionTarget.id } } : {}),
            ...(files.length ? { attachments: files } : {}),
          },
        })
        await Promise.resolve(db.from('sessions').update({ updated_at: new Date().toISOString() })
          .eq('id', sessionId).eq('user_id', userId).abortSignal(AbortSignal.timeout(8000))).catch(() => {})
        if (reply.assessment) {
          await persistBackgroundMood(db, userId, reply.assessment).catch(() => {
            console.warn('Background chat mood update failed')
          })
        }
        return { messageId: job.replyId, usage: completion.usage }
      } finally {
        edgeTokens.delete(job.id)
      }
    },
  })

  async function authorize(req, res, next) {
    if (!queue) return res.status(503).json({ ok: false, code: 'disabled' })
    if (req.authMethod !== 'api-key') return res.status(403).json({ ok: false, code: 'vps_auth_required' })
    const token = req.headers.authorization?.match(/^Bearer ([^\s]+)$/)?.[1]
    if (!token) return res.status(401).json({ ok: false, code: 'login_required' })
    try {
      const { data, error } = await db.auth.getUser(token)
      if (error || data.user?.id !== env.BACKGROUND_CHAT_OWNER_ID) return res.status(403).json({ ok: false, code: 'owner_required' })
      req.backgroundChatUser = data.user.id
      req.backgroundChatToken = token
      next()
    } catch {
      res.status(503).json({ ok: false, code: 'auth_unavailable' })
    }
  }

  app.post('/api/background-chat/check', authenticate, authorize, (req, res) => {
    const route = selectBackgroundChatRoute(req.body, env)
    res.json({ ok: true, available: Boolean(route), cacheMode: route?.cacheMode })
  })
  app.post('/api/background-chat/jobs', authenticate, authorize, async (req, res) => {
    const payload = requestPayload(req.body)
    if (!payload || !selectBackgroundChatRoute(payload.selection, env)) return res.status(400).json({ ok: false, code: 'invalid_request' })
    const userId = req.backgroundChatUser
    try {
      // A double tick means both the user rows and the durable job exist.
      if (!queue.read(userId, payload.id)) {
        if (!result(await sessionQuery(userId, payload.sessionId))) return res.status(404).json({ ok: false, code: 'session_missing' })
        await readBatch(userId, payload.sessionId, payload.batchMessageIds, AbortSignal.timeout(4500), 'client_id')
      }
      const { code, job } = queue.enqueue(userId, payload)
      if (job?.status === 'queued' || job?.status === 'running') edgeTokens.set(payload.id, req.backgroundChatToken)
      res.status(code).json(job ? { ok: true, job } : { ok: false, code: 'queue_unavailable' })
    } catch {
      res.status(503).json({ ok: false, code: 'save_unavailable' })
    }
  })
  app.get('/api/background-chat/jobs', authenticate, authorize, (req, res) => {
    res.json({ ok: true, jobs: queue.list(req.backgroundChatUser) })
  })
  app.get('/api/background-chat/jobs/:id', authenticate, authorize, (req, res) => {
    const job = queue.read(req.backgroundChatUser, req.params.id)
    if (!job) return res.status(404).json({ ok: false, code: 'unknown_job' })
    res.json({ ok: true, job })
  })
  app.post('/api/background-chat/jobs/:id/cancel', authenticate, authorize, (req, res) => {
    try {
      const job = queue.cancel(req.backgroundChatUser, req.params.id)
      if (!job) return res.status(404).json({ ok: false, code: 'unknown_job' })
      if (job.status === 'cancelled') edgeTokens.delete(job.id)
      return res.json({ ok: true, job })
    } catch {
      res.status(503).json({ ok: false, code: 'save_unavailable' })
    }
  })
  return queue
}

async function persistBackgroundMood(db, userId, assessment) {
  const { applyMoodAssessment, createDefaultMood, sanitizeMoodState, moodStateToRow } =
    await import('../src/storage/moodCore.ts')
  const before = result(await db.from('mood_state').select('tan,chen,chi,nian,tone,note,last_satisfied_at,updated_at')
    .eq('user_id', userId).abortSignal(AbortSignal.timeout(8000)).maybeSingle())
  const mood = applyMoodAssessment(sanitizeMoodState(before) ?? createDefaultMood(), assessment)
  const row = moodStateToRow(userId, mood)
  result(await db.from('mood_state').upsert(row, { onConflict: 'user_id' }).abortSignal(AbortSignal.timeout(8000)))
  const { updated_at: _updatedAt, last_satisfied_at: _lastSatisfiedAt, ...history } = row
  result(await db.from('mood_history').insert(history).abortSignal(AbortSignal.timeout(8000)))
  return row
}

module.exports = { mountBackgroundChat, selectBackgroundChatRoute, requestPayload, persistBackgroundMood, getBatchReplyTime }
