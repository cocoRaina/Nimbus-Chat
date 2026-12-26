const express = require('express')
const cors = require('cors')

const { execSync, spawn } = require('child_process')
const os = require('os')
const fs = require('fs')
const path = require('path')
const { mountBackgroundChat } = require('./backgroundChat')

// ── Load .env (no extra dep — just read it) ──────────────────────────
try {
  const envPath = path.join(__dirname, '.env')
  if (fs.existsSync(envPath)) {
    fs.readFileSync(envPath, 'utf8').split('\n').forEach((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) return
      const eq = trimmed.indexOf('=')
      if (eq < 0) return
      const key = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).trim()
      if (!process.env[key]) process.env[key] = val
    })
  }
} catch {}

const app = express()
const PORT = parseInt(process.env.PORT || '3000', 10)

app.use(cors())
app.use(express.json({ limit: '25mb' })) // 25mb: voice audio arrives as base64 on /api/transcribe

// ── Operation log (in-memory, persisted to disk) ─────────────────────
const OPS_LOG_PATH = path.join(__dirname, 'ops-log.json')
let opsLog = []
try {
  if (fs.existsSync(OPS_LOG_PATH)) {
    opsLog = JSON.parse(fs.readFileSync(OPS_LOG_PATH, 'utf8'))
  }
} catch {}

const saveOpsLog = () => {
  try { fs.writeFileSync(OPS_LOG_PATH, JSON.stringify(opsLog.slice(-500), null, 2)) } catch {}
}

const logOp = (op) => {
  // Redact secrets from anything we persist to ops-log.json (command text,
  // error output can carry tokens). redactText is defined later but this only
  // runs at request time, so it's available.
  const safe = { ...op }
  if (typeof safe.detail === 'string') safe.detail = redactText(safe.detail)
  if (typeof safe.error === 'string') safe.error = redactText(safe.error)
  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: new Date().toISOString(), ...safe }
  opsLog.push(entry)
  saveOpsLog()
  return entry
}

// ── Pending operations (dual-approval queue) ─────────────────────────
const PENDING_PATH = path.join(__dirname, 'pending-ops.json')
let pendingOps = []
try {
  if (fs.existsSync(PENDING_PATH)) {
    pendingOps = JSON.parse(fs.readFileSync(PENDING_PATH, 'utf8'))
  }
} catch {}

const savePending = () => {
  try { fs.writeFileSync(PENDING_PATH, JSON.stringify(pendingOps, null, 2)) } catch {}
}

// Pending ops auto-expire so stale un-answered requests don't pile up forever.
const PENDING_TTL_MS = parseInt(process.env.PENDING_TTL_MS || String(24 * 60 * 60 * 1000), 10) // 24h
// Cap how many resolved (non-pending) records we keep on disk / in memory.
const RESOLVED_KEEP = parseInt(process.env.RESOLVED_KEEP || '100', 10)

// Mark long-unanswered pending ops as expired. Returns true if anything changed.
const expireStalePending = () => {
  const now = Date.now()
  let changed = false
  for (const op of pendingOps) {
    if (op.status !== 'pending') continue
    const created = new Date(op.created).getTime()
    if (Number.isFinite(created) && now - created > PENDING_TTL_MS) {
      op.status = 'expired'
      op.expiredAt = new Date().toISOString()
      changed = true
    }
  }
  return changed
}

// Keep all still-pending ops, but only the most recent RESOLVED_KEEP resolved ones.
const prunePending = () => {
  const pend = pendingOps.filter((o) => o.status === 'pending')
  const resolved = pendingOps.filter((o) => o.status !== 'pending')
  if (resolved.length <= RESOLVED_KEEP) return false
  pendingOps = [...resolved.slice(-RESOLVED_KEEP), ...pend]
  return true
}

const isResolvedStatus = (s) => s && s !== 'pending'

const { authenticate, getDangerLevel, redactRow, redactText } = require('./requestPolicy')

// ════════════════════════════════════════════════════════════════════════
//  ROUTES
// ════════════════════════════════════════════════════════════════════════

// ── Health (no auth) ─────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), uptime: process.uptime() })
})

// ── System status ────────────────────────────────────────────────────
app.get('/api/status', authenticate, (_req, res) => {
  const cpus = os.cpus()
  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  let diskInfo = {}
  try {
    const df = execSync("df -h / | tail -1").toString().trim().split(/\s+/)
    diskInfo = { total: df[1], used: df[2], available: df[3], usePercent: df[4] }
  } catch {}

  let pm2List = []
  try {
    pm2List = JSON.parse(execSync('pm2 jlist 2>/dev/null').toString())
      .map((p) => ({ name: p.name, status: p.pm2_env?.status, cpu: p.monit?.cpu, memory: p.monit?.memory, uptime: p.pm2_env?.pm_uptime }))
  } catch {}

  res.json({
    cpu: { model: cpus[0]?.model, cores: cpus.length, loadAvg: os.loadavg() },
    memory: { total: totalMem, free: freeMem, usedPercent: ((1 - freeMem / totalMem) * 100).toFixed(1) + '%' },
    disk: diskInfo,
    os: { platform: os.platform(), release: os.release(), hostname: os.hostname(), uptime: os.uptime() },
    services: pm2List
  })
})

// ── Logs ─────────────────────────────────────────────────────────────
app.get('/api/logs', authenticate, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 200)
  const type = req.query.type
  let filtered = opsLog
  if (type) filtered = opsLog.filter((e) => e.action === type || e.level === type)
  res.json(filtered.slice(-limit))
})

// ── Database query (read-only, results redacted) ─────────────────────
app.post('/api/db/query', authenticate, async (req, res) => {
  const { sql } = req.body
  if (!sql) return res.status(400).json({ error: 'Missing sql' })

  const normalized = sql.trim().toLowerCase()
  const isWrite = /^(insert|update|delete|drop|alter|create|truncate)\b/.test(normalized)

  if (isWrite) {
    const level = getDangerLevel(normalized.startsWith('insert') ? 'db_insert' : 'db_delete')
    if (level === 'red') {
      const pending = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        action: 'db_write',
        level: 'red',
        detail: sql,
        payload: { sql },
        status: 'pending',
        approvals: { user: false },
        created: new Date().toISOString()
      }
      pendingOps.push(pending)
      savePending()
      logOp({ action: 'db_write', level: 'red', status: 'pending_approval', detail: sql.slice(0, 200) })
      return res.json({ pending: true, id: pending.id, message: '需要主人审批' })
    }
  }

  try {
    const resp = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/exec_sql`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': process.env.SUPABASE_SERVICE_ROLE_KEY,
        'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
      },
      body: JSON.stringify({ query: sql })
    })
    const data = await resp.json()
    const redacted = Array.isArray(data) ? data.map(redactRow) : data
    logOp({ action: isWrite ? 'db_write' : 'query_readonly', level: isWrite ? 'yellow' : 'green', detail: sql.slice(0, 200), rows: Array.isArray(data) ? data.length : 0 })
    res.json({ data: redacted })
  } catch (err) {
    logOp({ action: 'query_readonly', level: 'green', error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── Git operations ───────────────────────────────────────────────────
const REPO_DIR = process.env.REPO_DIR || path.join(os.homedir(), 'Nimbus-Chat')

// ── Path resolution + allowlist for out-of-repo file access ──────────
// By default only files inside REPO_DIR are reachable. Set EXTRA_WRITE_PATHS
// (comma-separated absolute paths) in vps/.env to allow specific dirs/files
// outside the repo — e.g. EXTRA_WRITE_PATHS=/home/curwe/.env,/home/curwe/config
const EXTRA_WRITE_PATHS = (process.env.EXTRA_WRITE_PATHS || '')
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => path.resolve(p))

// True when `target` is exactly `base` or lives inside `base` (no prefix-collision bug).
const isWithin = (base, target) => target === base || target.startsWith(base + path.sep)

// Resolve a user-supplied path for WRITING — relative → repo root, absolute must
// be in the repo or the EXTRA_WRITE_PATHS allowlist. Returns { ok, absPath }.
const resolveAllowedPath = (inputPath) => {
  if (!inputPath || typeof inputPath !== 'string') return { ok: false, error: 'Missing filePath' }
  const absPath = path.isAbsolute(inputPath) ? path.resolve(inputPath) : path.resolve(REPO_DIR, inputPath)
  if (isWithin(REPO_DIR, absPath)) return { ok: true, absPath, outsideRepo: false }
  for (const allowed of EXTRA_WRITE_PATHS) {
    if (absPath === allowed || isWithin(allowed, absPath)) return { ok: true, absPath, outsideRepo: true }
  }
  return { ok: false, error: 'Path outside repo (not in EXTRA_WRITE_PATHS allowlist)' }
}

// Resolve a path for READING — free (anywhere on the box) so 小机 can debug
// without a whitelist. Output is still secret-redacted before it leaves here.
// Set READ_STRICT=1 in vps/.env to fall back to the write allowlist for reads.
const READ_STRICT = ['1', 'true', 'yes'].includes((process.env.READ_STRICT || '').toLowerCase())
const resolveReadPath = (inputPath) => {
  if (READ_STRICT) return resolveAllowedPath(inputPath)
  if (!inputPath || typeof inputPath !== 'string') return { ok: false, error: 'Missing filePath' }
  const absPath = path.isAbsolute(inputPath) ? path.resolve(inputPath) : path.resolve(REPO_DIR, inputPath)
  return { ok: true, absPath }
}

// ── Self-guardrail lock ──────────────────────────────────────────────
// The files that define 小机's OWN limits. Writing them must ALWAYS go through
// 主人 approval (or be refused), even in loose mode — otherwise 小机 could edit
// away its own restrictions and self-escalate. Reading them stays free.
// Only .env stays locked (it holds the real secrets + master switches). 小机
// may freely edit its own code, including autonomousWake.js, per owner request.
const PROTECTED_PATHS = [
  path.join(__dirname, '.env'),
]
const isProtectedPath = (absPath) => PROTECTED_PATHS.some((p) => p === absPath)
// Best-effort: does a shell command write to the locked .env? (basename + a
// write op, so `cat .env` is fine but `sed -i …/.env` / `echo >> .env` gate.)
const PROTECTED_BASENAMES = /\.env\b/
const touchesProtectedCmd = (cmd) => PROTECTED_BASENAMES.test(cmd)

app.get('/api/git/status', authenticate, (_req, res) => {
  try {
    const status = execSync('git status --short', { cwd: REPO_DIR }).toString()
    const branch = execSync('git branch --show-current', { cwd: REPO_DIR }).toString().trim()
    const lastCommit = execSync('git log -1 --format="%h %s (%ar)"', { cwd: REPO_DIR }).toString().trim()
    logOp({ action: 'git_status', level: 'green' })
    res.json({ branch, lastCommit, changes: status || '(clean)' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/git/log', authenticate, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '20', 10), 100)
  try {
    const log = execSync(`git log -${limit} --format="%H|%h|%s|%an|%ar"`, { cwd: REPO_DIR }).toString()
    const commits = log.trim().split('\n').filter(Boolean).map((line) => {
      const [hash, short, subject, author, ago] = line.split('|')
      return { hash, short, subject, author, ago }
    })
    logOp({ action: 'git_log', level: 'green' })
    res.json(commits)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── File operations ──────────────────────────────────────────────────
app.post('/api/file/read', authenticate, (req, res) => {
  const { filePath } = req.body
  if (!filePath) return res.status(400).json({ error: 'Missing filePath' })
  const resolved = resolveReadPath(filePath)
  if (!resolved.ok) return res.status(403).json({ error: resolved.error })
  const absPath = resolved.absPath
  try {
    const content = fs.readFileSync(absPath, 'utf8')
    logOp({ action: 'file_read', level: 'green', detail: filePath })
    res.json({ content: redactText(content), size: content.length })
  } catch (err) {
    res.status(404).json({ error: err.message })
  }
})

app.post('/api/file/write', authenticate, (req, res) => {
  const { filePath, content } = req.body
  if (!filePath || content === undefined) return res.status(400).json({ error: 'Missing filePath or content' })
  const resolved = resolveAllowedPath(filePath)
  if (!resolved.ok) return res.status(403).json({ error: resolved.error })

  const pending = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    action: 'file_write',
    level: resolved.outsideRepo ? 'red' : 'yellow',
    detail: `Write ${resolved.absPath} (${content.length} bytes)${resolved.outsideRepo ? ' [outside repo]' : ''}`,
    payload: { filePath, content, absPath: resolved.absPath },
    status: 'pending',
    approvals: { user: false },
    created: new Date().toISOString()
  }
  pendingOps.push(pending)
  savePending()
  logOp({ action: 'file_write', level: 'yellow', status: 'pending_approval', detail: filePath })
  res.json({ pending: true, id: pending.id, message: '文件写入需要审批' })
})

// ── Pending operations / Approval ────────────────────────────────────
app.get('/api/ops/pending', authenticate, (_req, res) => {
  if (expireStalePending()) savePending()
  res.json(pendingOps.filter((op) => op.status === 'pending'))
})

// Resolved history (executed / rejected / failed / expired), newest first.
app.get('/api/ops/history', authenticate, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 200)
  const resolved = pendingOps.filter((op) => isResolvedStatus(op.status))
  res.json(resolved.slice(-limit).reverse())
})

// One-click clear of all resolved records (keeps still-pending ones).
app.post('/api/ops/clear', authenticate, (req, res) => {
  const before = pendingOps.length
  // Default: clear only resolved. { all: true } wipes EVERYTHING including
  // stuck pending ops (in-memory too, so the running process won't rewrite
  // them back to disk — the reason rm-ing the file alone never stuck).
  if (req.body?.all === true) {
    pendingOps = []
  } else {
    pendingOps = pendingOps.filter((op) => op.status === 'pending')
  }
  savePending()
  const removed = before - pendingOps.length
  logOp({ action: 'ops_clear', level: 'green', detail: `cleared ${removed} ops${req.body?.all ? ' (all)' : ''}` })
  res.json({ ok: true, removed, remaining: pendingOps.length })
})

app.post('/api/ops/approve', authenticate, async (req, res) => {
  const { id, approver } = req.body
  if (!id || !approver) return res.status(400).json({ error: 'Missing id or approver' })
  if (!['user', 'wren'].includes(approver)) return res.status(400).json({ error: 'approver must be user or wren' })

  const op = pendingOps.find((o) => o.id === id)
  if (!op) return res.status(404).json({ error: 'Operation not found' })
  if (op.status !== 'pending') return res.status(400).json({ error: `Already ${op.status}` })

  op.approvals[approver] = true

  // Single-approval: 主人 (the user) is the only required signer. (The old
  // dual-sign `user && wren` gate could never fire — nothing ever set wren=true,
  // so approved ops got stuck forever. wren is kept in the shape for back-compat
  // but no longer gates execution.)
  if (op.approvals.user) {
    op.status = 'approved'
    await executeApprovedOp(op)
  }

  prunePending()
  savePending()
  logOp({ action: 'approve', level: 'green', detail: `${approver} approved ${id}`, opStatus: op.status })
  res.json(op)
})

app.post('/api/ops/reject', authenticate, (req, res) => {
  const { id, reason } = req.body
  const op = pendingOps.find((o) => o.id === id)
  if (!op) return res.status(404).json({ error: 'Operation not found' })
  op.status = 'rejected'
  op.rejectReason = reason || ''
  prunePending()
  savePending()
  logOp({ action: 'reject', level: 'green', detail: `rejected ${id}: ${reason}` })
  res.json(op)
})

// ── Execute approved operation ───────────────────────────────────────
const executeApprovedOp = async (op) => {
  try {
    switch (op.action) {
      case 'file_write': {
        const { filePath, content, absPath: storedAbs } = op.payload
        // Re-resolve + re-check the allowlist at execution time (defence in depth)
        const resolved = storedAbs && resolveAllowedPath(storedAbs).ok
          ? { ok: true, absPath: storedAbs }
          : resolveAllowedPath(filePath)
        if (!resolved.ok) throw new Error(resolved.error)
        fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true })
        fs.writeFileSync(resolved.absPath, content, 'utf8')
        op.result = `written: ${resolved.absPath}`
        break
      }
      case 'db_write': {
        // Run the approved (destructive) SQL via the same service-role exec_sql
        // RPC the read path uses. Only reachable after 主人 approval (red gate).
        const sql = op.payload?.sql || op.detail
        if (!sql) throw new Error('no sql on op')
        const resp = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/exec_sql`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': process.env.SUPABASE_SERVICE_ROLE_KEY,
            'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({ query: sql }),
        })
        const text = await resp.text()
        if (!resp.ok) throw new Error(`db exec ${resp.status}: ${text.slice(0, 200)}`)
        let data; try { data = JSON.parse(text) } catch { data = text }
        op.result = redactText(Array.isArray(data) ? `ok (${data.length} rows)` : (typeof data === 'string' ? data.slice(0, 2000) : JSON.stringify(data).slice(0, 2000)))
        break
      }
      case 'git_push': {
        execSync('git push', { cwd: REPO_DIR })
        op.result = 'pushed'
        break
      }
      case 'exec_write': {
        // Actually RUN the approved command (previously it was only marked
        // 'approved_for_execution' and never executed → approvals hung).
        const { command, timeout_ms } = op.payload || {}
        const timeout = Math.min(120000, Math.max(3000, timeout_ms || 30000))
        try {
          const stdout = execSync(command, { timeout, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8', cwd: REPO_DIR, shell: '/bin/bash' })
          op.result = redactText(stdout.slice(0, 20000)) || '(no output)'
          op.exit_code = 0
        } catch (err) {
          op.result = redactText(((err.stdout || '') + (err.stderr || err.message || '')).slice(0, 20000))
          op.exit_code = err.killed ? 124 : (err.status || 1)
        }
        break
      }
      case 'exec_write_async': {
        // Launch as a detached background job (survives a restart, non-blocking).
        const { command } = op.payload || {}
        const job = spawnDetachedJob(command)
        op.result = `background job started: ${job.id} (pid ${job.pid})`
        op.job_id = job.id
        break
      }
      default:
        op.result = 'unknown action'
    }
    op.status = 'executed'
    logOp({ action: op.action, level: op.level, status: 'executed', detail: op.detail })
  } catch (err) {
    op.status = 'failed'
    op.error = err.message
    logOp({ action: op.action, level: op.level, status: 'failed', error: err.message })
  }
  savePending()
}

const backgroundChat = mountBackgroundChat(app, {
  authenticate,
  stateFile: path.join(__dirname, 'background-chat', 'jobs.json'),
})

require('./browserRoutes').mountBrowserRoutes(app, { authenticate, logOp })

require('./mcpRoutes').mountMcpRoutes(app, { authenticate, logOp, redactText })

// Approval cleanup replaces the array. Read it at request time.
const { spawnDetachedJob, asyncTasks, saveDetached, detachedTasks } = require('./execRoutes').mountExecRoutes(app, {
  authenticate, logOp, redactText, REPO_DIR, touchesProtectedCmd, getPendingOps: () => pendingOps, savePending,
})

require('./curweRoutes').mountCurweRoutes(app, { authenticate, logOp, redactText })

// ══ Service Restart ═══════════════════════════════════════════════════
// Restarting the pm2 app that serves THIS request kills the process mid-response,
// so a plain `pm2 restart` via /api/exec never returns JSON — the reverse proxy
// hands back an HTML 502 instead. Fix: acknowledge with JSON first, flush it, then
// fire the restart in a DETACHED child that survives this process being replaced.
const PM2_APP_NAME = process.env.PM2_APP_NAME || 'nimbus-api'

app.post('/api/service/restart', authenticate, (req, res) => {
  // Sanitize: pm2 app names are simple tokens; strip anything that could inject shell.
  const rawName = (req.body?.name || PM2_APP_NAME).toString()
  const appName = rawName.replace(/[^\w.@-]/g, '')
  if (!appName) return res.status(400).json({ ok: false, error: 'Invalid app name' })
  return sendServiceRestart(res, appName)
})

function sendServiceRestart(res, appName) {
  // In-process async tasks die with us; detached ones survive. Warn the caller.
  let runningInProc = 0
  for (const [, t] of asyncTasks) if (t.status === 'running') runningInProc++

  if (!/^[A-Za-z0-9_][\w.@-]*$/.test(appName)) {
    res.status(400).json({ error: '无效的服务名称。' })
    return false
  }

  logOp({ action: 'service_restart', level: 'red', status: 'triggered', detail: `pm2 restart ${appName}${runningInProc ? ` (中断 ${runningInProc} 个进程内任务)` : ''}` })

  // Respond BEFORE restarting so the client actually receives JSON.
  res.json({
    ok: true,
    message: `正在重启 ${appName}…`,
    app: appName,
    interrupted_tasks: runningInProc,
    warning: runningInProc > 0 ? `有 ${runningInProc} 个进程内后台任务会被中断（detached 任务不受影响）` : undefined,
  })

  // Give the response time to flush, then restart detached + unref'd so it
  // keeps running (and pm2's daemon completes the restart) after we're killed.
  setTimeout(() => {
    try {
      const child = spawn('pm2', ['restart', appName, '--update-env'], {
        detached: true,
        stdio: 'ignore',
        cwd: REPO_DIR,
      })
      child.once('error', (err) => logOp({ action: 'service_restart', level: 'red', status: 'failed', error: err.message }))
      child.unref()
    } catch (err) {
      logOp({ action: 'service_restart', level: 'red', status: 'failed', error: err.message })
    }
  }, 300)
  return true
}

require('./sandboxRoutes').mountSandboxRoutes(app, { authenticate, logOp })

require('./wakeRoutes').mountWakeRoutes(app, { authenticate, logOp })

require('./schedulesRoutes').mountSchedulesRoutes(app, { authenticate, logOp })

const { webpush } = require('./notificationRoutes').mountNotificationRoutes(app, { authenticate, logOp, redactText })

require('./journalRoutes').mountJournalRoutes(app, { authenticate, logOp })

require('./codeRoutes').mountCodeRoutes(app, { authenticate, logOp, redactText, REPO_DIR, resolveAllowedPath, resolveReadPath, isProtectedPath })

require('./voiceRoutes').mountVoiceRoutes(app, { authenticate, logOp, redactText })

// ── JSON-only fallthrough: unknown route → JSON 404 ──────────────────
app.use((req, res) => {
  res.status(404).json({ ok: false, error: 'Not found', path: req.path })
})

// ── Global error handler: ALWAYS JSON, never an HTML stack page ───────
// (This is the general fix for the "returns HTML not JSON" class of bugs —
//  malformed JSON bodies, thrown errors in handlers, etc. all reply JSON.)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const msg = err?.type === 'entity.parse.failed' ? 'Invalid JSON body' : (err?.message || 'Internal error')
  try { logOp({ action: 'error', level: 'red', detail: `${req.method} ${req.path}`, error: String(msg).slice(0, 200) }) } catch {}
  res.status(err?.status || err?.statusCode || 500).json({ ok: false, error: msg })
})

// ── Graceful shutdown: flush state before pm2 replaces us ────────────
let shuttingDown = false
const shutdown = (sig) => {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[shutdown] 收到 ${sig}，落盘状态后退出`)
  try { savePending() } catch {}
  try { saveOpsLog() } catch {}
  try { saveDetached() } catch {}
  // In-process async tasks die with us; detached tasks keep running.
  setTimeout(() => process.exit(0), 200)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('uncaughtException', (err) => {
  console.error('[uncaught]', err)
  try { logOp({ action: 'error', level: 'red', error: `uncaught: ${String(err?.message || err).slice(0, 200)}` }) } catch {}
})
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason)
})

// ════════════════════════════════════════════════════════════════════════
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Nimbus API running on port ${PORT}`)
  backgroundChat?.resume()
  console.log('[wake-cron] 定时唤醒已启动 (每 10 分钟)')
  if (detachedTasks.some((t) => t.status === 'running')) {
    console.log(`[async] ${detachedTasks.filter((t) => t.status === 'running').length} 个 detached 任务在重启后仍在运行`)
  }
  if (webpush) console.log('[web-push] Push notifications enabled')
})
