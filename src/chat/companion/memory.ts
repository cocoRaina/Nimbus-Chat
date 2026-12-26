import type { StreamingToolCall } from '../chatRequest'
import type { CompanionServices } from '../companionServices'

export async function memory(tc: StreamingToolCall, { supabase, sessionId, messagesRef, setToolStatus, listMemoryBookmarks, saveMemoryBookmark, updateMemory }: CompanionServices): Promise<string | undefined> {
  if (tc.function.name === 'memory_bookmark') {
    const args = JSON.parse(tc.function.arguments || '{}') as { action?: string; title?: string }
    if (args.action === 'list') {
      return JSON.stringify((await listMemoryBookmarks()).slice(0, 12)
        .map(({ title, excerpt, created_at }) => ({ title, excerpt, created_at })))
    } else if (args.action === 'save') {
      const target = messagesRef.current.filter((message) =>
        message.sessionId === sessionId && message.role === 'user' && !!message.content.trim()).at(-1)
      if (!target) return JSON.stringify({ ok: false, error: '没有可保存的用户消息' })
      else {
        await saveMemoryBookmark(target, typeof args.title === 'string' ? args.title : undefined)
        return JSON.stringify({ ok: true })
      }
    } else return JSON.stringify({ ok: false, error: '未知书签操作' })
  } else if (tc.function.name === 'manage_memory' && supabase) {
    let args: { action?: string; id?: string | number; content?: string; source?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 manage_memory 失败', jsonError)
    }
    const memId = Number(args.id)
    const action = args.action
    if (args.source && args.source !== 'memory') {
      // ids aren't unique across tables — refuse to act on a
      // non-memory result's id (e.g. a diary/letter id) so we
      // never touch the wrong memories row by collision.
      return JSON.stringify({
        error: `manage_memory 只能管理 source=memory 的记忆，收到 source=${args.source}`,
      })
    } else if (!Number.isFinite(memId) || !action) {
      return JSON.stringify({ error: '缺少 action 或 id' })
    } else if (action === 'update' && !String(args.content ?? '').trim()) {
      return JSON.stringify({ error: 'update 需要 content' })
    } else if (
      action !== 'lock' &&
      action !== 'unlock' &&
      action !== 'update' &&
      action !== 'archive'
    ) {
      return JSON.stringify({ error: `未知 action: ${action}` })
    } else if (action === 'archive') {
      // Soft delete: move to memories_archive (skips locked).
      setToolStatus('🗄️ 归档记忆…')
      const { data: archived, error: archiveErr } = await supabase.rpc('archive_memory', {
        p_id: memId,
      })
      return archiveErr
        ? JSON.stringify({ error: archiveErr.message })
        : archived === true
          ? JSON.stringify({ ok: true, id: String(memId), action: 'archive' })
          : JSON.stringify({ ok: false, id: String(memId), reason: '未找到或已锁定，未归档' })
    } else {
      setToolStatus(
        action === 'lock' ? '🔒 锁定记忆…' : action === 'unlock' ? '🔓 解锁记忆…' : '✏️ 整理记忆…',
      )
      const patch =
        action === 'lock'
          ? { locked: true }
          : action === 'unlock'
            ? { locked: false }
            : { content: String(args.content).trim() }
      await updateMemory(memId, patch)
      return JSON.stringify({ ok: true, id: String(memId), action })
    }
  } else if (tc.function.name === 'list_memories' && supabase) {
    let args: { limit?: number; offset?: number; only_unlocked?: boolean } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 list_memories 失败', jsonError)
    }
    const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 30)))
    const offset = Math.max(0, Math.floor(Number(args.offset) || 0))
    setToolStatus('📋 查看记忆库…')
    let q = supabase
      .from('memories')
      .select('id,category,content,locked,created_at')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (args.only_unlocked === true) q = q.eq('locked', false)
    const { data, error } = await q
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          memories: (data ?? []).map(
            (r: { id: number; category: string | null; content: string; locked: boolean | null }) => ({
              id: String(r.id),
              category: r.category ?? '日常',
              content: r.content,
              locked: !!r.locked,
            }),
          ),
        })
  } else if (tc.function.name === 'garden_memories' && supabase) {
    let args: { similarity_threshold?: number; max_pairs?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 garden_memories 失败', jsonError)
    }
    const threshold = Math.max(0.5, Math.min(0.99, Number(args.similarity_threshold) || 0.85))
    const maxPairs = Math.max(1, Math.min(30, Math.floor(Number(args.max_pairs) || 15)))
    setToolStatus('🌿 扫描相似记忆…')
    const { data, error } = await supabase.rpc('find_similar_memory_pairs', {
      similarity_threshold: threshold,
      max_pairs: maxPairs,
    })
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          pairs: (data ?? []).map((r: {
            id_a: number; id_b: number
            content_a: string; content_b: string
            category_a: string; category_b: string
            similarity: number
          }) => ({
            id_a: String(r.id_a), id_b: String(r.id_b),
            content_a: r.content_a, content_b: r.content_b,
            category_a: r.category_a, category_b: r.category_b,
            similarity: r.similarity,
          })),
          count: (data ?? []).length,
          note: (data ?? []).length === 0
            ? '未发现相似记忆对，库里没有明显重复。'
            : `发现 ${(data ?? []).length} 对相似记忆，建议合并或归档重复的一方。`,
        })
  } else if (tc.function.name === 'check_memory_health' && supabase) {
    let args: { days_inactive?: number; min_days_old?: number; max_count?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}')
    } catch (jsonError) {
      console.warn('解析 check_memory_health 失败', jsonError)
    }
    const daysInactive = Math.max(1, Math.min(365, Math.floor(Number(args.days_inactive) || 90)))
    const minDaysOld = Math.max(1, Math.min(365, Math.floor(Number(args.min_days_old) || 30)))
    const maxCount = Math.max(1, Math.min(50, Math.floor(Number(args.max_count) || 20)))
    setToolStatus('🏥 检查记忆健康状态…')
    const { data, error } = await supabase.rpc('get_stale_memories', {
      days_inactive: daysInactive,
      min_days_old: minDaysOld,
      max_count: maxCount,
    })
    return error
      ? JSON.stringify({ error: error.message })
      : JSON.stringify({
          stale_memories: (data ?? []).map((r: {
            id: number; content: string; category: string
            access_count: number; last_accessed_at: string | null
            created_at: string; days_since_access: number
          }) => ({
            id: String(r.id),
            content: r.content,
            category: r.category,
            access_count: r.access_count,
            last_accessed_at: r.last_accessed_at,
            created_at: r.created_at,
            days_since_access: r.days_since_access,
          })),
          count: (data ?? []).length,
          params: { days_inactive: daysInactive, min_days_old: minDaysOld },
          note: (data ?? []).length === 0
            ? `未发现休眠记忆（标准：${daysInactive} 天未被搜索到）。记忆库状态良好。`
            : `发现 ${(data ?? []).length} 条休眠记忆，建议逐条判断：过时的归档，仍有效的保留。`,
        })
  }
  return undefined
}
