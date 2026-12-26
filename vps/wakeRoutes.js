const { createClient } = require('@supabase/supabase-js')
const cron = require('node-cron')
const { runWake } = require('./autonomousWake')

function mountWakeRoutes(app, { authenticate, logOp }) {
  // ══ Wake Status (前端用来显示"沈暮在忙") ══════════════════════════════
  let supa
  app.get('/api/wake-status', authenticate, async (_req, res) => {
    try {
      supa ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data, error } = await supa.from('autonomous_state').select('busy, last_note, mood').eq('id', 1).maybeSingle()
      if (error) throw error
      res.json({ ok: true, busy: data?.busy === true, note: data?.last_note ?? '', mood: data?.mood ?? '' })
    } catch {
      res.status(503).json({ ok: false, error: '唤醒状态暂时不可用' })
    }
  })

  // ══ Autonomous Wake ══════════════════════════════════════════════════
  app.post('/api/autonomous-wake', authenticate, async (req, res) => {
    const force = req.body?.force === true
    try {
      const result = await runWake({ force })
      res.json(result)
    } catch (err) {
      console.error('[wake] 未捕获异常:', err)
      res.status(500).json({ ran: false, error: err.message })
    }
  })

  let wakeRunning = false
  cron.schedule('*/10 * * * *', async () => {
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

  // ══ Sub-model Dispatch ════════════════════════════════════════════════
  app.post('/api/llm/call', authenticate, async (req, res) => {
    const { prompt, model, system, max_tokens = 2000, temperature = 0.7 } = req.body
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' })

    const apiKey = process.env.OPENROUTER_API_KEY
    const baseUrl = process.env.LLM_BASE_URL || 'https://openrouter.ai/api/v1'
    if (!apiKey) return res.status(500).json({ error: 'No API key configured' })

    const messages = []
    if (system) messages.push({ role: 'system', content: system })
    messages.push({ role: 'user', content: prompt })

    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: model || 'google/gemini-2.0-flash-001',
          messages,
          max_tokens,
          temperature,
        }),
      })
      const data = await resp.json()
      if (data.error) {
        logOp({ action: 'llm_call', level: 'yellow', error: data.error.message })
        return res.status(502).json({ error: data.error.message })
      }
      const reply = data.choices?.[0]?.message?.content || ''
      const usage = data.usage || {}
      logOp({ action: 'llm_call', level: 'yellow', detail: `${model || 'default'}: ${prompt.slice(0, 60)}`, tokens: usage.total_tokens })
      res.json({ ok: true, reply, model: data.model, usage })
    } catch (err) {
      logOp({ action: 'llm_call', level: 'yellow', error: err.message })
      res.status(500).json({ error: err.message })
    }
  })
}

module.exports = { mountWakeRoutes }
