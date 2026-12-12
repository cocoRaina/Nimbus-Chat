import { useEffect, useState } from 'react'
import { useAppBack } from '../navigation/useAppBack'
import {
  addChecklistItem, checklistMaxLength, readChecklist, removeChecklistItem,
  setChecklistItemDone, subscribeChecklist, type ChecklistItem,
} from '../storage/checklist'
import './ChecklistPage.css'

export default function ChecklistPage({ userId }: { userId?: string }) {
  const goBack = useAppBack('/life')
  const [items, setItems] = useState<ChecklistItem[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    let request = 0
    const refresh = async () => {
      const current = ++request
      try {
        const fresh = await readChecklist(userId)
        if (active && current === request) {
          setItems(fresh)
          setError('')
        }
      } catch (cause) {
        if (active && current === request) setError(cause instanceof Error ? cause.message : '暂时无法读取备忘录。')
      } finally {
        if (active && current === request) setLoading(false)
      }
    }
    void refresh()
    const unsubscribe = subscribeChecklist(userId, () => void refresh())
    return () => {
      active = false
      unsubscribe()
    }
  }, [userId])

  const change = async (save: () => Promise<unknown>) => {
    if (saving) return
    setError('')
    setSaving(true)
    try {
      await save()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  const open = items.filter((item) => !item.done)
  const done = items.filter((item) => item.done)
  const rows = (entries: ChecklistItem[]) => (
    <ul className="checklist-items">
      {entries.map((item) => (
        <li className={item.done ? 'checklist-item is-done' : 'checklist-item'} key={item.id}>
          <label>
            <input type="checkbox" checked={item.done} disabled={saving}
              onChange={(event) => void change(() => setChecklistItemDone(userId, item.id, event.target.checked))} />
            <span>{item.text}</span>
          </label>
          <button type="button" aria-label={`删除 ${item.text}`}
            disabled={saving} onClick={() => void change(() => removeChecklistItem(userId, item.id))}>×</button>
        </li>
      ))}
    </ul>
  )

  return (
    <main className="blue-page blue-simple checklist-page">
      <header className="blue-page-heading blue-simple-heading">
        <button className="blue-small-control" type="button" aria-label="返回" onClick={goBack}>‹</button>
        <h1>Memo</h1>
      </header>
      <form className="checklist-form" onSubmit={(event) => {
        event.preventDefault()
        if (loading || saving || !draft.trim()) return
        void change(async () => {
          await addChecklistItem(userId, draft)
          setDraft('')
        })
      }}>
        <input aria-label="新增事项" placeholder="写下一件要记得的事" value={draft}
          maxLength={checklistMaxLength} disabled={saving} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" className="blue-small-control" disabled={loading || saving || !draft.trim()}>添加</button>
      </form>
      {error && <p role="alert" className="checklist-error">{error}</p>}
      <section className="blue-panel checklist-group" aria-labelledby="checklist-open">
        <h2 id="checklist-open">待完成 <span>{open.length}</span></h2>
        {loading ? <p role="status">正在读取…</p> : open.length ? rows(open) : !error && <p>还没有待办事项。</p>}
      </section>
      {done.length > 0 && (
        <section className="blue-panel checklist-group" aria-labelledby="checklist-done">
          <h2 id="checklist-done">已完成 <span>{done.length}</span></h2>
          {rows(done)}
        </section>
      )}
    </main>
  )
}
