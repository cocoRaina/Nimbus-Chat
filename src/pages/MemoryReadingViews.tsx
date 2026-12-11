import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ConfirmDialog from '../components/ConfirmDialog'
import { listMemoryBookmarks, type MemoryBookmark } from '../storage/memoryBookmarks'
import { supabase } from '../supabase/client'

type Summary = { id: string; session_id: string; digest_date: string; content: string }
type Compression = { conversation_id: string; summary_text: string; updated_at: string }
type Recall = { id: string; session_id: string; content: string; created_at: string; meta: { memoryRecall?: string } }
type Archived = { archive_id: number; category: string | null; content: string; archived_at: string }

export type ReadingView = 'bookmarks' | 'summaries' | 'recall' | 'archive'

const summaryMonth = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' })
const eventTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const chatLink = (session: string, message?: string) =>
  '/chat/' + encodeURIComponent(session) + (message ? '?message=' + encodeURIComponent(message) : '')

export function MemoryReadingViews({ view }: { view: ReadingView }) {
  const [params, setParams] = useSearchParams()
  const summaryKind = params.get('kind') === 'compression' ? 'compression' : 'daily'
  const [sessionTitles, setSessionTitles] = useState<Record<string, string>>({})
  const [bookmarks, setBookmarks] = useState<MemoryBookmark[]>([])
  const [summaries, setSummaries] = useState<Summary[]>([])
  const [compressions, setCompressions] = useState<Compression[]>([])
  const [recalls, setRecalls] = useState<Recall[]>([])
  const [archives, setArchives] = useState<Archived[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [edit, setEdit] = useState<{ id: string; title: string } | null>(null)
  const [remove, setRemove] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!supabase) return
    const client = supabase
    setError('')
    setReady(false)
    try {
      switch (view) {
        case 'bookmarks': {
          const found = await listMemoryBookmarks()
          if (!signal?.aborted) setBookmarks(found)
          break
        }
        case 'summaries': {
          const [daily, recent] = await Promise.all([
            client.from('session_digests').select('id,session_id,digest_date,content')
              .order('digest_date', { ascending: false }).limit(30),
            client.from('compression_cache').select('conversation_id,summary_text,updated_at')
              .eq('module', 'chat').order('updated_at', { ascending: false }).limit(30),
          ])
          if (daily.error && recent.error) throw daily.error
          const ids = [...new Set([...(daily.data ?? []).map(({ session_id }) => session_id),
            ...(recent.data ?? []).map(({ conversation_id }) => conversation_id)])]
          if (ids.length) {
            const { data: sessions } = await client.from('sessions').select('id,title').in('id', ids)
            if (!signal?.aborted) setSessionTitles(Object.fromEntries((sessions ?? []).map(({ id, title }) => [id, title])))
          }
          if (!signal?.aborted) {
            setSummaries(daily.data ?? [])
            setCompressions(recent.data ?? [])
            if (daily.error || recent.error) setError('部分摘要暂时无法加载。')
          }
          break
        }
        case 'recall': {
          const result = await client.from('messages').select('id,session_id,content,created_at,meta')
            .eq('role', 'user').not('meta->>memoryRecall', 'is', null)
            .order('created_at', { ascending: false }).limit(30)
          if (result.error) throw result.error
          if (!signal?.aborted) setRecalls((result.data ?? []).filter((row) => typeof row.meta?.memoryRecall === 'string' && row.meta.memoryRecall.trim()))
          break
        }
        case 'archive': {
          const result = await client.from('memories_archive').select('archive_id,category,content,archived_at')
            .order('archived_at', { ascending: false }).limit(100)
          if (result.error) throw result.error
          if (!signal?.aborted) setArchives(result.data ?? [])
        }
      }
    } catch {
      if (!signal?.aborted) setError('暂时无法读取，请稍后重试。')
    } finally {
      if (!signal?.aborted) setReady(true)
    }
  }, [view])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const apply = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      setEdit(null)
      setRemove(null)
      await load()
    } catch {
      setError('操作未完成，请重试。')
    } finally {
      setBusy(false)
    }
  }

  const empty = { bookmarks: !bookmarks.length, summaries: summaryKind === 'daily' ? !summaries.length : !compressions.length,
    recall: !recalls.length, archive: !archives.length }[view]
  const emptyText = { bookmarks: '还没有书签。在聊天里长按消息，就能留个书签。',
    summaries: summaryKind === 'daily' ? '还没有每日摘要。' : '还没有会话压缩摘要。', recall: '还没有保存的召回记录。', archive: '没有已归档的记忆。' }[view]

  return <section className="mv-reading" aria-busy={!ready || busy}>
    {error && <div className="memory-vault-error" role="status">{error} <button type="button" className="ghost" onClick={() => void load()}>重试读取</button></div>}
    {view === 'summaries' && <nav className="mv-summary-switch" aria-label="摘要类型">
      <button type="button" aria-pressed={summaryKind === 'daily'} onClick={() => setParams({ view: 'summaries', kind: 'daily' }, { replace: true })}>每日摘要</button>
      <button type="button" aria-pressed={summaryKind === 'compression'} onClick={() => setParams({ view: 'summaries', kind: 'compression' }, { replace: true })}>会话压缩</button>
    </nav>}
    {!ready && <p className="memory-vault-empty" role="status">正在读取…</p>}
    {ready && !error && empty && <p className="memory-vault-empty">{emptyText}</p>}
    {ready && view === 'bookmarks' && bookmarks.map((item) => <article className="mv-reading-card" key={item.id}>
      {edit?.id === item.id ? <input className="inline-input" aria-label="书签名称" maxLength={120}
        value={edit.title} onChange={(event) => setEdit({ id: item.id, title: event.target.value })} />
        : <h2>{item.title}</h2>}
      <p>{item.excerpt}</p>
      <div className="mv-reading-actions">
        {edit?.id === item.id ? <>
          <button type="button" disabled={busy || !edit.title.trim()} onClick={() => void apply(async () => {
            const { error: writeError } = await supabase!.from('memory_bookmarks').update({ title: edit.title.trim() }).eq('id', item.id)
            if (writeError) throw writeError
          })}>保存</button>
          <button type="button" onClick={() => setEdit(null)}>取消</button>
        </> : <>
          <Link to={chatLink(item.session_id, item.message_id)}>打开原会话</Link>
          <button type="button" disabled={busy} onClick={() => setEdit({ id: item.id, title: item.title })}>改名</button>
          <button type="button" disabled={busy} onClick={() => setRemove(item.id)}>移除书签</button>
        </>}
      </div>
    </article>)}
    {ready && view === 'summaries' && <>
      {summaryKind === 'compression' && compressions.map((item) => <details className="mv-reading-card" key={item.conversation_id}>
        <summary>{sessionTitles[item.conversation_id] || '会话'}
          <time dateTime={item.updated_at}>最近压缩 · {eventTime.format(new Date(item.updated_at))}</time>
        </summary>
        <p>{item.summary_text}</p><Link className="mv-source-link" to={chatLink(item.conversation_id)}>打开原会话</Link>
      </details>)}
      {summaryKind === 'daily' && summaries.map((item) => <article className="mv-daily-entry" key={item.id}>
        <time className="mv-daily-date" dateTime={item.digest_date} aria-label={item.digest_date}>
          <span lang="en">{summaryMonth.format(new Date(item.digest_date))}</span>
          <strong>{item.digest_date.slice(8, 10)}</strong>
        </time>
        <div>
          <h2>{sessionTitles[item.session_id] || '会话'}</h2>
          <p>{item.content}</p>
          <Link className="mv-source-link" to={chatLink(item.session_id)}>打开原会话</Link>
        </div>
      </article>)}
    </>}
    {ready && view === 'recall' && recalls.map((item) => <details className="mv-recall-event" key={item.id}>
      <summary>
        <time dateTime={item.created_at}>{eventTime.format(new Date(item.created_at))}</time>
        {item.content.slice(0, 100)}
      </summary>
      <div className="mv-recall-detail">
        <h2>相关记忆</h2>
        <p>{item.meta.memoryRecall}</p>
        <Link className="mv-source-link" to={chatLink(item.session_id, item.id)}>打开原会话</Link>
      </div>
    </details>)}
    {ready && view === 'archive' && archives.map((item) => <article className="mv-reading-card" key={item.archive_id}>
      <h2>{item.category ?? '记忆'}</h2><p>{item.content}</p>
      <div className="mv-reading-actions">
        <button type="button" disabled={busy} onClick={() => void apply(async () => {
          const { data, error: restoreError } = await supabase!.rpc('restore_memory', { p_archive_id: item.archive_id })
          if (restoreError || data !== true) throw restoreError ?? new Error('归档已不存在')
        })}>恢复到记忆</button>
      </div>
    </article>)}
    <ConfirmDialog open={remove !== null} title="移除这条书签？" description="原聊天消息仍保留。"
      confirmLabel="移除" confirmDisabled={busy} onCancel={() => setRemove(null)} onConfirm={() => {
        if (!remove) return
        void apply(async () => {
          const { error: deleteError } = await supabase!.from('memory_bookmarks').delete().eq('id', remove)
          if (deleteError) throw deleteError
        })
      }} />
  </section>
}
