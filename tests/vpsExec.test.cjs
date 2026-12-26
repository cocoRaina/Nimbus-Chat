const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-exec-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  function load(name) {
    const file = path.join(dir, name)
    fs.copyFileSync(path.join(__dirname, '../vps', name), file)
    return require(file)
  }
  const routes = new Map()
  const register = (url, auth, handler) => routes.set(url, handler)
  const app = { get: register, post: register }
  const deps = {
    authenticate() {}, logOp() {}, REPO_DIR: dir, redactText: text => text.replaceAll('PRIVATE', '[hidden]'),
    touchesProtectedCmd: cmd => cmd.includes('.env'),
  }
  const approvals = load('approvalRoutes.js').mountApprovalRoutes(app, {
    ...deps, runCommand: payload => executor.runCommand(payload),
  })
  const executor = load('execRoutes.js').mountExecRoutes(app, { ...deps, ...approvals })
  async function request(url, body, params = {}) {
    let result
    await routes.get(url)({ body, params }, { status() { return this }, json(value) { result = value } })
    return result
  }
  return {
    exec: (command, extra) => request('/api/exec', { command, auto_background: true, ...extra }),
    status: id => request('/api/exec/status/:id', {}, { id }), request, dir,
  }
}

test('quick command chains stop on error and compact long logs', async t => {
  const { exec } = fixture(t)
  const failed = await exec('printf first && false && printf last')
  assert.equal(failed.exit_code, 1)
  assert.equal(failed.stdout, 'first')
  const big = await exec("printf 'begin PRIVATE %09000d end' 1")
  assert.ok(big.stdout.length < 4100)
  assert.match(big.stdout, /^begin \[hidden\].*省略.*end$/s)
})

test('slow command returns an id, stays responsive and runs only once', async t => {
  const { exec, status } = fixture(t)
  const slow = exec('printf start && sleep 5 && printf done')
  assert.equal((await exec('printf ready')).stdout, 'ready')
  const task = await slow
  assert.equal(task.status, 'running')
  assert.equal((await status(task.id)).stdout_tail, 'start')
  for (let i = 0; i < 40 && (await status(task.id)).status === 'running'; i++) await delay(100)
  const result = await status(task.id)
  assert.equal(result.status, 'done')
  assert.equal(result.stdout_tail, 'startdone')
  assert.equal(result.exit_code, 0)
})

test('approval covers the whole chain, executes once and cannot be replayed', async t => {
  const { exec, request, dir } = fixture(t)
  const cmd = 'printf a >> .env && printf b >> .env'
  const pending = await exec(cmd)
  assert.equal(pending.needs_approval, true)
  const file = path.join(dir, '.env')
  assert.equal(fs.existsSync(file), false)
  const result = await request('/api/ops/approve', { id: pending.id, approver: 'user' })
  assert.equal(result.exit_code, 0)
  assert.equal((await exec(cmd, { approval_id: pending.id })).ok, false)
  assert.equal(fs.readFileSync(file, 'utf8'), 'ab')
})

test('explicit timeout stops the command group and reports 124', async t => {
  const { exec } = fixture(t)
  const result = await exec('sleep 8 && printf late', { timeout_ms: 3000 })
  assert.equal(result.exit_code, 124)
  assert.equal(result.stdout, '')
})
