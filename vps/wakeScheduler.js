const cron = require('node-cron')
const { runWake } = require('./autonomousWake')

module.exports.startWakeScheduler = function startWakeScheduler() {
  let wakeRunning = false
  return cron.schedule('*/10 * * * *', async () => {
    if (wakeRunning) { console.log('[wake-cron] 上一轮还没跑完，跳过'); return }
    wakeRunning = true
    try {
      const result = await runWake()
      if (result.ran) console.log(`[wake-cron] 跑完: ${result.note}`)
      else console.log(`[wake-cron] 跳过: ${result.skipped || result.error || '?'}`)
    } catch (err) {
      console.error('[wake-cron] 异常:', err)
    } finally {
      wakeRunning = false
    }
  })
}
