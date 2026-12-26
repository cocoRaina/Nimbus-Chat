const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

// Exercise the real module wiring without opening sockets, reading secrets,
// running scheduled work, writing state, or invoking any shell commands.
test('VPS registers the same routes and protects the private endpoints', async () => {
  let wakeResult = { data: { busy: true } }
  const routes = new Map()
  const app = { use() {}, listen(_port, _host, ready) { ready() } }
  for (const method of ['get', 'post']) {
    app[method] = (url, ...handlers) => {
      assert.ok(handlers.every(h => typeof h === 'function'), url)
      const key = method + ' ' + url
      assert.equal(routes.has(key), false, key)
      routes.set(key, handlers)
    }
  }
  const express = Object.assign(() => app, { json: () => () => {} })
  const stubs = {
    express, cors: () => () => {}, jsonwebtoken: {}, os: { homedir: () => '/fixture' }, path,
    fs: { existsSync: () => false, mkdirSync() {}, writeFileSync() {} },
    'node:fs': {}, 'node:path': path, 'node:crypto': require('node:crypto'),
    child_process: {}, 'node:child_process': {}, 'node-cron': { schedule() {} },
    './autonomousWake': { runWake() {} }, '@supabase/supabase-js': {
      createClient: () => ({
        from(table) { assert.equal(table, 'autonomous_state'); return this },
        select() { return this }, eq() { return this }, maybeSingle() { return wakeResult },
      }),
    },
    'web-push': { generateVAPIDKeys: () => ({}), setVapidDetails() {} },
    puppeteer: {},
  }
  function load(id) {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    if (!id.startsWith('./')) throw Error('Unexpected import ' + id)
    const file = path.resolve(__dirname, '../vps', id + '.js')
    const module = { exports: {} }
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
      require: load, module, __dirname: path.dirname(file),
      console: { log() {}, warn() {}, error() {} },
      process: { env: {}, on() {}, cwd: () => '/fixture' },
      setTimeout() {}, setInterval() {}, URL, Buffer,
    }, { filename: file })
    stubs[id] = module.exports
    return module.exports
  }
  load('./index')
  const { authenticate } = load('./requestPolicy')
  for (const name of ['post /api/exec', 'post /api/exec/async', 'post /api/file/write',
    'get /api/background-chat/jobs', 'post /api/background-chat/jobs', 'post /api/notify/send']) {
    assert.equal(routes.get(name)?.[0], authenticate, name)
  }
  const [auth, getStatus] = routes.get('get /api/wake-status')
  assert.equal(auth, authenticate)
  const res = { status(code) { this.code = code; return this }, json(body) { this.body = body } }
  await getStatus({}, res)
  assert.equal(res.body.busy, true)
  wakeResult = { error: new Error('offline') }
  await getStatus({}, res)
  assert.equal(res.code, 503)
  assert.equal(res.body.ok, false)
  assert.equal(routes.size, 58)
})
