const assert = require('node:assert/strict')
const { mkdtemp, readFile, rm, stat } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { test } = require('node:test')
const { createStudio, mountCodexStudio } = require('../vps/codexStudio')

function fakeServer({ failAfterSubmit = false, resume = false, pause } = {}) {
  return {
    stopped: false,
    async initialize() {},
    async request(method, params) {
      if (method.startsWith('thread/')) {
        assert.equal(method, resume ? 'thread/resume' : 'thread/start')
        assert.equal(params.sandbox, 'read-only')
        if (resume) assert.equal(params.threadId, 'opaque-thread')
        return { thread: { id: 'opaque-thread' } }
      }
      assert.equal(method, 'turn/start')
      assert.equal(params.threadId, 'opaque-thread')
      assert.deepEqual(params.sandboxPolicy, { type: 'readOnly', networkAccess: false })
      if (failAfterSubmit) throw new Error('Lost RPC connection')
      await pause
      for (const method of ['item/started', 'item/completed']) {
        this.onNotification({ method, params: {
          threadId: 'opaque-thread', turnId: 'turn', item: {
            type: 'commandExecution', id: 'native-command', exitCode: 0,
            aggregatedOutput: 'private command output',
          },
        } })
      }
      this.onNotification({ method: 'item/agentMessage/delta', params: {
        threadId: 'other-thread', turnId: 'turn', itemId: 'foreign', delta: 'foreign text',
      } })
      this.onNotification({ method: 'item/agentMessage/delta', params: {
        threadId: 'opaque-thread', turnId: 'turn', itemId: 'answer', delta: 'partial',
      } })
      this.onNotification({ method: 'item/completed', params: {
        threadId: 'opaque-thread', turnId: 'turn', item: { type: 'agentMessage', id: 'answer', text: 'authoritative' },
      } })
      this.onNotification({ method: 'turn/completed', params: {
        threadId: 'opaque-thread', turn: { id: 'turn', status: 'completed' },
      } })
      return { turn: { id: 'turn' } }
    },
    stop() { this.stopped = true; this.onStop?.() },
  }
}

test('streams one turn, persists the final text, and resumes the same thread after restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nimbus-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const events = []
  let finish
  const pause = new Promise((resolve) => { finish = resolve })
  const studio = createStudio({ cwd: dir, home: dir, file, createServer: () => fakeServer({ pause }) })
  const posting = studio.post('first', (event) => events.push(event))
  assert.equal(await studio.post('duplicate', () => {}), 409)
  finish()
  assert.equal(await posting, 200)
  assert.deepEqual(events.map(({ type }) => type), ['start', 'tool', 'tool', 'delta', 'done'])
  assert.equal(events[1].tool.status, 'running')
  assert.equal(events[2].tool.status, 'completed')
  assert.equal(events[1].tool.id, events[2].tool.id)
  assert.equal(JSON.stringify(events).includes('private command output'), false)
  assert.equal(JSON.stringify(events).includes('native-command'), false)
  assert.equal(events[3].text, 'partial')
  assert.equal(events[4].messages.at(-1).text, 'authoritative')
  assert.equal('threadId' in events[4], false)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).threadId, 'opaque-thread')
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)

  const restarted = createStudio({ cwd: dir, home: dir, file, createServer: () => fakeServer({ resume: true }) })
  assert.deepEqual((await restarted.status()).messages.at(-1).tools, [events[2].tool])
  assert.equal(await restarted.post('follow-up', () => {}), 200)
  assert.deepEqual((await restarted.status()).messages.map(({ text }) => text),
    ['first', 'authoritative', 'follow-up', 'authoritative'])
})

test('does not replay an uncertain turn, even after restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nimbus-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const studio = createStudio({ cwd: dir, home: dir, file, createServer: () => fakeServer({ failAfterSubmit: true }) })
  await studio.post('only once', () => {})
  const restarted = createStudio({ cwd: dir, home: dir, file, createServer: () => assert.fail('unsafe turn must not resume') })
  assert.equal((await restarted.status()).blocked, true)
  assert.equal(await restarted.post('retry', () => {}), 409)
})

test('only the designated authenticated user can reach the Studio endpoint', () => {
  const routes = new Map()
  const app = {
    get: (path, ...handlers) => routes.set('GET ' + path, handlers),
    post: (path, ...handlers) => routes.set('POST ' + path, handlers),
  }
  mountCodexStudio(app, () => {}, {
    NIMBUS_CODEX_USER_ID: 'owner', NIMBUS_CODEX_HOME: '/runtime',
    NIMBUS_CODEX_WORKSPACE: '/workspace', NIMBUS_CODEX_STATE: '/state/session.json',
    NIMBUS_CODEX_LAUNCHER: '/bin/isolated-codex',
  })
  const authorize = routes.get('GET /api/studio/codex')[1]
  for (const req of [
    { authMethod: 'api-key' },
    { authMethod: 'jwt', user: { role: 'authenticated', sub: 'other' } },
    { authMethod: 'jwt', user: { role: 'anon', sub: 'owner' } },
  ]) {
    const res = { status: (code) => { assert.equal(code, 403); return { json() {} } } }
    authorize(req, res, () => assert.fail('unauthorized account'))
  }
  let allowed = false
  authorize({ authMethod: 'jwt', user: { role: 'authenticated', sub: 'owner' } }, {}, () => { allowed = true })
  assert.equal(allowed, true)
})

test('shared turn passes the Codex reply to Xiaoji once and labels both replies', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nimbus-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let calls = 0
  const studio = createStudio({
    cwd: dir, home: dir, file: join(dir, 'state.json'),
    createServer: () => fakeServer(),
    async xiaoji(messages) {
      calls += 1
      assert.deepEqual(messages.map(({ text }) => text), ['check the VPS', 'authoritative'])
      return 'Xiaoji reply'
    },
  })
  const events = []
  assert.equal(await studio.post('check the VPS', (event) => events.push(event), null, 'both'), 200)
  assert.equal(calls, 1)
  assert.deepEqual(events.at(-1).messages.map(({ speaker }) => speaker), [undefined, undefined, 'xiaoji'])
  assert.equal(events.at(-1).messages.at(-1).text, 'Xiaoji reply')
})

test('reads only Codex quota windows before the first thread and caches concurrent calls', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nimbus-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const methods = []
  const studio = createStudio({
    cwd: dir, home: dir, file: join(dir, 'state.json'),
    createServer: () => ({
      async initialize() { methods.push('initialize') },
      async request(method) {
        methods.push(method)
        return {
          rateLimitsByLimitId: {
            codex: {
              primary: { usedPercent: 35, windowDurationMins: 300, resetsAt: 1786000000, accountId: 'private' },
              secondary: { usedPercent: 110, windowDurationMins: 10080, resetsAt: null },
            },
            other: { primary: { usedPercent: 80 } },
          },
        }
      },
    }),
  })
  const [first, second] = await Promise.all([studio.readQuota(), studio.readQuota()])
  assert.deepEqual(methods, ['initialize', 'account/rateLimits/read'])
  assert.strictEqual(first, second)
  assert.strictEqual(await studio.readQuota(), first)
  assert.deepEqual(first.windows, [
    { key: 'primary', usedPercent: 35, durationMins: 300, resetsAt: 1786000000 },
    { key: 'secondary', usedPercent: 100, durationMins: 10080, resetsAt: null },
  ])
})

test('Studio restart requires explicit confirmation and rejects a second pending restart', async () => {
  const routes = new Map()
  const app = { get() {}, post: (path, ...handlers) => routes.set(path, handlers) }
  const calls = []
  mountCodexStudio(app, () => {}, {
    NIMBUS_CODEX_USER_ID: 'owner', NIMBUS_CODEX_HOME: '/runtime',
    NIMBUS_CODEX_WORKSPACE: '/workspace', NIMBUS_CODEX_STATE: join(process.env.TMP || tmpdir(), 'nimbus-restart-test-no-written-state.json'),
    NIMBUS_CODEX_LAUNCHER: '/bin/isolated-codex',
  }, (res) => { calls.push('restart'); res.json({ ok: true }); return true })
  const handler = routes.get('/api/studio/repair/restart').at(-1)
  const reply = (code) => ({
    status(actual) { assert.equal(actual, code); return this },
    json() {},
  })
  await handler({ body: {} }, reply(400))
  assert.equal(calls.length, 0)
  await handler({ body: { confirm: true } }, reply(200))
  assert.deepEqual(calls, ['restart'])
  await handler({ body: { confirm: true } }, reply(409))
  assert.deepEqual(calls, ['restart'])
})

test('GitHub draft flow rejects an unreviewed patch and unexpected repository', async () => {
  const { createGitHubDrafts } = require('../vps/studioActions')
  assert.equal(createGitHubDrafts({ GITHUB_TOKEN: 'test', GITHUB_REPO: 'someone/other' }), null)
  const drafts = createGitHubDrafts({ GITHUB_TOKEN: 'test', GITHUB_REPO: 'cocoRaina/Nimbus-Chat' })
  await assert.rejects(drafts.preview(''), /Git 补丁/)
  await assert.rejects(drafts.publish('unreviewed'), /重新预览/)
})

test('validates Studio bearer tokens with the configured Supabase project', async () => {
  const { createStudioAuth } = require('../vps/studioAuth')
  let verificationCalls = 0
  const authenticate = createStudioAuth({
    SUPABASE_URL: 'https://test-nimbus.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'test-publishable',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
  }, (url, key, options) => {
    assert.equal(url, 'https://test-nimbus.supabase.co')
    assert.equal(key, 'test-publishable')
    assert.equal(options.auth.persistSession, false)
    return { auth: { async getUser(token) {
      verificationCalls += 1
      if (token === 'expired.test.signature') return { error: { status: 401 } }
      if (token === 'busy.test.signature') return { error: { status: 503 } }
      const guest = token === 'guest.test.signature'
      return { data: { user: { id: 'verified-user', role: 'authenticated', is_anonymous: guest } } }
    } } }
  })
  const res = (expected) => ({ status(actual) { assert.equal(actual, expected); return this }, json() {} })
  const denied = () => assert.fail('unverified request reached Studio')
  await authenticate({ headers: { 'x-api-key': 'not-a-user-session' } }, res(401), denied)
  await authenticate({ headers: { authorization: 'Bearer expired.test.signature' } }, res(401), denied)
  await authenticate({ headers: { authorization: 'Bearer busy.test.signature' } }, res(503), denied)
  await authenticate({ headers: { authorization: 'Bearer guest.test.signature' } }, res(403), denied)
  const req = { headers: { authorization: 'Bearer valid.test.signature' } }
  let nextCalled = false
  await authenticate(req, res(200), () => { nextCalled = true })
  assert.equal(nextCalled, true)
  assert.deepEqual(req.user, { role: 'authenticated', sub: 'verified-user' })
  assert.equal(verificationCalls, 4)
})

test('lists selectable Codex models across pages and forwards an explicit override to the turn', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nimbus-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const server = fakeServer()
  const request = server.request.bind(server)
  const cursors = []
  const turnModels = []
  server.request = async (method, params) => {
    if (method === 'model/list') {
      cursors.push(params.cursor)
      assert.equal(params.includeHidden, false)
      return params.cursor
        ? { data: [{ model: 'alternate', displayName: 'Alternate' }] }
        : { data: [
          { model: 'primary', displayName: 'Primary', isDefault: true },
          { model: 'hidden', hidden: true },
        ], nextCursor: 'second' }
    }
    if (method === 'turn/start') turnModels.push(params.model)
    return request(method, params)
  }
  const studio = createStudio({ cwd: dir, home: dir, file: join(dir, 'state.json'), createServer: () => server })
  const [catalogue, concurrent] = await Promise.all([studio.readModels(), studio.readModels()])
  assert.deepEqual(catalogue.models, [
    { id: 'primary', label: 'Primary', isDefault: true },
    { id: 'alternate', label: 'Alternate', isDefault: false },
  ])
  assert.deepEqual(concurrent, catalogue)
  assert.deepEqual(cursors, [undefined, 'second'])
  assert.equal(await studio.post('choose alternate', () => {}, null, 'codex', 'alternate'), 200)
  assert.equal(await studio.post('follow thread', () => {}), 200)
  assert.deepEqual(turnModels, ['alternate', undefined])
})
