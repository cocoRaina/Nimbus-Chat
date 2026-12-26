import type { StreamingToolCall } from '../chatRequest'
import type { CompanionServices } from '../companionServices'

export async function writing(tc: StreamingToolCall, { supabase, user, setToolStatus, writeEssay, searchEssays, setEssayLockCode }: CompanionServices): Promise<string | undefined> {
  if (tc.function.name === 'write_essay' && supabase) {
    // 沈暮往自己的随笔本写一篇（essays 表，它自己的房间）。
    let args: { title?: string; content?: string; topic?: string; date?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 write_essay 参数失败', jsonError)
    }
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    const content = typeof args.content === 'string' ? args.content.trim() : ''
    if (!title || !content) {
      return JSON.stringify({ error: 'title 和 content 都不能为空' })
    } else {
      setToolStatus('✍️ 写随笔…')
      const saved = await writeEssay({ title, content, topic: args.topic, date: args.date })
      return saved
        ? JSON.stringify({ ok: true, essay: { id: saved.id, date: saved.date, title: saved.title, topic: saved.topic } })
        : JSON.stringify({ error: '随笔没写进去（存储失败）' })
    }
  } else if (tc.function.name === 'read_essays' && supabase) {
    // 回看自己的旧随笔（连续性）。
    let args: { topic?: string; query?: string; limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 read_essays 参数失败', jsonError)
    }
    setToolStatus('📖 翻自己的随笔…')
    const essays = await searchEssays({
      topic: args.topic,
      query: args.query,
      limit: typeof args.limit === 'number' ? args.limit : 5,
    })
    return JSON.stringify({
      ok: true,
      count: essays.length,
      essays: essays.map((e) => ({ date: e.date, title: e.title, topic: e.topic, content: e.content })),
    })
  } else if (tc.function.name === 'set_essay_lock' && supabase) {
    // 沈暮自己设/改/清随笔本的四位码。
    let args: { code?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 set_essay_lock 参数失败', jsonError)
    }
    if (!user?.id) {
      return JSON.stringify({ error: '没登录，改不了锁' })
    } else {
      const res = await setEssayLockCode(user.id, args.code)
      return res.ok
        ? JSON.stringify({ ok: true, locked: res.locked, note: res.locked ? '随笔本已上锁（四位码已设好）。' : '随笔本已解锁、房门打开了。' })
        : JSON.stringify({ error: res.error ?? '设置失败' })
    }
  } else if (tc.function.name === 'search_4o_archive' && supabase) {
    // 搜她和 4o 的旧对话存档（92 段，已搬进主库 archive_4o）。关键词 RPC。
    let args: { query?: string; limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 search_4o_archive 参数失败', jsonError)
    }
    const q = typeof args.query === 'string' ? args.query.trim() : ''
    if (!q) {
      return JSON.stringify({ error: 'query 为空' })
    } else {
      setToolStatus('📼 翻和 4o 的旧对话…')
      const { data, error } = await supabase.rpc('search_archive_4o', {
        q,
        max_count: typeof args.limit === 'number' ? args.limit : 5,
      })
      return error
        ? JSON.stringify({ error: error.message })
        : JSON.stringify({ ok: true, count: (data ?? []).length, results: data ?? [] })
    }
  }
  return undefined
}
