const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { test } = require('node:test')
const { createBackgroundChatQueue } = require('../vps/backgroundChatQueue')
const { requestPayload, selectBackgroundChatRoute } = require('../vps/backgroundChat')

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

test('Background chat allows only the configured relay, and drops extra request fields', () => {
  const env = { RELAY_BASE_URL: 'https://relay.example/my-api', RELAY_API_KEY: 'secret' }
  const input = {
    id: randomUUID(), sessionId: randomUUID(), batchMessageIds: [randomUUID()],
    context: { systemPrompt: '', input: 'hello', history: [], temperature: 0.8, maxTokens: 500, moodEnabled: false },
    model: 'models/gemini-test', provider: 'msuicode', format: 'gemini', baseUrl: 'https://relay.example/my-api/v1beta',
    key: 'client-key', arbitrary: true,
  }
  const payload = requestPayload(input)
  assert.equal('key' in payload, false)
  assert.deepEqual(selectBackgroundChatRoute(payload.selection, env), {
    provider: 'relay', format: 'gemini', model: 'gemini-test', baseUrl: input.baseUrl, apiKey: 'secret',
  })
  assert.equal(selectBackgroundChatRoute({ ...input, baseUrl: 'http://127.0.0.1' }, env), null)
  assert.equal(requestPayload({ ...input, batchMessageIds: [] }), null)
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
      BACKGROUND_CHAT_ENABLED: '1', BACKGROUND_CHAT_OWNER_ID: owner,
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
  const { createBackgroundChatTools } = await import('../vps/backgroundChatTools.mjs')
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
  const tools = createBackgroundChatTools({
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


test('only acknowledged message IDs survive restart, without prompt data in status', async (t) => {
  const stateFile = fixture(t)
  const config = { stateFile, execute: async () => ({}), reconcile: async () => null }
  const queue = createBackgroundChatQueue(config)
  const batchMessageIds = [randomUUID(), randomUUID()]
  const payload = { id: randomUUID(), sessionId: randomUUID(), batchMessageIds, context: { input: 'private' } }
  const receipt = queue.enqueue('owner', payload).job
  assert.deepEqual(receipt.batchMessageIds, batchMessageIds)
  assert.equal('payload' in receipt, false)
  await waitFor(() => queue.read('owner', payload.id).status === 'done')
  const restored = createBackgroundChatQueue(config)
  assert.deepEqual(restored.read('owner', payload.id).batchMessageIds, batchMessageIds)
  assert.equal(restored.read('other', payload.id), null)
  assert.equal(fs.readFileSync(stateFile, 'utf8').includes('private'), false)
})

for (const format of ['gemini', 'openai', 'anthropic']) {
  test(format + ' preserves assistant history and replays one tool result', async () => {
    const { runBackgroundChat } = await import('../vps/backgroundChatModel.mjs')
    const requests = []
    let calls = 0
    const reply = await runBackgroundChat({
      route: { provider: 'relay', model: 'demo', format, baseUrl: 'https://example.invalid', apiKey: 'demo' },
      history: [{ role: 'assistant', content: 'previous' }], input: 'now', systemPrompt: 'prompt',
      signal: new AbortController().signal, onProgress() {}, settings: { maxTokens: 500, temperature: 0.7 },
      tools: [{ name: 'check', description: 'check', parameters: { type: 'object', properties: {} },
        execute: async () => { calls++; return { content: [{ text: 'unique_result' }] } } }],
      fetchImpl: async (_, init) => {
        requests.push(JSON.parse(init.body))
        const first = requests.length === 1
        const fn = { name: 'check', id: 'one' }
        if (format === 'gemini') return Response.json({ candidates: [{ content: { parts: first
          ? [{ functionCall: { ...fn, args: {} }, thoughtSignature: 'signature' }] : [{ text: 'ok' }] } }] })
        if (format === 'openai') return Response.json({ choices: [{ message: first
          ? { tool_calls: [{ id: 'one', type: 'function', function: { name: 'check', arguments: '{}' } }] }
          : { content: 'ok' } }] })
        return Response.json({ content: first ? [{ ...fn, type: 'tool_use', input: {} }] : [{ type: 'text', text: 'ok' }] })
      },
    })
    assert.equal(reply.content, 'ok')
    assert.equal(calls, 1)
    assert.equal(requests.length, 2)
    const original = requests[0]
    if (format === 'gemini') {
      assert.equal(original.contents[0].role, 'model')
      assert.match(JSON.stringify(requests[1]), /signature/)
    } else assert.equal(original.messages.find((m) => m.content === 'previous').role, 'assistant')
    assert.match(JSON.stringify(requests[1]), /unique_result/)
  })
}


test('a duplicate call ID never executes even the first write', async () => {
  const { runBackgroundChat } = await import('../vps/backgroundChatModel.mjs')
  let writes = 0
  const call = { type: 'tool_use', id: 'same', name: 'save', input: {} }
  await assert.rejects(runBackgroundChat({
    route: { provider: 'relay', model: 'demo', format: 'anthropic', baseUrl: 'https://example.invalid', apiKey: 'demo' },
    history: [], input: 'hi', systemPrompt: 'test', signal: new AbortController().signal,
    settings: { maxTokens: 100 }, onProgress() {},
    tools: [{ name: 'save', execute: async () => { writes++ } }],
    fetchImpl: async () => Response.json({ content: [call, call] }),
  }), /Invalid tool call identity/)
  assert.equal(writes, 0)
})

test('wake defaults stay independent of chat settings for all three protocols', async () => {
  const { createModelClient, createWakeModelClient } = await import('../supabase/functions/autonomous_wake/modelClient.mjs')
  for (const protocol of ['gemini', 'openai', 'anthropic']) {
    const route = { model: 'gpt-5', protocol, headers: {}, url: 'https://example.invalid' }
    const bodies = []
    const fetchMock = async (_, init) => {
      bodies.push(JSON.parse(init.body))
      return Response.json({
        usage: { total_tokens: 22 },
        content: [{ type: 'text', text: 'ok' }],
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
        choices: [{ message: { content: 'ok' } }],
      })
    }
    const wake = createWakeModelClient(route, 1000, fetchMock)
    const chat = createModelClient(route, 1000, fetchMock, { temperature: 0.4, reasoning: true })
    for (const client of [wake, chat]) {
      await client.call('system', [{ role: 'user', content: 'hi' }], [], 512)
      assert.equal(client.usage.total_tokens, 22)
    }
    const [a, b] = bodies
    if (protocol === 'gemini') {
      assert.deepEqual(a.generationConfig, { maxOutputTokens: 2048 })
      assert.deepEqual(b.generationConfig, { maxOutputTokens: 512, temperature: 0.4 })
    } else if (protocol === 'openai') {
      assert.equal(a.max_completion_tokens, 4096)
      assert.equal(a.reasoning_effort, undefined)
      assert.equal(b.max_completion_tokens, 512)
      assert.equal(b.reasoning_effort, 'medium')
    } else {
      assert.equal(a.temperature, 0.8)
      assert.equal(b.temperature, 0.4)
    }
  }
})

test('a lost HTTP receipt and a reconnected phone leave one persisted reply', async (t) => {
  const express = require(require.resolve('express', { paths: [path.resolve(__dirname, '../vps')] }))
  const { mountBackgroundChat } = require('../vps/backgroundChat')
  const owner = randomUUID(), sessionId = randomUUID(), clientId = randomUUID()
  const writes = []
  let calls = 0
  let resume
  const gate = new Promise(resolve => { resume = resolve })
  const relay = express()
  relay.use(express.json())
  relay.post('/v1/messages', async (req, res) => {
    calls++
    await gate
    res.json({ content: [{ type: 'text', text: 'saved' }] })
  })
  async function serve(app) {
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => { resume(); server.closeAllConnections(); server.close() })
    return 'http://127.0.0.1:' + server.address().port
  }
  const baseUrl = await serve(relay)
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
    from(table) {
      const row = { role: 'user', content: 'hi', client_id: clientId, created_at: new Date().toISOString() }
      return {
        select() { return this }, eq() { return this }, in() { return this },
        delete() { return this }, lte() { return this }, update() { return this },
        upsert(data) { writes.push(data); return this },
        abortSignal() { return this },
        maybeSingle: async () => ({ data: { id: sessionId, user_id: owner } }),
        then(resolve) { resolve({ data: table === 'messages' ? [row] : null }) },
      }
    },
  }
  const app = express()
  app.use(express.json())
  mountBackgroundChat(app, {
    stateFile: fixture(t), makeDb: () => db,
    authenticate(req, res, next) { req.authMethod = 'api-key'; next() },
    env: { BACKGROUND_CHAT_ENABLED: '1', BACKGROUND_CHAT_OWNER_ID: owner,
      SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
      RELAY_BASE_URL: baseUrl, RELAY_API_KEY: 'fixture' },
  })
  const api = await serve(app) + '/api/background-chat'
  const payload = {
    id: randomUUID(), sessionId, batchMessageIds: [clientId], cacheMode: 'cc-auto',
    format: 'anthropic', model: 'demo', provider: 'msuicode', baseUrl,
    context: { input: 'hi', history: [], systemPrompt: 'test', temperature: 0.5, maxTokens: 512, moodEnabled: false },
  }
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer fixture', Connection: 'close' }
  const send = path => fetch(api + path, { method: 'POST', headers, body: JSON.stringify(payload) })
  assert.equal((await (await send('/check')).json()).cacheMode, 'cc-auto')
  const first = await send('/jobs')
  assert.equal(first.status, 202)
  await first.body.cancel()
  await waitFor(() => calls === 1)
  const retried = await send('/jobs')
  assert.equal(retried.status, 200)
  const { job } = await retried.json()
  assert.deepEqual(job.batchMessageIds, [clientId])
  assert.equal(writes.length, 0)
  resume()
  await waitFor(() => writes.length === 1)
  const snapshot = await (await fetch(api + '/jobs', { headers })).json()
  assert.equal(snapshot.jobs.length, 1)
  assert.equal(snapshot.jobs[0].status, 'done')
  assert.equal(writes[0].id, job.replyId)
  assert.equal(writes[0].content, 'saved')
  assert.equal(calls, 1)
})
