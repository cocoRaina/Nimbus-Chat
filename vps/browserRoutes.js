function mountBrowserRoutes(app, { authenticate, logOp }) {
  // ── Headless browser (Puppeteer) ────────────────────────────────────
  let puppeteer
  try { puppeteer = require('puppeteer') } catch {}

  app.post('/api/browser/fetch', authenticate, async (req, res) => {
    if (!puppeteer) return res.status(503).json({ error: 'Puppeteer not installed. Run: cd /home/Nimbus-Chat/vps && npm install puppeteer' })

    const { url, extractText = true, screenshot = false, waitFor, timeout = 15000 } = req.body
    if (!url) return res.status(400).json({ error: 'Missing url' })

    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return res.status(400).json({ error: 'Only http/https URLs allowed' })
    }

    let browser
    try {
      browser = await puppeteer.launch({
        headless: 'new',
        executablePath: '/usr/bin/chromium-browser',
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        timeout: 10000,
      })
      const page = await browser.newPage()
      await page.setViewport({ width: 1280, height: 800 })
      await page.setUserAgent('NimbusBot/1.0')
      await page.goto(url, { waitUntil: 'networkidle2', timeout: Math.min(timeout, 30000) })

      if (waitFor) {
        await page.waitForSelector(waitFor, { timeout: 5000 }).catch(() => {})
      }

      const result = { url: page.url(), title: await page.title() }

      if (extractText) {
        result.text = await page.evaluate(() => {
          const sel = ['script', 'style', 'noscript', 'svg', 'img']
          sel.forEach((s) => document.querySelectorAll(s).forEach((el) => el.remove()))
          return (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000)
        })
      }

      if (screenshot) {
        const buf = await page.screenshot({ type: 'jpeg', quality: 60, fullPage: false })
        result.screenshot = `data:image/jpeg;base64,${buf.toString('base64')}`
      }

      logOp({ action: 'browser_fetch', level: 'green', detail: url })
      res.json(result)
    } catch (err) {
      logOp({ action: 'browser_fetch', level: 'green', error: err.message })
      res.status(500).json({ error: err.message })
    } finally {
      if (browser) await browser.close().catch(() => {})
    }
  })
}

module.exports = { mountBrowserRoutes }
