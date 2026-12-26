const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const MAX_PENDING = 20
const RETAINED = 150
const pending = (job) => job.status === 'queued' || job.status === 'running'

function createBackgroundChatQueue({ stateFile, execute, reconcile, onError = console.error }) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 })
  let jobs = []
  try { jobs = JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  let active = null

  function save(next) {
    const ordered = [...next].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const keepFinished = new Set(ordered.filter((job) => !pending(job)).slice(-RETAINED).map((job) => job.id))
    const kept = ordered.filter((job) => pending(job) || keepFinished.has(job.id))
    const temp = stateFile + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(kept), { mode: 0o600 })
    fs.renameSync(temp, stateFile)
    jobs = kept
  }

  function replace(id, update) {
    save(jobs.map((job) => job.id === id ? update(job) : job))
  }

  function settle(id, patch) {
    replace(id, ({ payload: _payload, ...job }) => ({
      ...job, ...patch, finishedAt: new Date().toISOString(),
    }))
  }

  function publicJob({ payload: _payload, userId: _userId, ...job }) {
    return active?.id === job.id && job.status === 'running' && active.progress
      ? { ...job, ...active.progress } : job
  }

  async function drain() {
    if (active) return
    // Check crash windows without replaying requests that may have written tools.
    const uncertain = jobs.find((job) => job.status === 'running')
    const task = uncertain ?? jobs.find((job) => job.status === 'queued')
    if (!task) return
    const controller = new AbortController()
    active = { id: task.id, controller, finishing: Boolean(uncertain) }
    const timer = setTimeout(() => controller.abort(new Error('timed_out')), 5 * 60_000)
    try {
      if (uncertain) {
        const recovered = await reconcile(task, controller.signal)
        settle(task.id, recovered
          ? { status: 'done', ...recovered }
          : { status: 'interrupted', error: 'VPS 重启中断了回复。' })
      } else {
        replace(task.id, (item) => ({ ...item, status: 'running' }))
        const result = await execute(task, controller.signal, () => {
          active.finishing = true
          // Once the final database write starts, cancellation must not claim it was stopped.
          clearTimeout(timer)
        }, (progress) => {
          if (active?.id === task.id && !controller.signal.aborted) active.progress = progress
        })
        settle(task.id, { status: 'done', ...result })
      }
    } catch {
      const reason = controller.signal.reason?.message
      const recovered = active.finishing
        ? await reconcile(task, AbortSignal.timeout(8000)).catch(() => null)
        : null
      try {
        settle(task.id, recovered ? { status: 'done', ...recovered } : {
          status: reason === 'cancelled' ? 'cancelled' : reason === 'timed_out' ? 'timed_out' : 'error',
          error: reason === 'timed_out' ? '这轮回复超时了。'
            : reason === 'cancelled' ? '已停止这轮回复。'
            : 'VPS 没能完成这轮回复，请检查模型连接和配置。',
        })
      } catch {
        onError('Background chat state could not be saved')
        // Keep the durable running marker for recovery. Never re-execute it here.
        active = { id: task.id, controller, finishing: true }
        clearTimeout(timer)
        return
      }
    }
    clearTimeout(timer)
    active = null
    setImmediate(() => void drain())
  }

  return {
    resume() { void drain() },
    enqueue(userId, payload) {
      const found = jobs.find((job) => job.id === payload.id)
      if (found) {
        if (found.userId !== userId || found.sessionId !== payload.sessionId) return { code: 409 }
        return { code: 200, job: publicJob(found) }
      }
      if (jobs.filter(pending).length >= MAX_PENDING) return { code: 429 }
      const latest = jobs.reduce((time, job) => Math.max(time, Date.parse(job.createdAt) || 0), 0)
      const job = {
        id: payload.id, replyId: randomUUID(), userId, sessionId: payload.sessionId, status: 'queued',
        batchMessageIds: payload.batchMessageIds ?? [],
        createdAt: new Date(Math.max(Date.now(), latest + 2)).toISOString(), payload,
      }
      save([...jobs, job])
      setImmediate(() => void drain())
      return { code: 202, job: publicJob(job) }
    },
    read(userId, id) {
      const job = jobs.find((item) => item.userId === userId && item.id === id)
      return job ? publicJob(job) : null
    },
    list(userId) { return jobs.filter((job) => job.userId === userId).map(publicJob) },
    cancel(userId, id) {
      const job = jobs.find((item) => item.userId === userId && item.id === id)
      if (!job) return null
      if (job.status === 'queued') settle(id, { status: 'cancelled', error: '已取消排队。' })
      if (active?.id === id && !active.finishing) active.controller.abort(new Error('cancelled'))
      return publicJob(jobs.find((item) => item.id === id))
    },
  }
}

module.exports = { createBackgroundChatQueue }
