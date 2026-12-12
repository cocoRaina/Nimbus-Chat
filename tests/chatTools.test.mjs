import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executeReadTool } from '../src/chat/executeReadTool.ts'
import { buildToolResult } from '../src/chat/toolResult.ts'

test('searches memory once and returns its result under the original tool call ID', async () => {
  const calls = []
  const statuses = []
  const client = {
    functions: {
      async invoke(name, { body }) {
        calls.push({ name, body })
        return { data: { matches: ['日记'] }, error: null }
      },
    },
  }
  const call = {
    id: 'search-1',
    function: { name: 'search_memory', arguments: '{"query":"日记","count":3}' },
  }
  const output = await executeReadTool(client, call.function, status => statuses.push(status))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'search_memory')
  assert.equal(calls[0].body.query, '日记')
  assert.equal(calls[0].body.count, 3)
  assert.match(statuses[0], /日记/)

  const { message, record } = buildToolResult(call, output, Date.now())
  assert.deepEqual(message, { role: 'tool', tool_call_id: 'search-1', content: '{"matches":["日记"]}' })
  assert.deepEqual(record.result, { matches: ['日记'] })
})

test('leaves other tools to their existing handlers and preserves search errors', async () => {
  const client = { functions: { invoke: async () => ({ error: { message: 'unavailable' } }) } }
  const status = () => {}
  assert.equal(await executeReadTool(client, { name: 'write_diary', arguments: '{}' }, status), undefined)
  assert.equal(await executeReadTool(null, { name: 'search_memory', arguments: '{}' }, status), undefined)
  assert.equal(
    await executeReadTool(client, { name: 'search_memory', arguments: '{}' }, status),
    '{"error":"unavailable"}',
  )
})

test('runs one tool round and one final model round, preserving result order', async () => {
  const { runChatRounds, runToolCalls } = await import('../src/chat/runChatRounds.ts')
  const signal = new AbortController().signal
  const steps = []
  const result = await runChatRounds(8, signal, async iteration => {
    steps.push(`model-${iteration}`)
    if (iteration === 2) return 'done'
    await runToolCalls({
      calls: [{ id: 'one', type: 'function', function: { name: 'read', arguments: '{}' } }],
      execute: async () => { steps.push('tool'); return 'result' },
      onResult: ({ message }) => steps.push(message.tool_call_id),
      setToolStatus: () => {},
      signal,
    })
    return 'continue'
  })
  assert.deepEqual(steps, ['model-1', 'tool', 'one', 'model-2'])
  assert.deepEqual(result, { iteration: 2, completed: true })
})

test('stopping during a tool preserves its result and skips remaining calls and rounds', async () => {
  const { runChatRounds, runToolCalls } = await import('../src/chat/runChatRounds.ts')
  const controller = new AbortController()
  const results = []
  let executions = 0
  const tool = { type: 'function', function: { name: 'write', arguments: '{}' } }
  await assert.rejects(runChatRounds(8, controller.signal, async () => {
    await runToolCalls({
      calls: [{ ...tool, id: 'one' }, { ...tool, id: 'two' }],
      signal: controller.signal,
      setToolStatus: () => {},
      execute: async () => {
        executions++
        controller.abort()
        return 'saved'
      },
      onResult: ({ message }) => results.push(message.tool_call_id),
    })
    return 'continue'
  }), { name: 'AbortError' })
  assert.equal(executions, 1)
  assert.deepEqual(results, ['one'])
})

test('reports an exhausted model-round budget for the text-only finalizer', async () => {
  const { runChatRounds } = await import('../src/chat/runChatRounds.ts')
  const signal = new AbortController().signal
  const result = await runChatRounds(8, signal, async () => 'continue')
  assert.deepEqual(result, { iteration: 8, completed: false })
})
