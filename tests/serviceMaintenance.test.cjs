const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createOperations, mountMaintenance } = require('../vps/serviceMaintenance')

const health = (ok) => ({ ok, json: async () => ({ status: ok ? 'ok' : 'error' }) })
const pause = async () => {}

test('Nginx config failure prevents reload', async () => {
  const calls = []
  const ops = createOperations({
    exec: async (path, args) => {
      calls.push([path, args])
      throw new Error('configuration invalid')
    },
  })
  const r = await ops.repair('reload-nginx')
  assert.equal(r.code, 422)
  assert.deepEqual(calls, [['/usr/sbin/nginx', ['-t', '-q']]])
})

test('failed Nimbus health permits only the fixed PM2 restart and verifies recovery', async () => {
  const calls = []
  let healthy = false
  const ops = createOperations({
    pause,
    request: async () => health(healthy),
    exec: async (path, args) => {
      calls.push([path, args])
      if (path === 'pm2') healthy = true
      return { stdout: path === '/usr/bin/ss' ? 'LISTEN 0 100 127.0.0.1:3000 0.0.0.0:*\n' : '' }
    },
  })
  const response = await ops.repair('recover-nimbus')
  assert.equal(response.verified, true)
  assert.equal(response.diagnosis.ports['3000'], true)
  assert.equal(response.diagnosis.ports['443'], false)
  assert.deepEqual(calls[0], ['pm2', ['restart', 'nimbus-api']])
  const count = calls.length
  assert.equal((await ops.repair('recover-nimbus')).code, 409)
  assert.equal((await ops.repair('rm -rf /')).code, 400)
  assert.equal(calls.length, count)
})

test('maintenance route requires owner and explicit confirmation', async () => {
  const routes = new Map()
  const app = { use() {}, get() {}, post: (path, ...handlers) => routes.set(path, handlers) }
  let executed = false
  mountMaintenance(app, () => {}, 'owner', {
    async repair() { executed = true; return { code: 200, verified: true } },
  })
  const [, authorize, repair] = routes.get('/api/maintenance/repair')
  const res = (code) => ({ status(actual) { assert.equal(actual, code); return this }, json() {} })
  authorize({ authMethod: 'jwt', user: { role: 'authenticated', sub: 'other' } }, res(403), () => assert.fail('unauthorized'))
  await repair({ body: { action: 'recover-nimbus' } }, res(400))
  assert.equal(executed, false)
  await repair({ body: { confirm: true, action: 'recover-nimbus' } }, res(200))
  assert.equal(executed, true)
})

test('validates maintenance bearer tokens with the configured Supabase project', async () => {
  const { createMaintenanceAuth } = require('../vps/maintenanceAuth')
  let verificationCalls = 0
  const authenticate = createMaintenanceAuth({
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
  const denied = () => assert.fail('unverified request reached maintenance')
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
