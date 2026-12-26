const fs = require('fs')
const path = require('path')

function mountNotificationRoutes(app, { authenticate, logOp, redactText }) {
  // ══ Notification Queue ═══════════════════════════════════════════════
  const NOTIF_PATH = path.join(__dirname, 'notifications.json')
  let notifications = []
  try {
    if (fs.existsSync(NOTIF_PATH)) {
      notifications = JSON.parse(fs.readFileSync(NOTIF_PATH, 'utf8'))
    }
  } catch {}

  const saveNotifications = () => {
    try { fs.writeFileSync(NOTIF_PATH, JSON.stringify(notifications.slice(-200), null, 2)) } catch {}
  }

  app.post('/api/notify/send', authenticate, (req, res) => {
    const { title, body, priority = 'normal', data } = req.body
    if (!title || !body) return res.status(400).json({ error: 'Missing title or body' })
    const notif = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title,
      body,
      priority,
      data: data || null,
      read: false,
      created: new Date().toISOString(),
    }
    notifications.push(notif)
    saveNotifications()
    logOp({ action: 'notify_send', level: 'green', detail: title })
    // Auto-push to subscribed devices
    if (webpush && pushSubscriptions.length > 0) {
      const payload = JSON.stringify({ title, body, tag: 'nimbus-notify' })
      const expired = []
      pushSubscriptions.forEach((sub) => {
        webpush.sendNotification(sub, payload).catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) expired.push(sub.endpoint)
        })
      })
      if (expired.length) {
        setTimeout(() => {
          pushSubscriptions = pushSubscriptions.filter((s) => !expired.includes(s.endpoint))
          savePushSubs()
        }, 1000)
      }
    }
    res.json(notif)
  })

  app.get('/api/notify/list', authenticate, (req, res) => {
    const unreadOnly = req.query.unread === 'true'
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 200)
    let filtered = unreadOnly ? notifications.filter((n) => !n.read) : notifications
    res.json(filtered.slice(-limit))
  })

  app.post('/api/notify/ack', authenticate, (req, res) => {
    const { id, all } = req.body
    if (all) {
      notifications.forEach((n) => { n.read = true })
    } else if (id) {
      const notif = notifications.find((n) => n.id === id)
      if (notif) notif.read = true
    }
    saveNotifications()
    res.json({ ok: true })
  })

  // ══ Web Push ══════════════════════════════════════════════════════════
  const VAPID_PATH = path.join(__dirname, 'vapid.json')
  const PUSH_SUBS_PATH = path.join(__dirname, 'push_subscriptions.json')
  let vapidKeys = null
  let pushSubscriptions = []

  try {
    if (fs.existsSync(PUSH_SUBS_PATH)) {
      pushSubscriptions = JSON.parse(fs.readFileSync(PUSH_SUBS_PATH, 'utf8'))
    }
  } catch {}

  const savePushSubs = () => {
    try { fs.writeFileSync(PUSH_SUBS_PATH, JSON.stringify(pushSubscriptions, null, 2)) } catch {}
  }

  const initWebPush = () => {
    try {
      const webpush = require('web-push')
      if (fs.existsSync(VAPID_PATH)) {
        vapidKeys = JSON.parse(fs.readFileSync(VAPID_PATH, 'utf8'))
      } else {
        vapidKeys = webpush.generateVAPIDKeys()
        fs.writeFileSync(VAPID_PATH, JSON.stringify(vapidKeys, null, 2))
      }
      const contact = process.env.VAPID_CONTACT || 'mailto:nimbus@localhost'
      webpush.setVapidDetails(contact, vapidKeys.publicKey, vapidKeys.privateKey)
      return webpush
    } catch (err) {
      console.log('[web-push] web-push not installed, push disabled:', err.message)
      return null
    }
  }

  const webpush = initWebPush()

  app.get('/api/push/vapid-public-key', authenticate, (_req, res) => {
    if (!vapidKeys) return res.status(503).json({ error: 'Web Push not configured' })
    res.json({ publicKey: vapidKeys.publicKey })
  })

  app.post('/api/push/subscribe', authenticate, (req, res) => {
    const { subscription } = req.body
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Missing subscription' })
    }
    const exists = pushSubscriptions.some((s) => s.endpoint === subscription.endpoint)
    if (!exists) {
      pushSubscriptions.push(subscription)
      savePushSubs()
    }
    logOp({ action: 'push_subscribe', level: 'green', detail: subscription.endpoint.slice(0, 60) })
    res.json({ ok: true })
  })

  app.post('/api/push/unsubscribe', authenticate, (req, res) => {
    const { endpoint } = req.body
    pushSubscriptions = pushSubscriptions.filter((s) => s.endpoint !== endpoint)
    savePushSubs()
    res.json({ ok: true })
  })

  app.post('/api/push/send', authenticate, (req, res) => {
    if (!webpush) return res.status(503).json({ error: 'web-push not installed' })
    const { title, body, tag, data } = req.body
    if (!title) return res.status(400).json({ error: 'Missing title' })
    const payload = JSON.stringify({ title, body: body || '', tag, data })
    const results = []
    const expired = []
    Promise.all(
      pushSubscriptions.map((sub) =>
        webpush.sendNotification(sub, payload).then(
          () => results.push({ endpoint: sub.endpoint, ok: true }),
          (err) => {
            results.push({ endpoint: sub.endpoint, ok: false, status: err.statusCode })
            if (err.statusCode === 404 || err.statusCode === 410) {
              expired.push(sub.endpoint)
            }
          },
        ),
      ),
    ).then(() => {
      if (expired.length) {
        pushSubscriptions = pushSubscriptions.filter((s) => !expired.includes(s.endpoint))
        savePushSubs()
      }
      logOp({ action: 'push_send', level: 'green', detail: title })
      res.json({ sent: results.length, results })
    })
  })

  // ── Curwe job-finished webhook → phone push ──────────────────────────
  // curwe emits a job_finished event when a background (ws_job) task ends.
  // Point curwe's event hook at:  POST {NIMBUS}/api/curwe/event
  //   header  x-curwe-token: <CURWE_EVENT_TOKEN>   (set the same value in vps/.env)
  // We turn it into a Web Push so a finished background job pops to your phone.
  // No Nimbus API key needed (curwe posts server-to-server) — the shared token is
  // the auth, and the endpoint is fail-closed when the token isn't configured.
  const CURWE_EVENT_TOKEN = process.env.CURWE_EVENT_TOKEN || ''
  const pushToDevices = (title, body, tag, data) => {
    if (!webpush || pushSubscriptions.length === 0) return
    const payload = JSON.stringify({ title, body: body || '', tag: tag || 'curwe', data: data || null })
    const expired = []
    Promise.all(pushSubscriptions.map((sub) =>
      webpush.sendNotification(sub, payload).catch((err) => {
        if (err.statusCode === 404 || err.statusCode === 410) expired.push(sub.endpoint)
      }),
    )).then(() => {
      if (expired.length) {
        pushSubscriptions = pushSubscriptions.filter((s) => !expired.includes(s.endpoint))
        savePushSubs()
      }
    })
  }

  app.post('/api/curwe/event', (req, res) => {
    if (!CURWE_EVENT_TOKEN) return res.status(503).json({ ok: false, error: 'CURWE_EVENT_TOKEN 未配置（在 vps/.env 设一个，并让 curwe 回调时带 x-curwe-token）' })
    const token = req.headers['x-curwe-token'] || req.query.token
    if (token !== CURWE_EVENT_TOKEN) return res.status(401).json({ ok: false, error: 'bad token' })
    const ev = req.body || {}
    const jobId = String(ev.job_id ?? ev.id ?? '')
    const status = String(ev.status ?? ev.event ?? 'job_finished')
    const failed = /fail|error/i.test(status)
    const summary = String(ev.summary ?? ev.result ?? ev.message ?? '').slice(0, 300)
    const title = `curwe 后台任务${failed ? '失败' : '完成'}`
    const body = redactText(`${jobId ? `[${jobId}] ` : ''}${summary || status}`).slice(0, 300)
    const notif = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title, body, priority: failed ? 'high' : 'normal',
      data: { source: 'curwe', job_id: jobId, status }, read: false,
      created: new Date().toISOString(),
    }
    notifications.push(notif)
    saveNotifications()
    pushToDevices(title, body, 'curwe-job', notif.data)
    logOp({ action: 'curwe_event', level: 'green', detail: `${status} ${jobId}`.slice(0, 120) })
    res.json({ ok: true })
  })

  return { webpush }
}

module.exports = { mountNotificationRoutes }
