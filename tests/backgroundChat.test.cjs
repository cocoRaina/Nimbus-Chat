const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { test } = require('node:test')
const { createBackgroundChatQueue } = require('../vps/backgroundChatQueue')
const { requestPayload, selectPiChatRoute } = require('../vps/backgroundChat')

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 180; attempt++) {
    const value = predicate()
    if (value) return value
    await pause(10)
  }
  assert.fail('background job did not reach the expected state')
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'nimbus-background-chat-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'jobs.json')
}

test('background replies acknowledge, deduplicate and serialize follow-ups per VPS', async (t) => {
  const stateFile = fixture(t)
  const order = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const worker = createBackgroundChatQueue({
    stateFile,
    reconcile: async () => null,
    execute: async (job, signal, beginFinishing) => {
      order.push(job.payload.content)
      await gate
      signal.throwIfAborted()
      beginFinishing()
      return { messageId: job.replyId }
    },
  })
  const sessionId = randomUUID()
  const first = { id: randomUUID(), sessionId, content: '第一句' }
  const second = { id: randomUUID(), sessionId, content: '第二句' }
  assert.equal(worker.enqueue('owner', first).code, 202)
  assert.equal(worker.enqueue('owner', first).code, 200)
  assert.equal(worker.enqueue('other', first).code, 409)
  assert.equal(worker.enqueue('owner', second).job.status, 'queued')
  await waitFor(() => order.length)
  assert.deepEqual(order, ['第一句'])
  release()
  await waitFor(() => worker.list('owner').every((job) => job.status === 'done'))
  assert.deepEqual(order, ['第一句', '第二句'])
  assert.deepEqual(worker.list('other'), [])
  assert.ok(worker.list('owner')[0].createdAt < worker.list('owner')[1].createdAt)
  const persisted = fs.readFileSync(stateFile, 'utf8')
  assert.doesNotMatch(persisted, /第一句|第二句/)
  const reopened = createBackgroundChatQueue({ stateFile })
  assert.deepEqual(reopened.list('owner'), worker.list('owner'))
})

test('restarting reconciles a saved reply, resumes queued work, and never reruns a started turn', async (t) => {
  const stateFile = fixture(t)
  const sessionId = randomUUID()
  const jobs = ['running', 'running', 'queued'].map((status, index) => ({
    id: randomUUID(), replyId: randomUUID(), userId: 'owner', sessionId, status,
    createdAt: new Date(Date.now() + index * 2).toISOString(), payload: { content: String(index) },
  }))
  fs.writeFileSync(stateFile, JSON.stringify(jobs))
  const restarted = createBackgroundChatQueue({
    stateFile,
    reconcile: async (job) => job.id === jobs[0].id ? { messageId: job.replyId } : null,
    execute: async (job) => {
      assert.equal(job.id, jobs[2].id)
      return { messageId: job.replyId }
    },
  })
  restarted.resume()
  const list = await waitFor(() => {
    const snapshot = restarted.list('owner')
    return snapshot.every((job) => !['queued', 'running'].includes(job.status)) && snapshot
  })
  assert.deepEqual(list.map((job) => job.status), ['done', 'interrupted', 'done'])
})

test('stopping a running job prevents completion and leaves the next job runnable', async (t) => {
  const stateFile = fixture(t)
  const worker = createBackgroundChatQueue({
    stateFile,
    execute: async (job, signal) => {
      if (job.payload.wait) await pause(5000, null, { signal })
      return { messageId: job.replyId }
    },
  })
  const sessionId = randomUUID()
  const running = randomUUID()
  const queued = randomUUID()
  worker.enqueue('owner', { id: running, sessionId, wait: true })
  worker.enqueue('owner', { id: queued, sessionId })
  await waitFor(() => worker.list('owner').some((job) => job.id === running && job.status === 'running'))
  assert.equal(worker.cancel('other', running), null)
  worker.cancel('owner', running)
  await waitFor(() => worker.list('owner').some((job) => job.id === queued && job.status === 'done'))
  assert.equal(worker.list('owner').find((job) => job.id === running).status, 'cancelled')
})

test('Pi chat allows only the configured relay, and drops extra request fields', () => {
  const env = { RELAY_BASE_URL: 'https://relay.example/my-api', RELAY_API_KEY: 'secret' }
  const input = {
    id: randomUUID(), sessionId: randomUUID(), content: 'hello', attachments: [],
    model: 'models/gemini-test', provider: 'msuicode', format: 'gemini', baseUrl: 'https://relay.example/my-api/v1beta',
    key: 'client-key', arbitrary: true,
  }
  const payload = requestPayload(input)
  assert.equal('key' in payload, false)
  assert.deepEqual(selectPiChatRoute(payload.selection, env), {
    provider: 'relay', format: 'gemini', model: 'gemini-test', baseUrl: input.baseUrl, apiKey: 'secret',
  })
  assert.equal(selectPiChatRoute({ ...input, baseUrl: 'http://127.0.0.1' }, env), null)
  assert.equal(requestPayload({ ...input, attachments: [{ type: 'image', url: 'http://127.0.0.1' }] }), null)
})

test('real Pi runtime replays a tool result and returns streamed text plus cache usage', async (t) => {
  let runtime
  try { runtime = await import('../vps/piChatModel.mjs') }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes('pi-agent-core')) throw error
    return t.skip('Install the VPS dependencies to exercise the Pi SDK.')
  }
  const { runPiChat } = runtime
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const request = JSON.parse(raw)
    requests.push(request)
    const prefix = { id: 'reply', created: 1, model: 'test-model', object: 'chat.completion.chunk' }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const delta = (value, reason = null) => ({
      ...prefix, choices: [{ index: 0, delta: value, finish_reason: reason }],
    })
    const events = requests.length === 1 ? [
      delta({ tool_calls: [{ index: 0, id: 'call_demo', type: 'function', function: { name: 'demo', arguments: '{}' } }] }),
      delta({}, 'tool_calls'),
    ] : [
      delta({ content: '后台回复完成' }),
      { ...delta({}, 'stop'), usage: { prompt_tokens: 100, completion_tokens: 3, total_tokens: 103, prompt_tokens_details: { cached_tokens: 50 } } },
    ]
    for (const event of events) res.write('data: ' + JSON.stringify(event) + '\n\n')
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const snapshots = []
  const reply = await runPiChat({
    onProgress: (snapshot) => snapshots.push({ ...snapshot, flow: [...snapshot.flow] }),
    route: { provider: 'relay', format: 'openai', model: 'test-model', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', apiKey: 'test-key' },
    sessionId: 'test-session', systemPrompt: '用户写的人设', history: [], input: '试一下后台工具',
    tools: [{ name: 'demo', label: 'demo', description: 'A test tool', parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: [{ type: 'text', text: '工具执行完成' }], details: {} }) }],
    signal: AbortSignal.timeout(5000),
    settings: { reasoning: false, temperature: 0.7, contextWindow: 128000, maxTokens: 1024, cacheRetention: 'short' },
  })
  assert.equal(requests.length, 2)
  assert.equal(requests[0].messages[0].content, '用户写的人设')
  assert.ok(requests[1].messages.some((message) => message.role === 'tool' && message.content.includes('工具执行完成')))
  assert.equal(reply.content, '后台回复完成')
  assert.equal(reply.usage.cacheRead, 50)
  assert.ok(snapshots.some(({ draftText }) => draftText.includes('后台回复完成')))
  assert.deepEqual(reply.flow, [{ type: 'tool', index: 0 }, { type: 'text', content: '后台回复完成' }])
})

test('Pi transport accepts native Claude and Gemini response streams', async (t) => {
  let runtime
  try { runtime = await import('../vps/piChatModel.mjs') }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes('pi-agent-core')) throw error
    return t.skip('Install the VPS dependencies to exercise the Pi SDK.')
  }
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) })
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (req.url.includes('streamGenerateContent')) {
      res.end('data: ' + JSON.stringify({
        candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'Gemini 后台回复' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 3, totalTokenCount: 23, cachedContentTokenCount: 4 },
      }) + '\n\n')
      return
    }
    const events = [
      { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-test', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 7 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Claude 后台回复' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    for (const event of events) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port
  const base = {
    sessionId: 'test-session', systemPrompt: '小机人设', history: [], input: 'hello', tools: [],
    signal: AbortSignal.timeout(8000),
    settings: { reasoning: false, temperature: 0.7, contextWindow: 128000, maxTokens: 1024, cacheRetention: 'short' },
  }
  const native = await runtime.runPiChat({
    ...base, route: { provider: 'relay', format: 'anthropic', model: 'claude-test', baseUrl: url, apiKey: 'test-claude' },
  })
  const viaOpenRouter = await runtime.runPiChat({
    ...base, route: { provider: 'openrouter', format: 'anthropic', model: 'anthropic/claude-test', baseUrl: url, apiKey: 'test-router' },
  })
  const gemini = await runtime.runPiChat({
    ...base, route: { provider: 'relay', format: 'gemini', model: 'gemini-test', baseUrl: url + '/v1beta', apiKey: 'test-gemini' },
  })
  assert.equal(native.content, 'Claude 后台回复')
  assert.equal(native.usage.cacheRead, 7)
  assert.equal(viaOpenRouter.content, 'Claude 后台回复')
  assert.equal(gemini.content, 'Gemini 后台回复')
  assert.equal(gemini.usage.cacheRead, 4)
  assert.equal(requests[0].headers['x-api-key'], 'test-claude')
  assert.equal(requests[1].headers.authorization, 'Bearer test-router')
  assert.equal(requests[1].headers['x-api-key'], undefined)
  assert.match(requests[2].url, /^\/v1beta\/models\/gemini-test:streamGenerateContent/)
})

test('background chat API needs both the VPS key and the verified owner login', async (t) => {
  let express
  try { express = require(require.resolve('express', { paths: [path.resolve(__dirname, '../vps')] })) }
  catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    return t.skip('Install the VPS dependencies to exercise mounted HTTP routes.')
  }
  const { mountBackgroundChat } = require('../vps/backgroundChat')
  const app = express()
  app.use(express.json())
  const owner = randomUUID()
  const authenticate = (req, res, next) => {
    if (req.get('x-api-key') !== 'test-vps') return res.sendStatus(401)
    req.authMethod = 'api-key'
    next()
  }
  mountBackgroundChat(app, {
    authenticate,
    stateFile: fixture(t),
    env: {
      PI_CHAT_ENABLED: '1', PI_CHAT_OWNER_ID: owner,
      SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
      OPENROUTER_API_KEY: 'fixture',
    },
    makeDb: () => ({ auth: {
      getUser: async (token) => ({ data: { user: { id: token === 'owner-session' ? owner : randomUUID() } } }),
    } }),
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port + '/api/background-chat'
  assert.equal((await fetch(url + '/jobs')).status, 401)
  assert.equal((await fetch(url + '/jobs', { headers: { 'x-api-key': 'test-vps' } })).status, 401)
  assert.equal((await fetch(url + '/jobs', { headers: { 'x-api-key': 'test-vps', Authorization: 'Bearer other' } })).status, 403)
  const response = await fetch(url + '/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'test-vps', Authorization: 'Bearer owner-session' },
    body: JSON.stringify({ model: 'test-model', format: 'openai', provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' }),
  })
  assert.deepEqual(await response.json(), { ok: true, available: true })
})

test('background batch keeps the same prompt and all foreground context blocks', () => {
  const { buildBackgroundChatContext } = require('../src/chat/backgroundChatContext.ts')
  const options = { moodEnabled: true, temperature: 0.75, maxTokens: 3900 }
  const messages = [
    { role: 'system', content: '人设\n[表情包]\n[反应规则]\n[语音规则]\n[玩具规则]' },
    { role: 'system', content: '已有摘要' },
    { role: 'assistant', content: '上轮回复' },
    { role: 'user', content: '[当前时间] 昨天\n[手机] 电量 84%\n第一句' },
    { role: 'user', content: [
      { type: 'text', text: '[当时天气] 晴 [GPS] 30.000,120.000\n[相关记忆] 夏天\n[定调] 平静\n第二句' },
      { type: 'text', text: '最后写 <<MOOD>> 心情卡' },
    ] },
  ]
  const context = buildBackgroundChatContext(messages, options)
  assert.equal(context.systemPrompt, messages[0].content + '\n\n已有摘要')
  assert.deepEqual(context.history, messages.slice(2, 4))
  assert.equal(context.input, messages[4].content.map((block) => block.text).join('\n'))
  const ids = [randomUUID(), randomUUID()]
  const payload = requestPayload({ id: randomUUID(), sessionId: randomUUID(), batchMessageIds: ids, context })
  assert.deepEqual(payload.batchMessageIds, ids)
  assert.deepEqual(payload.context, context)
  assert.equal(requestPayload({ id: randomUUID(), sessionId: randomUUID(), batchMessageIds: [ids[0], ids[0]], context }), null)
  assert.equal(buildBackgroundChatContext([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'stub' } }] }], options), null)
})

test('background replies strip the mood card while keeping bubble, voice, sticker and reaction markers', () => {
  const { processAssistantReply } = require('../src/chat/replyText.ts')
  const { stripReactionTokens } = require('../src/storage/reactions.ts')
  const reply = processAssistantReply(
    '回来啦。[NEXT][voice]我在呢[/voice][sticker:小猫][react:🐈]\n<<MOOD>>\n贪 +5\n嗔 -3\n痴 +2\n念 -1\n定调：软一点\n缘由：聊到了家\n满足：是\n<<END>>',
    true,
  )
  assert.deepEqual(reply.assessment, {
    deltas: { tan: 5, chen: -3, chi: 2, nian: -1 }, tone: '软一点', note: '聊到了家', satisfied: true,
  })
  assert.equal(reply.reaction, '🐈')
  assert.equal(stripReactionTokens(reply.content), '回来啦。[NEXT][voice]我在呢[/voice][sticker:小猫]')
  const onlyReaction = processAssistantReply('[react:🐈]<<MOOD>>\n念 +1', true)
  assert.equal(stripReactionTokens(onlyReaction.content), '')
  assert.equal(onlyReaction.reaction, '🐈')
})

test('background mood uses foreground deltas and records owner state plus history', async () => {
  const { persistBackgroundMood } = require('../vps/backgroundChat')
  const writes = []
  const owner = randomUUID()
  const prior = {
    tan: 20, chen: 10, chi: 50, nian: 50, tone: '', note: '',
    updated_at: new Date(Date.now() + 5000).toISOString(), last_satisfied_at: new Date(0).toISOString(),
  }
  const db = { from: (table) => ({
    select() { return this },
    eq(column, value) { assert.equal(column, 'user_id'); assert.equal(value, owner); return this },
    abortSignal() { return this },
    async maybeSingle() { return { data: prior } },
    upsert(row, options) {
      assert.deepEqual(options, { onConflict: 'user_id' })
      writes.push({ table, row })
      return this
    },
    insert(row) { writes.push({ table, row }); return this },
  }) }
  const mood = await persistBackgroundMood(db, owner, {
    deltas: { tan: 10, chen: -5, chi: 5, nian: -10 }, tone: '想念', note: '听到声音', satisfied: true,
  })
  assert.deepEqual([mood.tan, mood.chen, mood.chi, mood.nian], [15, 5, 55, 12])
  assert.equal(mood.tone, '想念')
  assert.equal(mood.note, '听到声音')
  assert.ok(Date.parse(mood.last_satisfied_at) > 0)
  assert.deepEqual(writes.map(({ table }) => table), ['mood_state', 'mood_history'])
  assert.equal(writes[1].row.user_id, owner)
  assert.equal(writes[1].row.nian, 12)
})

test('late cloud rows put a batch reply after every user row', () => {
  const { getBatchReplyTime } = require('../vps/backgroundChat')
  const time = (ms) => new Date(Date.UTC(2026, 11, 25) + ms).toISOString()
  assert.equal(getBatchReplyTime({ createdAt: time(10) }, [
    { created_at: time(30) }, { created_at: time(25) },
  ]), time(31))
  assert.equal(getBatchReplyTime({ createdAt: time(30) }, [{ created_at: 'invalid' }]), time(31))
})

test('draft and tool status are visible only to the active job owner and never written to disk', async (t) => {
  const stateFile = fixture(t)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const queue = createBackgroundChatQueue({
    stateFile,
    execute: async (job, _signal, _finish, progress) => {
      progress({ draftText: '一小段草稿', toolEvents: [{ name: 'list_memories' }] })
      await gate
      return { messageId: job.replyId }
    },
  })
  const job = queue.enqueue('owner', { id: randomUUID(), sessionId: randomUUID() }).job
  await waitFor(() => queue.read('owner', job.id)?.draftText)
  assert.equal(queue.list('owner')[0].draftText, '一小段草稿')
  assert.equal(queue.read('owner', job.id).toolEvents[0].name, 'list_memories')
  assert.equal(queue.read('other', job.id), null)
  assert.doesNotMatch(fs.readFileSync(stateFile, 'utf8'), /草稿|list_memories/)
  release()
  const done = await waitFor(() => {
    const item = queue.read('owner', job.id)
    return item.status === 'done' && item
  })
  assert.equal(done.messageId, job.replyId)
  assert.equal(done.draftText, undefined)
})

test('headless companion tools use the authenticated client and omit device-only tools', async () => {
  const { createPiChatTools } = await import('../vps/piChatTools.mjs')
  const calls = []
  const events = []
  const userId = randomUUID()
  const userDb = {
    storage: { from: () => ({}) },
    from(table) {
      calls.push(['table', table])
      return {
        update(patch) { calls.push(['update', patch]); return this },
        eq(key, value) { calls.push(['eq', key, value]); return this },
        select() { return this },
        async single() { return { data: { user_id: userId } } },
      }
    },
    async rpc(name, args) { calls.push(['rpc', name, args]); return { data: true } },
    functions: { async invoke(name, opts) { calls.push(['edge', name, opts.body]); return { data: { items: [] } } } },
  }
  const tools = createPiChatTools({
    db: new Proxy({}, { get() { throw new Error('service client must not be used by these tools') } }),
    userDb, userId, sessionId: randomUUID(), model: 'test-model', events, files: [],
  })
  const names = new Set(tools.map((tool) => tool.name))
  for (const name of [
    'add_memory', 'manage_memory', 'list_memories', 'garden_memories', 'check_memory_health', 'memory_bookmark',
    'search_handoff', 'write_handoff_letter', 'write_diary', 'add_timeline_event', 'search_4o_archive',
    'get_health_status', 'log_health', 'log_period', 'delete_period',
    'post_moment', 'browse_moments', 'reply_moment', 'write_essay', 'read_essays', 'set_essay_lock',
    'browse_album', 'list_photos', 'save_to_album', 'web_search', 'web_fetch', 'search_stickers',
  ]) assert.ok(names.has(name), name)
  for (const name of ['get_device_state', 'play_music', 'control_media', 'get_now_playing', 'schedule_call']) {
    assert.equal(names.has(name), false, name)
  }
  const use = (name, args) => tools.find((tool) => tool.name === name).execute('test-id', args, new AbortController().signal)
  await use('search_handoff', { query: '昨天', count: 2 })
  await use('manage_memory', { action: 'archive', id: '7', source: 'memory' })
  const lock = await use('set_essay_lock', { code: '4321' })
  assert.deepEqual(calls[0], ['edge', 'search_handoff', { query: '昨天', count: 2 }])
  assert.deepEqual(calls[1], ['rpc', 'archive_memory', { p_id: 7 }])
  assert.deepEqual(calls.at(-1), ['eq', 'user_id', userId])
  assert.doesNotMatch(JSON.stringify({ events, lock }), /4321/)
  assert.ok(events.every((event) => typeof event.duration_ms === 'number' && event.timestamp))
})
