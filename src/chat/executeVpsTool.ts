import type { StreamingToolCall } from './chatRequest'
import { vfetch, isVpsConfigured } from '../storage/vpsConfig'

export async function executeVpsTool(tc: StreamingToolCall, setToolStatus: (value: string) => void) {
  if (!isVpsConfigured()) return JSON.stringify({ error: `unsupported tool: ${tc.function.name}` })
  if (tc.function.name === 'vps_browse') {
    setToolStatus('🌐 Browsing…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/browser/fetch', {
      method: 'POST',
      body: JSON.stringify({ url: args.url, extractText: true, waitFor: args.waitFor }),
    })
    const data = await res.json()
    return JSON.stringify(res.ok ? data : { error: data.error || `Error ${res.status}` })
  } else if (tc.function.name === 'vps_status') {
    setToolStatus('📊 Checking VPS…')
    const res = await vfetch('/api/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_exec_sql') {
    setToolStatus('🗄 Running SQL…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/db/query', {
      method: 'POST',
      body: JSON.stringify({ sql: args.sql }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_file_read') {
    setToolStatus('📄 Reading file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/read', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_git_status') {
    setToolStatus('🔀 Git status…')
    const res = await vfetch('/api/git/status')
    return JSON.stringify(res.ok ? await res.json() : { error: `Error ${res.status}` })
  } else if (tc.function.name === 'vps_file_write') {
    setToolStatus('📝 Writing file…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/file/write', {
      method: 'POST',
      body: JSON.stringify({ filePath: args.filePath, content: args.content }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_exec') {
    setToolStatus('⚙️ Running command…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/exec', {
      method: 'POST',
      body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms, auto_background: true }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_service_restart') {
    setToolStatus('♻️ Restarting service…')
    const args = JSON.parse(tc.function.arguments || '{}')
    try {
      const res = await vfetch('/api/service/restart', {
        method: 'POST',
        body: JSON.stringify({ name: args.name }),
      })
      return JSON.stringify(await res.json())
    } catch {
      // Connection drops as the service is replaced — that's expected/success.
      return JSON.stringify({
        ok: true,
        message: 'Restart command sent; connection dropped as service restarts (expected).',
      })
    }
  } else if (tc.function.name === 'vps_exec_async') {
    setToolStatus('🚀 Starting background task…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/exec/async', {
      method: 'POST',
      body: JSON.stringify({ command: args.command, timeout_ms: args.timeout_ms, detach: args.detach }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_task_status') {
    setToolStatus('📋 Checking task…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch(`/api/exec/status/${encodeURIComponent(args.id)}`)
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_task_kill') {
    setToolStatus('🛑 Killing task…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch(`/api/exec/kill/${encodeURIComponent(args.id)}`, { method: 'POST' })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_llm_call') {
    setToolStatus('🤖 Calling sub-model…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/llm/call', {
      method: 'POST',
      body: JSON.stringify({
        prompt: args.prompt,
        model: args.model,
        system: args.system,
        max_tokens: args.max_tokens,
        temperature: args.temperature,
      }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_create') {
    setToolStatus('📅 Creating schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/create', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, cron: args.cron, task: args.task }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_list') {
    setToolStatus('📋 Listing schedules…')
    const res = await vfetch('/api/schedule/list')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_schedule_delete') {
    setToolStatus('🗑 Deleting schedule…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/schedule/delete', {
      method: 'POST',
      body: JSON.stringify({ id: args.id }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_notify') {
    setToolStatus('🔔 Sending notification…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/notify/send', {
      method: 'POST',
      body: JSON.stringify({ title: args.title, body: args.body, priority: args.priority }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_write') {
    setToolStatus('📓 Writing journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/journal/write', {
      method: 'POST',
      body: JSON.stringify({ type: args.type, content: args.content, tags: args.tags }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_journal_read') {
    setToolStatus('📖 Reading journal…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const params = new URLSearchParams()
    if (args.type) params.set('type', args.type)
    if (args.tag) params.set('tag', args.tag)
    if (args.search) params.set('search', args.search)
    if (args.limit) params.set('limit', String(args.limit))
    const qs = params.toString()
    const res = await vfetch(`/api/journal/read${qs ? '?' + qs : ''}`)
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_search') {
    setToolStatus('🔍 Searching code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/search', {
      method: 'POST',
      body: JSON.stringify({
        pattern: args.pattern,
        path: args.path,
        glob: args.glob,
        context: args.context,
      }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_find') {
    setToolStatus('📂 Finding files…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/find', {
      method: 'POST',
      body: JSON.stringify({ pattern: args.pattern, searchPath: args.searchPath, type: args.type }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'vps_code_edit') {
    setToolStatus('✏️ Editing code…')
    const args = JSON.parse(tc.function.arguments || '{}')
    const res = await vfetch('/api/code/edit', {
      method: 'POST',
      body: JSON.stringify({
        filePath: args.filePath,
        oldString: args.oldString,
        newString: args.newString,
        replaceAll: args.replaceAll,
      }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_list_tools') {
    setToolStatus('🧰 读取 curwe 工具…')
    const res = await vfetch('/api/curwe/tools')
    return JSON.stringify(await res.json())
  } else if (tc.function.name === 'curwe_tool') {
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🧰 curwe: ${(args.name ?? '').slice(0, 40)}…`)
    const res = await vfetch('/api/curwe/call', {
      method: 'POST',
      body: JSON.stringify({ name: args.name, arguments: args.arguments ?? {} }),
    })
    return JSON.stringify(await res.json())
  } else if (tc.function.name.startsWith('mcp__')) {
    // Route an MCP tool call back to its server via the backend.
    const args = JSON.parse(tc.function.arguments || '{}')
    setToolStatus(`🔌 ${tc.function.name.replace(/^mcp__[^_]+__/, '')}…`)
    const res = await vfetch('/api/mcp/call', {
      method: 'POST',
      body: JSON.stringify({ name: tc.function.name, arguments: args }),
    })
    return JSON.stringify(await res.json())
  } else {
    return JSON.stringify({ error: `unsupported tool: ${tc.function.name}` })
  }
}
