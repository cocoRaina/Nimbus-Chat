const fs = require('fs')
const path = require('path')

function mountJournalRoutes(app, { authenticate, logOp }) {
  // ══ Work Journal ═══════════════════════════════════════════════════════
  const JOURNAL_PATH = path.join(__dirname, 'journal.json')
  let journal = []
  try {
    if (fs.existsSync(JOURNAL_PATH)) {
      journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8'))
    }
  } catch {}

  const saveJournal = () => {
    try { fs.writeFileSync(JOURNAL_PATH, JSON.stringify(journal.slice(-500), null, 2)) } catch {}
  }

  app.post('/api/journal/write', authenticate, (req, res) => {
    const { type, content, tags } = req.body
    if (!content) return res.status(400).json({ error: 'Missing content' })
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: type || 'note',
      content,
      tags: tags || [],
      created: new Date().toISOString(),
    }
    journal.push(entry)
    saveJournal()
    logOp({ action: 'journal_write', level: 'green', detail: `[${entry.type}] ${content.slice(0, 60)}` })
    res.json(entry)
  })

  app.get('/api/journal/read', authenticate, (req, res) => {
    const { type, tag, limit: lim, search } = req.query
    const limit = Math.min(parseInt(lim || '50', 10), 200)
    let filtered = journal
    if (type) filtered = filtered.filter((e) => e.type === type)
    if (tag) filtered = filtered.filter((e) => e.tags.includes(tag))
    if (search) {
      const q = search.toLowerCase()
      filtered = filtered.filter((e) => e.content.toLowerCase().includes(q))
    }
    res.json(filtered.slice(-limit))
  })
}

module.exports = { mountJournalRoutes }
