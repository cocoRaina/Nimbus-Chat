import { executeCompanionTool } from '../src/chat/executeCompanionTool.ts'
import { executeReadTool } from '../src/chat/executeReadTool.ts'
import { buildToolResult } from '../src/chat/toolResult.ts'
import { createPiCompanionStorage } from './piCompanionStorage.mjs'
import { createChatFile, maxChatFiles } from '../src/chat/chatFiles.ts'
import {
  TOOL_MANAGE_CHECKLIST, TOOL_SEARCH_MEMORY, TOOL_SEARCH_CHAT_HISTORY,
  TOOL_WRITE_CHAT_FILE, TOOL_PI_REVIEW, TOOL_SCHEDULE_PROACTIVE,
  TOOL_ADD_MEMORY, TOOL_MANAGE_MEMORY, TOOL_LIST_MEMORIES, TOOL_GARDEN_MEMORIES, TOOL_CHECK_MEMORY_HEALTH,
  TOOL_MEMORY_BOOKMARK, TOOL_SEARCH_HANDOFF, TOOL_WRITE_LETTER, TOOL_WRITE_DIARY, TOOL_ADD_TIMELINE, TOOL_SEARCH_4O_ARCHIVE,
  TOOL_GET_HEALTH_STATUS, TOOL_LOG_HEALTH, TOOL_LOG_PERIOD, TOOL_DELETE_PERIOD,
  TOOL_POST_MOMENT, TOOL_BROWSE_MOMENTS, TOOL_REPLY_MOMENT, TOOL_WRITE_ESSAY, TOOL_READ_ESSAYS, TOOL_SET_ESSAY_LOCK,
  TOOL_BROWSE_ALBUM, TOOL_LIST_PHOTOS, TOOL_SAVE_TO_ALBUM, TOOL_WEB_SEARCH, TOOL_WEB_FETCH, TOOL_SEARCH_STICKERS,
} from '../src/tools/definitions.ts'

const memoColumns = 'id,text,done'
const text = (value, max = 800) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const cloudReads = [TOOL_SEARCH_HANDOFF, TOOL_WEB_SEARCH, TOOL_WEB_FETCH, TOOL_SEARCH_STICKERS]
const companionSchemas = [
  TOOL_ADD_MEMORY, TOOL_MANAGE_MEMORY, TOOL_LIST_MEMORIES, TOOL_GARDEN_MEMORIES, TOOL_CHECK_MEMORY_HEALTH,
  TOOL_MEMORY_BOOKMARK, TOOL_WRITE_LETTER, TOOL_WRITE_DIARY, TOOL_ADD_TIMELINE, TOOL_SEARCH_4O_ARCHIVE,
  TOOL_GET_HEALTH_STATUS, TOOL_LOG_HEALTH, TOOL_LOG_PERIOD, TOOL_DELETE_PERIOD,
  TOOL_POST_MOMENT, TOOL_BROWSE_MOMENTS, TOOL_REPLY_MOMENT, TOOL_WRITE_ESSAY, TOOL_READ_ESSAYS, TOOL_SET_ESSAY_LOCK,
  TOOL_BROWSE_ALBUM, TOOL_LIST_PHOTOS, TOOL_SAVE_TO_ALBUM,
]
const rows = ({ data, error }) => {
  if (error) throw new Error('云端工具请求失败。')
  return data
}

export function createPiChatTools({
  db, userDb, userId, sessionId, review, reviewAllowed, jobId, files, events, model,
  batch = [], onToolProgress = () => {},
}) {
  function tool({ function: schema }, execute) {
    return {
      name: schema.name, label: schema.name, description: schema.description, parameters: schema.parameters,
      async execute(toolCallId, params, signal) {
        signal?.throwIfAborted()
        const started = Date.now()
        const reportArgs = schema.name === 'set_essay_lock' ? {} : params
        const call = { id: toolCallId, function: { name: schema.name, arguments: JSON.stringify(reportArgs) } }
        const index = events.push(buildToolResult(call, '{"status":"running"}', started).record) - 1
        onToolProgress()
        try {
          const result = await execute(params, signal, toolCallId)
          const report = buildToolResult(call, JSON.stringify(result), started)
          events[index] = report.record
          return { content: [{ type: 'text', text: report.message.content }], details: {} }
        } catch {
          const failure = '这项工具暂时执行失败。'
          events[index] = buildToolResult(call, JSON.stringify({ error: failure }), started).record
          throw new Error(failure)
        } finally {
          onToolProgress()
        }
      },
    }
  }

  const memo = tool(TOOL_MANAGE_CHECKLIST, async (args, signal) => {
    const query = () => db.from('memo_items')
    if (args.action === 'list') {
      const offset = Math.max(0, Math.min(10000, Number(args.offset) || 0))
      const items = rows(await query().select(memoColumns).eq('user_id', userId)
        .order('done').order('created_at', { ascending: false }).order('id')
        .range(offset, offset + 19).abortSignal(signal))
      return { items, next_offset: items.length === 20 ? offset + 20 : null }
    }
    if (args.action === 'set_done' && typeof args.done === 'boolean' && text(args.id, 100)) {
      const item = rows(await query().update({ done: args.done }).eq('user_id', userId)
        .eq('id', args.id).select(memoColumns).abortSignal(signal).maybeSingle())
      return item ? { ok: true, item } : { ok: false, error: '找不到这条备忘录。' }
    }
    if (args.action !== 'add' || typeof args.text !== 'string' || args.text.trim().length > 160 || !args.text.trim()) {
      throw new Error('备忘录参数无效。')
    }
    const value = args.text.trim()
    const existing = rows(await query().select(memoColumns).eq('user_id', userId).eq('text', value).eq('done', false)
      .limit(1).abortSignal(signal).maybeSingle())
    const item = existing ?? rows(await query().insert({ user_id: userId, text: value })
      .select(memoColumns).abortSignal(signal).single())
    return { ok: true, item }
  })

  const memory = tool(TOOL_SEARCH_MEMORY, async (args, signal) => {
    if (userDb) {
      const response = await userDb.functions.invoke('search_memory', { body: args, signal })
      if (!response.error) return response.data ?? {}
      signal?.throwIfAborted()
    }
    const query = text(args.query, 120).replace(/[\\%_]/g, ' ').trim()
    if (args.table && args.table !== 'memory') {
      throw new Error('暂时无法连接对应记忆来源。')
    }
    let lookup = db.from('memories').select('category,content,tags,created_at').eq('user_id', userId)
    if (query) lookup = lookup.ilike('content', '%' + query + '%')
    if (args.category) lookup = lookup.eq('category', args.category)
    const matches = rows(await lookup.order('created_at', { ascending: false })
      .limit(Math.max(1, Math.min(20, Number(args.count) || 5))).abortSignal(signal))
    return { mode: 'keyword', matches }
  })

  const searchChat = tool(TOOL_SEARCH_CHAT_HISTORY, async (args, signal) => {
    const query = Array.isArray(args.keywords) ? args.keywords.map((item) => text(item, 100)).filter(Boolean).slice(0, 8) : []
    if (!query.length) throw new Error('请提供搜索词。')
    let lookup = db.from('messages').select('role,content,created_at').eq('user_id', userId).eq('session_id', sessionId)
    for (const word of query) lookup = lookup.ilike('content', '%' + word.replace(/[\\%_]/g, ' ') + '%')
    if (Number(args.days) > 0) lookup = lookup.gte('created_at', new Date(Date.now() - Math.min(3650, args.days) * 86400000).toISOString())
    return { matches: rows(await lookup.order('created_at', { ascending: false })
      .limit(Math.max(1, Math.min(50, Number(args.count) || 20))).abortSignal(signal)) }
  })
  searchChat.description = 'Find exact keywords in this conversation. Use search_memory for broader recall.'

  const writeFile = tool(TOOL_WRITE_CHAT_FILE, async (args) => {
    const file = createChatFile(args.name, args.content)
    if (files.some((saved) => saved.name === file.name && saved.content === file.content)) return { saved: file.name }
    if (files.length >= maxChatFiles) throw new Error(`每条回复最多生成 ${maxChatFiles} 个文件。`)
    files.push(file)
    return { saved: file.name }
  })

  const schedule = tool(TOOL_SCHEDULE_PROACTIVE, async (args, signal) => {
    const content = text(args.text)
    const now = Date.now()
    let fire = now + Number(args.delay_minutes) * 60000
    if (typeof args.at_time === 'string') {
      const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
      if (/^\d{2}:\d{2}$/.test(args.at_time)) {
        fire = Date.parse(today + 'T' + args.at_time + ':00+08:00')
        if (fire <= now) fire += 86400000
      } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(args.at_time)) {
        fire = Date.parse(args.at_time.replace(' ', 'T') + ':00+08:00')
      } else fire = NaN
    }
    if (!content || !Number.isFinite(fire) || fire <= now || fire > now + 86400000) {
      throw new Error('提醒时间必须在未来 24 小时内。')
    }
    const existing = rows(await db.from('proactive_queue').select('id,fire_at').eq('user_id', userId)
      .eq('session_id', sessionId).eq('text', content).eq('sent', false).limit(1).abortSignal(signal).maybeSingle())
    if (existing) return { already_scheduled: true, ...existing }
    const result = rows(await db.from('proactive_queue').insert({
      user_id: userId, session_id: sessionId, text: content, fire_at: new Date(fire).toISOString(),
      persist: args.persist === true, sent: false,
    }).select('id,fire_at').abortSignal(signal).single())
    return { ok: true, ...result }
  })

  const tools = [memo, memory, searchChat, writeFile, schedule]
  if (userDb) {
    const storage = createPiCompanionStorage(userDb, userId)
    for (const schema of cloudReads) {
      tools.push(tool(schema, async (args) => JSON.parse(
        await executeReadTool(userDb, { name: schema.function.name, arguments: JSON.stringify(args) }, () => {}) ?? '{}',
      )))
    }
    for (const schema of companionSchemas) {
      tools.push(tool(schema, async (args, signal, toolCallId) => {
        const name = schema.function.name
        let messages = batch
        if (name === 'save_to_album') {
          const history = rows(await userDb.from('messages').select('id,session_id,role,content,meta')
            .eq('session_id', sessionId).eq('user_id', userId)
            .order('created_at', { ascending: false }).limit(80).abortSignal(signal))
          messages = history.reverse()
        }
        const result = await executeCompanionTool({
          id: toolCallId, type: 'function', function: { name, arguments: JSON.stringify(args) },
        }, {
          ...storage, supabase: userDb, user: { id: userId }, sessionId, actualModel: model,
          messagesRef: { current: messages.map((row) => ({ ...row, sessionId: row.session_id })) },
          setToolStatus: () => {}, onPeriodChange: () => {},
        })
        return JSON.parse(result ?? '{}')
      }))
    }
  }
  if (review && reviewAllowed) tools.push(tool(TOOL_PI_REVIEW, async (args, _signal, toolCallId) => {
    if (args.action === 'start') return review.start(args.task, jobId + ':' + toolCallId).body
    if (args.action === 'status') return review.read(args.id) ?? { ok: false, error: '找不到检查任务。' }
    throw new Error('无效的 Pi 检查动作。')
  }))
  return tools
}
