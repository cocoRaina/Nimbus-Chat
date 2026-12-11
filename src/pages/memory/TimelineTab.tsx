import { useCallback, useEffect, useMemo, useState } from 'react'
import ConfirmDialog from '../../components/ConfirmDialog'
import { createTimelineEvent, deleteTimelineEvent, listTimelineEvents, updateTimelineEvent } from '../../storage/supabaseSync'
import type { TimelineEvent } from '../../types'
import { PAGE_SIZE, todayDate } from './entryFormat'
import { RefreshButton } from './RefreshButton'

type TimelineDraft = { eventDate: string; title: string; description: string; category: string; importance: number }
const emptyTimelineDraft = (): TimelineDraft => ({ eventDate: todayDate(), title: '', description: '', category: '日常', importance: 3 })
const importanceLabel = (n: number) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n))

export default function TimelineTab() {
  const [items, setItems] = useState<TimelineEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [draft, setDraft] = useState<TimelineDraft>(emptyTimelineDraft())
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [minImportance, setMinImportance] = useState(1)
  const [tlSourceFilter, setTlSourceFilter] = useState<'all' | 'manual' | 'auto'>('all')
  const [page, setPage] = useState(0)
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true); setError(null)
    try { setItems(await listTimelineEvents()) }
    catch (e) { console.warn('加载时间轴失败', e); setError('Load failed') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { setPage(0) }, [search, minImportance, tlSourceFilter])

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const t of items) if (t.category) set.add(t.category)
    return Array.from(set).sort()
  }, [items])

  const tlSourceCounts = useMemo(() => {
    let manual = 0; let auto = 0
    for (const t of items) { if (t.source === 'auto') auto++; else manual++ }
    return { all: items.length, manual, auto }
  }, [items])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter((t) => {
      if (t.importance < minImportance) return false
      if (tlSourceFilter === 'manual' && t.source === 'auto') return false
      if (tlSourceFilter === 'auto' && t.source !== 'auto') return false
      if (!term) return true
      return t.title.toLowerCase().includes(term) || (t.description ?? '').toLowerCase().includes(term) || (t.category ?? '').toLowerCase().includes(term)
    })
  }, [items, search, minImportance, tlSourceFilter])

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE)
  const paginated = useMemo(() => filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), [filtered, page])

  const startEdit = (t: TimelineEvent) => {
    setShowNew(false); setEditingId(t.id)
    setDraft({ eventDate: t.eventDate, title: t.title, description: t.description ?? '', category: t.category, importance: t.importance })
  }
  const cancelEdit = () => { setEditingId(null); setShowNew(false); setDraft(emptyTimelineDraft()) }

  const handleSave = async () => {
    const title = draft.title.trim()
    if (!title) { setError('标题不能为空'); return }
    if (!draft.eventDate) { setError('日期不能为空'); return }
    setSaving(true); setError(null)
    try {
      const payload = { eventDate: draft.eventDate, title, description: draft.description.trim() || null, category: draft.category.trim() || '日常', importance: draft.importance }
      if (editingId !== null) await updateTimelineEvent(editingId, payload)
      else await createTimelineEvent(payload)
      cancelEdit(); await refresh()
    } catch (e) { console.warn('保存时间轴事件失败', e); setError('Save failed') }
    finally { setSaving(false) }
  }

  const handleDelete = (id: number) => { setDeleteConfirmId(id) }
  const confirmDelete = async () => {
    if (deleteConfirmId === null) return
    try {
      await deleteTimelineEvent(deleteConfirmId)
      if (editingId === deleteConfirmId) cancelEdit()
      setDeleteConfirmId(null)
      await refresh()
    } catch (e) { console.warn('删除时间轴事件失败', e); setError('Delete failed') }
  }

  return (
    <>
      <ConfirmDialog
        open={deleteConfirmId !== null}
        title="Delete Event"
        description="Delete? This cannot be undone."
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteConfirmId(null)}
      />

      <p className="memory-vault-hint">时间轴：只记重要里程碑（关系节点、关键决定、重大事件）。重要程度 1-5 星。</p>
      {error ? <p className="memory-vault-error">{error}</p> : null}

      <section className="memory-vault-list">
        <div className="memory-vault-toolbar">
          <div className="toolbar-row1">
            <input className="memory-vault-search" type="search" placeholder="Search title / description / category" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="memory-vault-filter" value={minImportance} onChange={(e) => setMinImportance(Number(e.target.value))}>
              <option value={1}>≥ 1★</option>
              <option value={2}>≥ 2★</option>
              <option value={3}>≥ 3★</option>
              <option value={4}>≥ 4★</option>
              <option value={5}>5★ only</option>
            </select>
            <button type="button" className="btn-add-new" onClick={() => { cancelEdit(); setShowNew(true) }} title="新增事件">＋</button>
            <RefreshButton onRefresh={() => void refresh()} loading={loading} />
          </div>
          <div className="toolbar-row2">
            <div className="source-filter">
              <button type="button" className={tlSourceFilter === 'all' ? 'active' : ''} onClick={() => setTlSourceFilter('all')}>All({tlSourceCounts.all})</button>
              <button type="button" className={tlSourceFilter === 'manual' ? 'active' : ''} onClick={() => setTlSourceFilter('manual')}>Manual({tlSourceCounts.manual})</button>
              <button type="button" className={tlSourceFilter === 'auto' ? 'active' : ''} onClick={() => setTlSourceFilter('auto')}>✨ Auto({tlSourceCounts.auto})</button>
            </div>
          </div>
        </div>

        <datalist id="timeline-category-suggestions">
          {categories.map((c) => <option key={c} value={c} />)}
        </datalist>

        {filtered.length === 0 && !showNew ? (
          <p className="memory-vault-empty">{items.length === 0 ? 'No milestones yet. Tap + to add one.' : '没有匹配。'}</p>
        ) : (
          <ul className="memory-vault-items">
            {showNew ? (
              <li className="memory-vault-item inline-form">
                <div className="inline-form-row">
                  <input type="date" value={draft.eventDate} onChange={(e) => setDraft((s) => ({ ...s, eventDate: e.target.value }))} className="inline-input" />
                  <input value={draft.category} onChange={(e) => setDraft((s) => ({ ...s, category: e.target.value }))} placeholder="Category" list="timeline-category-suggestions" className="inline-input" />
                </div>
                <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="Title, e.g.: First time saying 'I love you'" className="inline-input inline-input--full" autoFocus />
                <textarea value={draft.description} onChange={(e) => setDraft((s) => ({ ...s, description: e.target.value }))} rows={3} placeholder="Description (optional)" className="inline-textarea" />
                <label className="inline-importance">
                  <span>Importance: {importanceLabel(draft.importance)}</span>
                  <input type="range" min={1} max={5} step={1} value={draft.importance} onChange={(e) => setDraft((s) => ({ ...s, importance: Number(e.target.value) }))} />
                </label>
                <div className="memory-vault-item-actions">
                  <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Add'}</button>
                  <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                </div>
              </li>
            ) : null}
            {paginated.map((t) => (
              <li key={t.id} className={`memory-vault-item ${editingId === t.id ? 'editing' : ''}`}>
                {editingId === t.id ? (
                  <>
                    <div className="inline-form-row">
                      <input type="date" value={draft.eventDate} onChange={(e) => setDraft((s) => ({ ...s, eventDate: e.target.value }))} className="inline-input" />
                      <input value={draft.category} onChange={(e) => setDraft((s) => ({ ...s, category: e.target.value }))} placeholder="Category" list="timeline-category-suggestions" className="inline-input" />
                    </div>
                    <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="标题" className="inline-input inline-input--full" autoFocus />
                    <textarea value={draft.description} onChange={(e) => setDraft((s) => ({ ...s, description: e.target.value }))} rows={3} placeholder="Description (optional)" className="inline-textarea" />
                    <label className="inline-importance">
                      <span>Importance: {importanceLabel(draft.importance)}</span>
                      <input type="range" min={1} max={5} step={1} value={draft.importance} onChange={(e) => setDraft((s) => ({ ...s, importance: Number(e.target.value) }))} />
                    </label>
                    <div className="memory-vault-item-actions">
                      <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Save'}</button>
                      <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                      <button type="button" className="danger" onClick={() => handleDelete(t.id)}>Delete</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="memory-vault-item-meta">
                      <span className="memory-vault-item-category">{t.eventDate}</span>
                      <span className="tag">{t.category}</span>
                      <span className="memory-vault-item-stars">{importanceLabel(t.importance)}</span>
                      {t.source === 'auto' ? <span className="auto-mark" title="自动提取">✨</span> : null}
                    </div>
                    <h3 className="memory-vault-item-title">{t.title}</h3>
                    {t.description ? <p className="memory-vault-item-content">{t.description}</p> : null}
                    <div className="memory-vault-item-actions">
                      <button type="button" className="ghost" onClick={() => startEdit(t)}>Edit</button>
                      <button type="button" className="danger" onClick={() => handleDelete(t.id)}>Delete</button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {totalPages > 1 ? (
          <div className="memory-vault-pagination">
            <button type="button" className="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Prev</button>
            <span className="pagination-info">{page + 1} / {totalPages}（共 {filtered.length} 个）</span>
            <button type="button" className="ghost" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        ) : null}
      </section>
    </>
  )
}
