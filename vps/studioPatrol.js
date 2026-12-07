const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { statfs, readFile, writeFile, rename, mkdir } = require('node:fs/promises')
const { dirname } = require('node:path')
const { totalmem, freemem, loadavg } = require('node:os')

const run = promisify(execFile)
const PERIOD_MS = 15 * 60_000
const EXPECTED_SERVICES = ['nimbus-api']

async function serviceStates() {
  const { stdout } = await run('pm2', ['jlist'], { timeout: 4000, maxBuffer: 2 * 1024 * 1024 })
  const rows = JSON.parse(stdout)
  return EXPECTED_SERVICES.map((name) => {
    const status = rows.find((row) => row.name === name)?.pm2_env?.status
    return { name, online: status === 'online' }
  })
}

function createPatrol(file) {
  let active
  async function latest() {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }
  function inspect() {
    if (active) return active
    active = (async () => {
      const [disk, services] = await Promise.allSettled([statfs('/'), serviceStates()])
      const fs = disk.status === 'fulfilled' ? disk.value : null
      const report = {
        checkedAt: new Date().toISOString(),
        memoryUsed: Math.round((1 - freemem() / totalmem()) * 100),
        diskUsed: fs?.blocks ? Math.round((1 - fs.bavail / fs.blocks) * 100) : null,
        load1: Math.round(loadavg()[0] * 100) / 100,
        services: services.status === 'fulfilled' ? services.value : null,
      }
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = file + '.tmp'
      await writeFile(tmp, JSON.stringify(report), { mode: 0o600 })
      await rename(tmp, file)
      return report
    })().finally(() => { active = undefined })
    return active
  }
  const sample = () => void inspect().catch(() => console.error('Studio VPS 巡检保存失败。'))
  sample()
  setInterval(sample, PERIOD_MS).unref()
  return { latest }
}

module.exports = { createPatrol }
