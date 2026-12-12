function createMaintenanceAuth(env = process.env, makeClient = (...args) => require('@supabase/supabase-js').createClient(...args)) {
  const key = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY
  let client
  try {
    const url = new URL(env.SUPABASE_URL)
    if (key && url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) {
      client = makeClient(url.origin, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: (input, init) => fetch(input, {
          ...init, redirect: 'error', signal: AbortSignal.timeout(6000),
        }) },
      })
    }
  } catch {
    // Keep maintenance endpoints closed if the project's auth configuration is unusable.
  }

  return async (req, res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.headers.authorization ?? '')
    if (!match || match[1].length > 8192) {
      return res.status(401).json({ error: '请重新登录 Nimbus。' })
    }
    if (!client) return res.status(503).json({ error: '维修账号验证暂不可用。' })

    let verified
    try { verified = await client.auth.getUser(match[1]) }
    catch { return res.status(503).json({ error: '暂时无法连接 Nimbus 账号服务。' }) }

    if (verified.error) {
      if ([400, 401, 403, 404, 422].includes(verified.error.status)) {
        return res.status(401).json({ error: 'Nimbus 登录已失效，请重新登录。' })
      }
      return res.status(503).json({ error: '暂时无法连接 Nimbus 账号服务。' })
    }
    const user = verified.data?.user
    if (!user?.id || user.role !== 'authenticated' || user.is_anonymous) {
      return res.status(403).json({ error: '此账号没有维修权限。' })
    }
    req.authMethod = 'jwt'
    req.user = { role: user.role, sub: user.id }
    return next()
  }
}

module.exports = { createMaintenanceAuth }
