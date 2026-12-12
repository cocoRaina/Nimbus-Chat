const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { setTimeout: delay } = require('node:timers/promises')
const { createMaintenanceAuth } = require('./maintenanceAuth')

const run = promisify(execFile)
const gatewayUrl = 'http://127.0.0.1:3000'
const allowedOrigins = new Set(['https://cocoraina.github.io', 'https://localhost'])
const allowedActions = new Set(['reload-nginx', 'recover-nimbus'])

function createOperations({ exec = run, request = fetch, pause = delay } = {}) {
  let pending = false

  async function command(file, args, timeout = 5000) {
    try {
      const { stdout } = await exec(file, args, { timeout, maxBuffer: 128 * 1024 })
      return { ok: true, stdout }
    } catch {
      return { ok: false, stdout: '' }
    }
  }

  async function gatewayHealthy() {
    try {
      const response = await request(gatewayUrl + '/health', { signal: AbortSignal.timeout(2200), redirect: 'error' })
      return response.ok && (await response.json()).status === 'ok'
    } catch {
      return false
    }
  }

  async function diagnose() {
    const [gateway, nginx, listener] = await Promise.all([
      gatewayHealthy(),
      command('/usr/bin/systemctl', ['is-active', '--quiet', 'nginx.service']),
      command('/usr/bin/ss', ['-H', '-lnt']),
    ])
    const ports = new Set(listener.stdout.split('\n').map((line) => line.trim().split(/\s+/)[3]?.match(/:(\d+)$/)?.[1]))
    return {
      checkedAt: new Date().toISOString(), gateway, nginx: nginx.ok,
      ports: Object.fromEntries(['80', '443', '3000'].map((p) => [p, listener.ok ? ports.has(p) : null])),
    }
  }

  async function repair(action) {
    if (!allowedActions.has(action)) return { code: 400, error: '未知维修操作。' }
    if (pending) return { code: 409, error: '已有维修在执行。' }
    pending = true
    try {
      if (action === 'reload-nginx') {
        const checked = await command('/usr/sbin/nginx', ['-t', '-q'])
        if (!checked.ok) return { code: 422, error: 'Nginx 配置校验未通过，未执行重载。' }
        const reloaded = await command('/usr/bin/systemctl', ['reload', 'nginx.service'], 12_000)
        if (!reloaded.ok) return { code: 503, error: '未能确认 Nginx 重载成功。请先查看当前状态。' }
        const diagnosis = await diagnose()
        return { code: 200, verified: diagnosis.nginx && diagnosis.ports['443'] === true, diagnosis }
      }

      if (await gatewayHealthy()) {
        return { code: 409, error: 'Nimbus API 当前健康，无需恢复。' }
      }
      await pause(1800)
      if (await gatewayHealthy()) return { code: 409, error: 'Nimbus API 已恢复，未执行重启。' }
      const restarted = await command('pm2', ['restart', 'nimbus-api'], 12_000)
      if (!restarted.ok) return { code: 503, error: 'PM2 未确认重启，先刷新诊断。' }
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await pause(900)
        if (await gatewayHealthy()) return { code: 200, verified: true, diagnosis: await diagnose() }
      }
      return { code: 200, verified: false, diagnosis: await diagnose() }
    } finally {
      pending = false
    }
  }

  return { diagnose, repair }
}

function mountMaintenance(app, authenticate, owner, operations = createOperations()) {
  const authorize = (req, res, next) => {
    if (req.authMethod !== 'jwt' || req.user?.role !== 'authenticated' || req.user.sub !== owner) {
      return res.status(403).json({ error: '此账号没有维修权限。' })
    }
    next()
  }
  app.use('/api/maintenance', (req, res, next) => {
    const origin = req.get('Origin')
    res.set('Cache-Control', 'no-store')
    if (!origin) return next()
    if (!allowedOrigins.has(origin)) return res.status(403).json({ error: '此来源没有维修权限。' })
    res.vary('Origin')
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    })
    if (req.method === 'OPTIONS') return res.status(204).end()
    return next()
  })
  app.get('/api/maintenance/status', authenticate, authorize, async (_req, res) => {
    try { res.json(await operations.diagnose()) }
    catch { res.status(503).json({ error: '暂时无法获取服务器诊断。' }) }
  })
  app.post('/api/maintenance/repair', authenticate, authorize, async (req, res) => {
    if (req.body?.confirm !== true) return res.status(400).json({ error: '请确认维修操作。' })
    try {
      const { code, ...result } = await operations.repair(req.body.action)
      return res.status(code).json(result)
    } catch {
      return res.status(503).json({ error: '暂时无法确认维修结果。' })
    }
  })
}

if (require.main === module) {
  const express = require('express')
  const owner = process.env.NIMBUS_MAINTENANCE_USER_ID || process.env.NIMBUS_CODEX_USER_ID
  if (!owner || !process.env.SUPABASE_URL || !(process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY)) {
    throw new Error('Maintenance requires an owner and Supabase publishable credentials')
  }
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '1kb' }))
  mountMaintenance(app, createMaintenanceAuth(), owner)
  app.listen(3011, '127.0.0.1')
}

module.exports = { createOperations, mountMaintenance }
