const path = require('path')

module.exports.createFilePolicy = function createFilePolicy(REPO_DIR) {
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
  return { resolveAllowedPath, resolveReadPath, isProtectedPath, touchesProtectedCmd }
}
