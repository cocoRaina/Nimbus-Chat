const path = require('path')
const fs = require('fs')
const { execSync } = require('child_process')

module.exports.mountApprovalRoutes = function mountApprovalRoutes(app, {
  authenticate, logOp, redactText, REPO_DIR, resolveAllowedPath, spawnDetachedJob,
}) {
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

  return { getPendingOps: () => pendingOps, savePending }
}
