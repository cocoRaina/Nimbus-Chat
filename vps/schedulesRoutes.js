const fs = require('fs')
const path = require('path')
const cron = require('node-cron')

function mountSchedulesRoutes(app, { authenticate, logOp }) {
  // ══ Dynamic Scheduling ═══════════════════════════════════════════════
  const SCHEDULES_PATH = path.join(__dirname, 'schedules.json')
  let schedules = []
  try {
    if (fs.existsSync(SCHEDULES_PATH)) {
      schedules = JSON.parse(fs.readFileSync(SCHEDULES_PATH, 'utf8'))
    }
  } catch {}

  const saveSchedules = () => {
    try { fs.writeFileSync(SCHEDULES_PATH, JSON.stringify(schedules, null, 2)) } catch {}
  }

  const scheduledJobs = new Map()

  const startSchedule = (sched) => {
    if (scheduledJobs.has(sched.id)) return
    if (!sched.enabled) return
    try {
      const job = cron.schedule(sched.cron, () => {
        logOp({ action: 'schedule_fire', level: 'green', detail: `[${sched.id}] ${sched.name}: ${sched.task}` })
        sched.lastFired = new Date().toISOString()
        sched.fireCount = (sched.fireCount || 0) + 1
        saveSchedules()
      })
      scheduledJobs.set(sched.id, job)
    } catch {}
  }

  schedules.filter((s) => s.enabled).forEach(startSchedule)

  app.post('/api/schedule/create', authenticate, (req, res) => {
    const { name, cron: cronExpr, task, enabled = true } = req.body
    if (!name || !cronExpr) return res.status(400).json({ error: 'Missing name or cron' })
    if (!cron.validate(cronExpr)) return res.status(400).json({ error: 'Invalid cron expression' })

    const sched = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      cron: cronExpr,
      task: task || '',
      enabled,
      created: new Date().toISOString(),
      lastFired: null,
      fireCount: 0,
    }
    schedules.push(sched)
    saveSchedules()
    if (enabled) startSchedule(sched)
    logOp({ action: 'schedule_create', level: 'yellow', detail: `${name} (${cronExpr})` })
    res.json(sched)
  })

  app.get('/api/schedule/list', authenticate, (_req, res) => {
    res.json(schedules.map((s) => ({ ...s, active: scheduledJobs.has(s.id) })))
  })

  app.post('/api/schedule/delete', authenticate, (req, res) => {
    const { id } = req.body
    const job = scheduledJobs.get(id)
    if (job) { job.stop(); scheduledJobs.delete(id) }
    const idx = schedules.findIndex((s) => s.id === id)
    if (idx < 0) return res.status(404).json({ error: 'Schedule not found' })
    const removed = schedules.splice(idx, 1)[0]
    saveSchedules()
    logOp({ action: 'schedule_delete', level: 'yellow', detail: removed.name })
    res.json({ removed: removed.name })
  })

  app.post('/api/schedule/toggle', authenticate, (req, res) => {
    const { id, enabled } = req.body
    const sched = schedules.find((s) => s.id === id)
    if (!sched) return res.status(404).json({ error: 'Schedule not found' })
    sched.enabled = !!enabled
    if (enabled) {
      startSchedule(sched)
    } else {
      const job = scheduledJobs.get(id)
      if (job) { job.stop(); scheduledJobs.delete(id) }
    }
    saveSchedules()
    res.json(sched)
  })
}

module.exports = { mountSchedulesRoutes }
