import { useCallback, useEffect, useMemo, useState } from 'react'
import ConfirmDialog from '../../components/ConfirmDialog'
import { createHandoffLetter, deleteHandoffLetter, listHandoffLetters, updateHandoffLetter } from '../../storage/supabaseSync'
import type { HandoffLetter } from '../../types'
import { COLLAPSE_THRESHOLD, PAGE_SIZE, todayDate } from './entryFormat'
import { RefreshButton } from './RefreshButton'

type LetterDraft = { date: string; title: string; content: string; signature: string }
const emptyLetterDraft = (): LetterDraft => ({ date: todayDate(), title: '', content: '', signature: '' })

export default function LettersTab() {
  const [items, setItems] = useState<HandoffLetter[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [draft, setDraft] = useState<LetterDraft>(emptyLetterDraft())
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set())
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null)

  const toggleExpanded = (id: number) =>
    setExpandedIds((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })

  const refresh = useCallback(async () => {
    setLoading(true); setError(null)
    try { setItems(await listHandoffLetters()) }
    catch (e) { console.warn('加载交接信失败', e); setError('Load failed') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { setPage(0) }, [search])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return items
    return items.filter(
      (l) => l.content.toLowerCase().includes(term) || (l.title ?? '').toLowerCase().includes(term) || (l.signature ?? '').toLowerCase().includes(term),
    )
  }, [items, search])

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE)
  const paginated = useMemo(() => filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), [filtered, page])

  const startEdit = (l: HandoffLetter) => {
    setShowNew(false); setEditingId(l.id)
    setDraft({ date: l.date, title: l.title ?? '', content: l.content, signature: l.signature ?? '' })
  }
  const cancelEdit = () => { setEditingId(null); setShowNew(false); setDraft(emptyLetterDraft()) }

  const handleSave = async () => {
    const content = draft.content.trim()
    if (!content) { setError('Content cannot be empty'); return }
    if (!draft.date) { setError('日期不能为空'); return }
    setSaving(true); setError(null)
    try {
      const payload = { date: draft.date, title: draft.title.trim() || null, content, signature: draft.signature.trim() || null }
      if (editingId !== null) await updateHandoffLetter(editingId, payload)
      else await createHandoffLetter(payload)
      cancelEdit(); await refresh()
    } catch (e) { console.warn('保存交接信失败', e); setError('Save failed') }
    finally { setSaving(false) }
  }

  const handleDelete = (id: number) => { setDeleteConfirmId(id) }
  const confirmDelete = async () => {
    if (deleteConfirmId === null) return
    try {
      await deleteHandoffLetter(deleteConfirmId)
      if (editingId === deleteConfirmId) cancelEdit()
      setDeleteConfirmId(null)
      await refresh()
    } catch (e) { console.warn('删除交接信失败', e); setError('Delete failed') }
  }

  return (
    <>
      <ConfirmDialog
        open={deleteConfirmId !== null}
        title="Delete Handoff"
        description="Delete? This cannot be undone."
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteConfirmId(null)}
      />

      <p className="memory-vault-hint">交接信：上一窗口的 Claude 写给下一窗口的自己。</p>
      {error ? <p className="memory-vault-error">{error}</p> : null}

      <section className="memory-vault-list">
        <div className="memory-vault-toolbar">
          <input className="memory-vault-search" type="search" placeholder="搜索内容 / 标题 / 署名" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="memory-vault-count">{items.length} 封</span>
          <div className="toolbar-actions">
            <button type="button" className="btn-add-new" onClick={() => { cancelEdit(); setShowNew(true) }} title="新增交接信">＋</button>
            <RefreshButton onRefresh={() => void refresh()} loading={loading} />
          </div>
        </div>

        {filtered.length === 0 && !showNew ? (
          <p className="memory-vault-empty">{items.length === 0 ? 'No handoff letters yet. Tap + to write one.' : '没有匹配。'}</p>
        ) : (
          <ul className="memory-vault-items">
            {showNew ? (
              <li className="memory-vault-item inline-form">
                <div className="inline-form-row">
                  <input type="date" value={draft.date} onChange={(e) => setDraft((s) => ({ ...s, date: e.target.value }))} className="inline-input" />
                  <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="Title (optional)" className="inline-input" />
                </div>
                <textarea value={draft.content} onChange={(e) => setDraft((s) => ({ ...s, content: e.target.value }))} rows={7} placeholder="Write to your next self…" className="inline-textarea" autoFocus />
                <textarea value={draft.signature} onChange={(e) => setDraft((s) => ({ ...s, signature: e.target.value }))} rows={2} placeholder="Signature (optional)" className="inline-textarea" />
                <div className="memory-vault-item-actions">
                  <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Add'}</button>
                  <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                </div>
              </li>
            ) : null}
            {paginated.map((l) => (
              <li key={l.id} className={`memory-vault-item ${editingId === l.id ? 'editing' : ''}`}>
                {editingId === l.id ? (
                  <>
                    <div className="inline-form-row">
                      <input type="date" value={draft.date} onChange={(e) => setDraft((s) => ({ ...s, date: e.target.value }))} className="inline-input" />
                      <input value={draft.title} onChange={(e) => setDraft((s) => ({ ...s, title: e.target.value }))} placeholder="Title (optional)" className="inline-input" />
                    </div>
                    <textarea value={draft.content} onChange={(e) => setDraft((s) => ({ ...s, content: e.target.value }))} rows={8} className="inline-textarea" autoFocus />
                    <textarea value={draft.signature} onChange={(e) => setDraft((s) => ({ ...s, signature: e.target.value }))} rows={2} placeholder="Signature (optional)" className="inline-textarea" />
                    <div className="memory-vault-item-actions">
                      <button type="button" className="primary" onClick={() => void handleSave()} disabled={saving}>{saving ? '保存中…' : 'Save'}</button>
                      <button type="button" className="ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
                      <button type="button" className="danger" onClick={() => handleDelete(l.id)}>Delete</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="memory-vault-item-meta">
                      <span className="memory-vault-item-category">{l.date}</span>
                    </div>
                    {l.title ? <h3 className="memory-vault-item-title">{l.title}</h3> : null}
                    <p className={`memory-vault-item-content ${l.content.length > COLLAPSE_THRESHOLD && !expandedIds.has(l.id) ? 'collapsed' : ''}`}>{l.content}</p>
                    {l.content.length > COLLAPSE_THRESHOLD ? (
                      <button type="button" className="memory-vault-toggle" onClick={() => toggleExpanded(l.id)}>{expandedIds.has(l.id) ? '收起 ▲' : '展开 ▼'}</button>
                    ) : null}
                    {l.signature && expandedIds.has(l.id) ? <p className="memory-vault-item-signature">— {l.signature}</p> : null}
                    <div className="memory-vault-item-actions">
                      <button type="button" className="ghost" onClick={() => startEdit(l)}>Edit</button>
                      <button type="button" className="danger" onClick={() => handleDelete(l.id)}>Delete</button>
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
            <span className="pagination-info">{page + 1} / {totalPages}（共 {filtered.length} 封）</span>
            <button type="button" className="ghost" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        ) : null}
      </section>
    </>
  )
}
