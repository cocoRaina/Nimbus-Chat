import { useCallback, useEffect, useMemo, useState } from 'react'
import ConfirmDialog from '../../components/ConfirmDialog'
import { createDiary, deleteDiary, listDiaries, updateDiary } from '../../storage/supabaseSync'
import type { Diary } from '../../types'
import { COLLAPSE_THRESHOLD, PAGE_SIZE, todayDate } from './entryFormat'
import { RefreshButton } from './RefreshButton'

type DiaryDraft = { date: string; title: string; author: string; mood: string; content: string }
const emptyDiaryDraft = (): DiaryDraft => ({ date: todayDate(), title: '', author: 'Claude', mood: '', content: '' })

export default function DiariesTab() {
  const [items, setItems] = useState<Diary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [draft, setDraft] = useState<DiaryDraft>(emptyDiaryDraft())
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set())
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null)

  const toggleExpanded = (id: number) =>
    setExpandedIds((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })

  const refresh = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      setItems(await listDiaries())
      setPage(0) // jump back to newest entries after every refresh
    }
    catch (e) { console.warn('加载日记失败', e); setError('Load failed') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { setPage(0) }, [search])

  // Re-fetch when the user returns to the app (e.g. after Claude wrote a
  // diary in a background proactive session or while another tab was active).
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return items
    return items.filter(
      (d) => d.content.toLowerCase().includes(term) || (d.title ?? '').toLowerCase().includes(term) || (d.author ?? '').toLowerCase().includes(term) || (d.mood ?? '').toLowerCase().includes(term),
    )
  }, [items, search])

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE)
  const paginated = useMemo(() => filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), [filtered, page])

  const startEdit = (d: Diary) => {
    setShowNew(false); setEditingId(d.id)
    setDraft({ date: d.date, title: d.title ?? '', author: d.author ?? 'Claude', mood: d.mood ?? '', content: d.content })
  }
  const cancelEdit = () => { setEditingId(null); setShowNew(false); setDraft(emptyDiaryDraft()) }

  const handleSave = async () => {
    const content = draft.content.trim()
    if (!content) { setError('Content cannot be empty'); return }
    if (!draft.date) { setError('日期不能为空'); return }
    setSaving(true); setError(null)
    try {
      const payload = { date: draft.date, title: draft.title.trim() || null, author: draft.author.trim() || null, mood: draft.mood.trim() || null, content }
      if (editingId !== null) await updateDiary(editingId, payload)
      else await createDiary(payload)
      cancelEdit(); await refresh()
    } catch (e) { console.warn('保存日记失败', e); setError('Save failed') }
    finally { setSaving(false) }
  }

  const handleDelete = (id: number) => { setDeleteConfirmId(id) }
  const confirmDelete = async () => {
    if (deleteConfirmId === null) return
    try {
      await deleteDiary(deleteConfirmId)
      if (editingId === deleteConfirmId) cancelEdit()
      setDeleteConfirmId(null)
      await refresh()
    } catch (e) { console.warn('删除日记失败', e); setError('Delete failed') }
  }

  return (
    <>
      <ConfirmDialog
        open={deleteConfirmId !== null}
        title="Delete Diary"
        description="Delete? This cannot be undone."
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteConfirmId(null)}
      />

      <p className="memory-vault-hint">日记按日期记录心情和事件。</p>
      {error ? <p className="memory-vault-error">{error}</p> : null}

      <section className="memory-vault-list">
        <div className="memory-vault-toolbar">
          <input className="memory-vault-search" type="search" placeholder="搜索内容 / 标题 / 心情 / 作者" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="memory-vault-count">{items.length} 篇</span>
          <div className="toolbar-actions">
            <button type="button" className="btn-add-new" onClick={() => { cancelEdit(); setShowNew(true) }} title="新增日记">＋</button>
            <RefreshButton onRefresh={() => void refresh()} loading={loading} />
          </div>
        </div>

        {loading && items.length === 0 ? (
          <p className="memory-vault-empty">加载中…</p>
        ) : filtered.length === 0 && !showNew ? (
          <p className="memory-vault-empty">{items.length === 0 ? 'No diaries yet. Tap + to write one.' : '没有匹配。'}</p>
        ) : (
          <ul className="memory-vault-items">
            {showNew ? (
              <li className="memory-vault-item inline-form">
                <div className="inline-form-row">
                  <input type="date" value={draft.date} onChange={(e) => setDraft((s) => ({ ...s, date: e.target.value }))} className="inline-input" />
                  <input value={draft.author} onChange={(e) => setDraft((s) => ({ ...s, author: e.target.value }))} placeholder="Author" className="inline-input" />
                  <input value={draft.mood} onChange={(e) => setDraft((s) => ({ ...s, mood: e.target.value }))} placeholder="Mood (optional)" className="inline-input" />
                </div>
                <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="Title (optional)" className="inline-input inline-input--full" />
                <textarea value={draft.content} onChange={(e) => setDraft((s) => ({ ...s, content: e.target.value }))} rows={5} placeholder="What happened today…" className="inline-textarea" autoFocus />
                <div className="memory-vault-item-actions">
                  <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Add'}</button>
                  <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                </div>
              </li>
            ) : null}
            {paginated.map((d) => (
              <li key={d.id} className={`memory-vault-item ${editingId === d.id ? 'editing' : ''}`}>
                {editingId === d.id ? (
                  <>
                    <div className="inline-form-row">
                      <input type="date" value={draft.date} onChange={(e) => setDraft((s) => ({ ...s, date: e.target.value }))} className="inline-input" />
                      <input value={draft.author} onChange={(e) => setDraft((s) => ({ ...s, author: e.target.value }))} placeholder="Author" className="inline-input" />
                      <input value={draft.mood} onChange={(e) => setDraft((s) => ({ ...s, mood: e.target.value }))} placeholder="Mood (optional)" className="inline-input" />
                    </div>
                    <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="Title (optional)" className="inline-input inline-input--full" />
                    <textarea value={draft.content} onChange={(e) => setDraft((s) => ({ ...s, content: e.target.value }))} rows={6} className="inline-textarea" autoFocus />
                    <div className="memory-vault-item-actions">
                      <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Save'}</button>
                      <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                      <button type="button" className="danger" onClick={() => handleDelete(d.id)}>Delete</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="memory-vault-item-meta">
                      <span className="memory-vault-item-category">{d.date}</span>
                      {d.author ? <span className="memory-vault-item-author">{d.author}</span> : null}
                      {d.mood ? <span className="tag">#{d.mood}</span> : null}
                    </div>
                    {d.title ? <h3 className="memory-vault-item-title">{d.title}</h3> : null}
                    <p className={`memory-vault-item-content ${d.content.length > COLLAPSE_THRESHOLD && !expandedIds.has(d.id) ? 'collapsed' : ''}`}>{d.content}</p>
                    {d.content.length > COLLAPSE_THRESHOLD ? (
                      <button type="button" className="memory-vault-toggle" onClick={() => toggleExpanded(d.id)}>{expandedIds.has(d.id) ? '收起 ▲' : '展开 ▼'}</button>
                    ) : null}
                    <div className="memory-vault-item-actions">
                      <button type="button" className="ghost" onClick={() => startEdit(d)}>Edit</button>
                      <button type="button" className="danger" onClick={() => handleDelete(d.id)}>Delete</button>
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
            <span className="pagination-info">{page + 1} / {totalPages}（共 {filtered.length} 篇）</span>
            <button type="button" className="ghost" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        ) : null}
      </section>
    </>
  )
}
