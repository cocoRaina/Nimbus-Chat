const jwt = require('jsonwebtoken')

// ── Auth middleware ──────────────────────────────────────────────────
const authenticate = (req, res, next) => {
  const apiKey = req.headers['x-api-key']
  const authHeader = req.headers['authorization']

  if (apiKey && apiKey === process.env.NIMBUS_API_KEY) {
    req.authMethod = 'api-key'
    return next()
  }

  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    try {
      const decoded = jwt.verify(token, process.env.SUPABASE_JWT_SECRET, { algorithms: ['HS256'] })
      req.user = decoded
      req.authMethod = 'jwt'
      return next()
    } catch {
      return res.status(401).json({ error: 'Invalid JWT' })
    }
  }

  return res.status(401).json({ error: 'Missing authentication' })
}

// ── Danger level classification ──────────────────────────────────────
const DANGER_LEVELS = {
  green: ['health', 'status', 'logs', 'query_readonly', 'git_status', 'git_log', 'file_read'],
  yellow: ['file_write', 'git_branch', 'git_commit', 'db_insert', 'config_update'],
  red: ['git_push', 'git_merge_pr', 'db_delete', 'db_migrate', 'service_restart', 'file_delete', 'deploy']
}

const getDangerLevel = (action) => {
  if (DANGER_LEVELS.green.includes(action)) return 'green'
  if (DANGER_LEVELS.yellow.includes(action)) return 'yellow'
  if (DANGER_LEVELS.red.includes(action)) return 'red'
  return 'red'
}

// ── Redact sensitive fields from DB results ──────────────────────────
const SENSITIVE_KEYS = ['api_key', 'password', 'secret', 'token', 'service_role', 'anon_key']
const redactRow = (row) => {
  if (!row || typeof row !== 'object') return row
  const out = {}
  for (const [k, v] of Object.entries(row)) {
    if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s))) {
      out[k] = '***REDACTED***'
    } else {
      out[k] = v
    }
  }
  return out
}

// ── Secret redaction for free-form tool output ───────────────────────
// Tool results (exec stdout, file reads, curwe output, code search) flow into
// the chat history, get SAVED to Supabase, and get sent to the LLM relay as
// tool_result blocks. 小机 is the model on that relay, so anything it reads has
// left the box. Mask secret-looking values BEFORE they leave this backend.
// Conservative on purpose (secret-named key=value + well-known token shapes)
// so ordinary output isn't mangled. Defence in depth, not a guarantee.
// Disable with REDACT_TOOL_OUTPUT=0 (e.g. a trusted single-user box).
const REDACT_TOOL_OUTPUT = !['0', 'false', 'no'].includes((process.env.REDACT_TOOL_OUTPUT || '1').toLowerCase())
const SECRET_KEYWORDS = 'API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CREDENTIAL|SERVICE[_-]?ROLE|ANON[_-]?KEY|ACCESS[_-]?KEY|CLIENT[_-]?SECRET|AUTH[_-]?TOKEN'
// KEY=value / KEY: value anywhere (line start OR mid-line, e.g. "... ; TOKEN=abc"),
// keyed on a secret-looking name. Leading boundary is a non-identifier char so we
// don't match inside a larger word. Value ≥6 non-space chars to skip prose.
const RE_ENV_ASSIGN = new RegExp(`(^|[^A-Za-z0-9_])([A-Za-z0-9_.-]*(?:${SECRET_KEYWORDS})[A-Za-z0-9_.-]*[ \\t]*[:=][ \\t]*)(["']?)([^\\s"']{6,})(\\3)`, 'gim')
const RE_JSON_SECRET = new RegExp(`("[A-Za-z0-9_.-]*(?:${SECRET_KEYWORDS})[A-Za-z0-9_.-]*"[ \\t]*:[ \\t]*")([^"]{4,})(")`, 'gi')
const redactText = (input) => {
  if (!REDACT_TOOL_OUTPUT || typeof input !== 'string' || !input) return input
  return input
    .replace(RE_ENV_ASSIGN, '$1$2$3***REDACTED***$5')
    .replace(RE_JSON_SECRET, '$1***REDACTED***$3')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/g, 'Bearer ***REDACTED***')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, 'sk-***REDACTED***')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '***REDACTED_JWT***')
    // GitHub tokens (classic + fine-grained) and AWS access key ids.
    .replace(/\b(gh[posru]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '***REDACTED_GH_TOKEN***')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '***REDACTED_AWS_KEY***')
}

module.exports = { authenticate, getDangerLevel, redactRow, redactText }
