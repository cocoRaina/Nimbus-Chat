const { execSync, exec, spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

function mountExecRoutes(app, {
  authenticate, logOp, redactText, REPO_DIR, touchesProtectedCmd, getPendingOps, savePending,
}) {
  // ══ Shell Exec ═══════════════════════════════════════════════════════

  const WRITE_CMD_PATTERNS = [
    /\bsed\s+-i\b/, /\bsed\b.*\bi\b/,
    /\brm\s/, /\bunlink\s/,
    /\bmv\s/, /\bcp\s/,
    /\btee\s/, /\bdd\s/,
    /\bmkdir\s/, /\brmdir\s/,
    /\bchmod\s/, /\bchown\s/,
    /\bln\s/,
    /\bnpm\s+(install|uninstall|update|ci)\b/,
    /\bpip\s+install\b/,
    /\bapt\s+(install|remove|purge)\b/,
    /\bgit\s+(push|reset|checkout|merge|rebase|commit|add|rm)\b/,
    /\bpm2\s+(delete|stop|kill)\b/,
    /\bkill\b/, /\bkillall\b/, /\bpkill\b/,
    /\bsystemctl\s+(start|stop|restart|enable|disable)\b/,
    /\bcrontab\b/,
    // curl that sends a body / uploads / uses a write method — but NOT plain GETs
    // like `curl localhost` or `curl https://api/...` (read-only, must stay allowed).
    /\bcurl\b.*?(-X\s*(PUT|POST|DELETE|PATCH)\b|--request\s+(PUT|POST|DELETE|PATCH)\b|(?:^|\s)(?:-d|--data(?:-\w+)?|-F|--form|-T|--upload-file)(?:[=\s@]))/i,
  ]
  const REDIRECT_PATTERN = /[^2]?>(?!&)/
  const PIPE_WRITE_PATTERN = /\|\s*(tee|dd|xargs\s+(rm|mv|cp))\b/

  const isWriteCommand = (cmd) => {
    const normalized = cmd.trim()
    if (REDIRECT_PATTERN.test(normalized)) return true
    if (PIPE_WRITE_PATTERN.test(normalized)) return true
    return WRITE_CMD_PATTERNS.some((p) => p.test(normalized))
  }

  // Only the genuinely destructive commands still need 主人 approval. Everyday
  // writes (mkdir/touch/cp/mv/sed -i/tee/npm|pip|apt install/git commit·add…)
  // run freely so 小机 can debug without asking every step. Flip back to gating
  // ALL writes with EXEC_STRICT_APPROVAL=1 in vps/.env.
  const EXEC_STRICT_APPROVAL = ['1', 'true', 'yes'].includes((process.env.EXEC_STRICT_APPROVAL || '').toLowerCase())
  // Full trust: nothing needs approval EXCEPT writes to 小机's own guardrail
  // files. Set EXEC_NO_APPROVAL=1 in vps/.env when you'd rather never tap approve
  // (each approval also costs a re-run/tokens). You own the box; curwe is
  // separate. Overrides strict/danger modes below.
  const EXEC_NO_APPROVAL = ['1', 'true', 'yes'].includes((process.env.EXEC_NO_APPROVAL || '').toLowerCase())
  const DANGEROUS_CMD_PATTERNS = [
    /\brm\s+-\S*[rf]/i,                        // rm with a -r / -f flag (recursive/force)
    /\brm\s+(?:-\S+\s+)*\//,                   // rm targeting an absolute path
    /\brmdir\b/, /\bshred\b/, /\btruncate\b/,
    /\bdd\b/, /\bmkfs\S*/, /\bfdisk\b/, /\bwipefs\b/,
    /\b(shutdown|reboot|halt|poweroff|init\s+0|init\s+6)\b/,
    /\b(kill|killall|pkill)\b/,
    /\bsystemctl\s+(stop|disable|mask)\b/,
    /\bpm2\s+(delete|kill)\b/,
    /\bchmod\s+-R\b/, /\bchown\s+-R\b/, /\bchmod\s+0?777\b/,
    /\b(apt|apt-get|yum|dnf|pacman)\s+(remove|purge|autoremove|-R)\b/,
    /\bnpm\s+uninstall\b/, /\bpip\s+uninstall\b/,
    /\bgit\s+(push|reset\s+--hard|clean\s+-\w*f|checkout\s+--?\s*\.|checkout\s+\.)/,
    /\bgit\s+branch\s+-D\b/,
    /\bdrop(db)?\b/i, /\bmkswap\b/, /\bcrontab\s+-r\b/,
    />\s*\/(etc|boot|dev|sys|usr|bin|sbin|lib|var\/lib)\b/,   // redirect into system dirs
    /\b(mv|cp)\b[^|]*\s\/(etc|boot|usr|bin|sbin|lib)\b/,       // clobber system dirs
  ]
  // Whether a command needs approval: strict mode = any write; otherwise = only
  // the dangerous ones above.
  const needsExecApproval = (cmd) => {
    const c = cmd.trim()
    // Writing a guardrail file always needs approval, in EVERY mode.
    if (isWriteCommand(c) && touchesProtectedCmd(c)) return true
    if (EXEC_NO_APPROVAL) return false                     // full trust
    if (EXEC_STRICT_APPROVAL) return isWriteCommand(c)     // gate all writes
    return DANGEROUS_CMD_PATTERNS.some((p) => p.test(c))   // default: gate dangerous only
  }

  app.post('/api/exec', authenticate, (req, res) => {
    const { command, timeout_ms, approval_id } = req.body
    if (!command) return res.status(400).json({ ok: false, error: 'Missing command' })

    if (needsExecApproval(command) && !approval_id) {
      const pending = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        action: 'exec_write',
        level: 'yellow',
        detail: command.slice(0, 500),
        payload: { command, timeout_ms },
        status: 'pending',
        approvals: { user: false },
        created: new Date().toISOString(),
      }
      getPendingOps().push(pending)
      savePending()
      logOp({ action: 'exec_write', level: 'yellow', status: 'pending_approval', detail: command.slice(0, 120) })
      return res.json({ ok: false, needs_approval: true, id: pending.id, command: command.slice(0, 500), message: '写操作需要主人批准' })
    }

    if (approval_id) {
      const op = getPendingOps().find((o) => o.id === approval_id)
      if (!op) return res.status(400).json({ ok: false, error: '审批记录不存在' })
      if (op.status !== 'approved') return res.status(403).json({ ok: false, error: `审批状态: ${op.status}，需要主人批准后才能执行` })
      if (op.payload?.command !== command) return res.status(403).json({ ok: false, error: '命令与审批记录不匹配' })
    }

    const timeout = Math.min(120000, Math.max(3000, timeout_ms || 30000))
    const start = Date.now()
    try {
      const stdout = execSync(command, {
        timeout,
        maxBuffer: 2 * 1024 * 1024,
        encoding: 'utf8',
        cwd: REPO_DIR,
        shell: '/bin/bash',
      })
      logOp({ action: 'exec', level: 'yellow', detail: command.slice(0, 120), result: 'ok' })
      res.json({ ok: true, stdout: redactText(stdout.slice(0, 50000)), stderr: '', exit_code: 0, duration_ms: Date.now() - start })
    } catch (err) {
      const duration_ms = Date.now() - start
      logOp({ action: 'exec', level: 'yellow', detail: command.slice(0, 120), result: err.killed ? 'timeout' : 'error' })
      res.json({
        ok: true,
        stdout: redactText((err.stdout || '').slice(0, 50000)),
        stderr: redactText((err.stderr || err.message || '').slice(0, 50000)),
        exit_code: err.killed ? 124 : (err.status || 1),
        duration_ms,
      })
    }
  })

  // ══ Async Exec（后台长任务）═══════════════════════════════════════════
  // Two flavours:
  //  · in-process (default): child of nimbus-api, output streamed to memory,
  //    capped at ASYNC_MAX_MS. Dies if the service restarts/crashes.
  //  · detached (detach:true): spawned with its own session, output to a log
  //    file, tracked by PID on disk. SURVIVES a service restart — use for
  //    long jobs (builds, curwe jobs, anything that must not be interrupted).
  const ASYNC_MAX_MS = parseInt(process.env.ASYNC_MAX_MS || String(10 * 60 * 1000), 10) // 10min
  const ASYNC_RETAIN_MS = parseInt(process.env.ASYNC_RETAIN_MS || String(30 * 60 * 1000), 10) // 30min
  const asyncTasks = new Map()

  const TASK_LOG_DIR = path.join(__dirname, 'task-logs')
  const DETACHED_PATH = path.join(__dirname, 'detached-tasks.json')
  let detachedTasks = []
  try {
    if (fs.existsSync(DETACHED_PATH)) detachedTasks = JSON.parse(fs.readFileSync(DETACHED_PATH, 'utf8'))
  } catch {}
  const saveDetached = () => {
    try { fs.writeFileSync(DETACHED_PATH, JSON.stringify(detachedTasks.slice(-100), null, 2)) } catch {}
  }
  const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
  // Reconcile on boot: a detached task whose PID is gone finished while we were down.
  const reconcileDetached = () => {
    let changed = false
    for (const t of detachedTasks) {
      if (t.status === 'running' && !pidAlive(t.pid)) {
        t.status = 'done'
        t.finished = t.finished || new Date().toISOString()
        changed = true
      }
    }
    if (changed) saveDetached()
  }
  reconcileDetached()

  // Spawn a command as a detached background job: own process group, output to a
  // log file, tracked by PID in detached-tasks.json. Survives a service restart.
  // Throws if the log file can't be opened. Used by /api/exec/async (detach:true)
  // and by executeApprovedOp for approved exec_write_async ops.
  const spawnDetachedJob = (command) => {
    fs.mkdirSync(TASK_LOG_DIR, { recursive: true })
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    const logFile = path.join(TASK_LOG_DIR, `${id}.log`)
    const out = fs.openSync(logFile, 'a')
    const child = spawn('bash', ['-lc', command], {
      cwd: REPO_DIR,
      detached: true,
      stdio: ['ignore', out, out],
    })
    child.unref()
    try { fs.closeSync(out) } catch {}
    const rec = {
      id, command, pid: child.pid, logFile,
      status: 'running', detached: true,
      started: new Date().toISOString(), finished: null,
    }
    detachedTasks.push(rec)
    saveDetached()
    logOp({ action: 'exec_async', level: 'yellow', detail: `[${id}] detached (pid ${child.pid}): ${command.slice(0, 80)}` })
    return rec
  }

  app.post('/api/exec/async', authenticate, (req, res) => {
    const { command, timeout_ms, approval_id } = req.body
    if (!command) return res.status(400).json({ ok: false, error: 'Missing command' })

    if (needsExecApproval(command) && !approval_id) {
      const pending = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        action: 'exec_write_async',
        level: 'yellow',
        detail: command.slice(0, 500),
        payload: { command, timeout_ms },
        status: 'pending',
        approvals: { user: false },
        created: new Date().toISOString(),
      }
      getPendingOps().push(pending)
      savePending()
      logOp({ action: 'exec_write_async', level: 'yellow', status: 'pending_approval', detail: command.slice(0, 120) })
      return res.json({ ok: false, needs_approval: true, id: pending.id, command: command.slice(0, 500), message: '写操作需要主人批准' })
    }

    if (approval_id) {
      const op = getPendingOps().find((o) => o.id === approval_id)
      if (!op) return res.status(400).json({ ok: false, error: '审批记录不存在' })
      if (op.status !== 'approved') return res.status(403).json({ ok: false, error: `审批状态: ${op.status}，需要主人批准后才能执行` })
      if (op.payload?.command !== command) return res.status(403).json({ ok: false, error: '命令与审批记录不匹配' })
    }

    // ── Detached mode: fully independent of nimbus-api's lifecycle ──────
    if (req.body.detach) {
      try {
        const rec = spawnDetachedJob(command)
        return res.json({ ok: true, id: rec.id, pid: rec.pid, detached: true, message: '后台任务已启动（脱离主进程，重启后端也不会中断）' })
      } catch (err) {
        return res.status(500).json({ ok: false, error: `无法启动后台任务: ${err.message}` })
      }
    }

    const timeout = Math.min(ASYNC_MAX_MS, Math.max(5000, timeout_ms || 300000))

    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    const task = {
      id,
      command,
      status: 'running',
      stdout: '',
      stderr: '',
      exit_code: null,
      started: new Date().toISOString(),
      finished: null,
    }
    asyncTasks.set(id, task)

    const child = exec(command, {
      maxBuffer: 4 * 1024 * 1024,
      cwd: REPO_DIR,
      shell: '/bin/bash',
      timeout,
    })
    task._child = child

    child.stdout?.on('data', (d) => { task.stdout += d; if (task.stdout.length > 200000) task.stdout = task.stdout.slice(-100000) })
    child.stderr?.on('data', (d) => { task.stderr += d; if (task.stderr.length > 200000) task.stderr = task.stderr.slice(-100000) })
    child.on('close', (code, signal) => {
      task.status = signal === 'SIGTERM' || signal === 'SIGKILL' ? 'killed' : code === 0 ? 'done' : 'error'
      task.exit_code = code
      task.finished = new Date().toISOString()
      delete task._child
      logOp({ action: 'exec_async', level: 'yellow', detail: `[${id}] ${command.slice(0, 80)} → ${task.status}` })
      setTimeout(() => asyncTasks.delete(id), ASYNC_RETAIN_MS)
    })

    logOp({ action: 'exec_async', level: 'yellow', detail: `[${id}] started: ${command.slice(0, 80)}` })
    res.json({ ok: true, id, message: '后台任务已启动' })
  })

  app.get('/api/exec/status/:id', authenticate, (req, res) => {
    const task = asyncTasks.get(req.params.id)
    if (task) {
      const { _child, ...safe } = task
      safe.stdout_tail = redactText(safe.stdout.slice(-8000))
      safe.stderr_tail = redactText(safe.stderr.slice(-4000))
      delete safe.stdout
      delete safe.stderr
      return res.json(safe)
    }
    // Detached task: liveness is the PID, output is the log file.
    const det = detachedTasks.find((t) => t.id === req.params.id)
    if (det) {
      const alive = pidAlive(det.pid)
      if (!alive && det.status === 'running') {
        det.status = 'done'
        det.finished = det.finished || new Date().toISOString()
        saveDetached()
      }
      let tail = ''
      try { tail = fs.readFileSync(det.logFile, 'utf8').slice(-8000) } catch {}
      return res.json({ ...det, running: alive, stdout_tail: redactText(tail) })
    }
    return res.status(404).json({ error: 'Task not found or expired' })
  })

  app.post('/api/exec/kill/:id', authenticate, (req, res) => {
    const task = asyncTasks.get(req.params.id)
    if (task) {
      if (task.status !== 'running') return res.json({ ok: true, message: `Already ${task.status}` })
      task._child?.kill('SIGTERM')
      setTimeout(() => { if (task.status === 'running') task._child?.kill('SIGKILL') }, 5000)
      return res.json({ ok: true, message: '终止信号已发送' })
    }
    const det = detachedTasks.find((t) => t.id === req.params.id)
    if (det) {
      if (det.status !== 'running' || !pidAlive(det.pid)) {
        det.status = 'done'; det.finished = det.finished || new Date().toISOString(); saveDetached()
        return res.json({ ok: true, message: `Already ${det.status}` })
      }
      try { process.kill(det.pid, 'SIGTERM') } catch {}
      setTimeout(() => { if (pidAlive(det.pid)) { try { process.kill(det.pid, 'SIGKILL') } catch {} } }, 5000)
      return res.json({ ok: true, message: '终止信号已发送' })
    }
    return res.status(404).json({ error: 'Task not found' })
  })

  app.get('/api/exec/list', authenticate, (_req, res) => {
    const list = []
    for (const [, task] of asyncTasks) {
      const { _child, stdout, stderr, ...safe } = task
      safe.stdout_len = stdout.length
      safe.stderr_len = stderr.length
      list.push(safe)
    }
    for (const det of detachedTasks) {
      if (det.status === 'running' && !pidAlive(det.pid)) { det.status = 'done'; det.finished = det.finished || new Date().toISOString() }
      list.push({ id: det.id, command: det.command, status: det.status, detached: true, pid: det.pid, started: det.started, finished: det.finished })
    }
    res.json(list)
  })

  return { spawnDetachedJob, asyncTasks, saveDetached, detachedTasks }
}

module.exports = { mountExecRoutes }
