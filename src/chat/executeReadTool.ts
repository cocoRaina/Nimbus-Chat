import type { SupabaseClient } from '@supabase/supabase-js'

export async function executeReadTool(
  client: SupabaseClient | null,
  tool: { name: string; arguments: string },
  setToolStatus: (status: string) => void,
): Promise<string | undefined> {
  if (!client) return undefined

  switch (tool.name) {
    case 'search_memory': {
      let args: {
        query?: string
        count?: number
        category?: string
        table?: string
        tags?: string[]
        days?: number
        after?: string
        before?: string
      } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 search_memory 参数失败', jsonError)
      }
      const tableLabel = args.table ? `(${args.table})` : ''
      const queryLabel = (args.query ?? '').toString().trim().slice(0, 40)
      setToolStatus(
        queryLabel
          ? `🔍 正在搜索记忆库${tableLabel}：${queryLabel}…`
          : '🔍 正在搜索记忆库…',
      )
      const { data, error } = await client.functions.invoke('search_memory', {
        body: {
          query: args.query,
          count: args.count,
          category: args.category,
          table: args.table,
          tags: args.tags,
          days: args.days,
          after: args.after,
          before: args.before,
        },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'search_chat_history': {
      let args: { keywords?: unknown; count?: number; days?: number } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 search_chat_history 参数失败', jsonError)
      }
      const kws = Array.isArray(args.keywords)
        ? args.keywords
            .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
            .map((k) => k.trim())
            .slice(0, 8)
        : []
      if (kws.length === 0) {
        return JSON.stringify({ error: 'keywords 不能为空' })
      } else {
        setToolStatus(`🗂 搜聊天原文：${kws.join(' ')}…`)
        const { data, error } = await client.rpc('search_chat_messages', {
          query_keywords: kws,
          match_count: Math.max(1, Math.min(50, Number(args.count) || 20)),
          filter_after:
            typeof args.days === 'number' && args.days > 0
              ? new Date(Date.now() - args.days * 86400000).toISOString()
              : null,
          filter_before: null,
        })
        return error
          ? JSON.stringify({ error: error.message })
          : JSON.stringify({ matches: data ?? [] })
      }
    }
    case 'search_handoff': {
      let args: { query?: string; count?: number } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 search_handoff 参数失败', jsonError)
      }
      const queryLabel = (args.query ?? '').toString().trim().slice(0, 40)
      setToolStatus(
        queryLabel
          ? `📜 正在翻交接信：${queryLabel}…`
          : '📜 正在翻交接信…',
      )
      const { data, error } = await client.functions.invoke('search_handoff', {
        body: {
          query: args.query,
          count: args.count,
        },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'web_search': {
      let args: { query?: string; max_results?: number } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 web_search 参数失败', jsonError)
      }
      const queryLabel = (args.query ?? '').toString().trim().slice(0, 40)
      setToolStatus(
        queryLabel
          ? `🌐 正在搜索网络：${queryLabel}…`
          : '🌐 正在搜索网络…',
      )
      const { data, error } = await client.functions.invoke('web_search', {
        body: {
          query: args.query,
          max_results: args.max_results,
        },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'web_fetch': {
      let args: { url?: string } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 web_fetch 参数失败', jsonError)
      }
      const urlLabel = (args.url ?? '').slice(0, 50)
      setToolStatus(`🌐 正在读取网页：${urlLabel}…`)
      const { data, error } = await client.functions.invoke('web_fetch', {
        body: { url: args.url },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'read_repo_file': {
      let args: { path?: string; start_line?: number; end_line?: number } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 read_repo_file 参数失败', jsonError)
      }
      setToolStatus(`📄 正在读取代码：${(args.path ?? '').slice(0, 40)}…`)
      const { data, error } = await client.functions.invoke('repo_read', {
        body: { path: args.path, start_line: args.start_line, end_line: args.end_line },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'search_repo_code': {
      let args: { query?: string } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 search_repo_code 参数失败', jsonError)
      }
      setToolStatus(`🔍 正在搜索代码：${(args.query ?? '').slice(0, 30)}…`)
      const { data, error } = await client.functions.invoke('repo_search', {
        body: { query: args.query },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    case 'search_stickers': {
      let args: { query?: string; count?: number; pack?: string } = {}
      try {
        args = JSON.parse(tool.arguments || '{}') as typeof args
      } catch (jsonError) {
        console.warn('解析 search_stickers 参数失败', jsonError)
      }
      setToolStatus(`🖼 正在搜索表情包：${(args.query ?? '').slice(0, 20)}…`)
      const { data, error } = await client.functions.invoke('search_stickers', {
        body: { query: args.query, count: args.count, pack: args.pack },
      })
      return error
        ? JSON.stringify({ error: error.message ?? String(error) })
        : JSON.stringify(data ?? {})
    }
    default:
      return undefined
  }
}
