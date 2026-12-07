const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createOperations, mountMaintenance } = require('../vps/studioMaintenance')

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
