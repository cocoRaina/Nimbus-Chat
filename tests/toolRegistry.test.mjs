import test from 'node:test'
import assert from 'node:assert/strict'
import * as schemas from '../src/tools/definitions.ts'
import { registry, toolsByName, foregroundTools, backgroundTools } from '../src/tools/registry.ts'
import { executeCompanionTool } from '../src/chat/executeCompanionTool.ts'

const names = list => list.map(schema => schema.function.name)
test('each static schema is registered once and shared handlers have a dispatch target', () => {
  assert.equal(toolsByName.size, registry.length)
  assert.deepEqual(new Set(registry.map(row => row.schema)), new Set(Object.values(schemas)))
  for (const entry of registry) {
    assert.equal(Boolean(entry.handler), entry.background === 'companion', entry.schema.function.name)
  }
})

test('basic prompts and background workers keep their order and scope', () => {
  const full = { cloud: true, native: true, vps: true }
  assert.deepEqual(names(foregroundTools(full, true)), ['write_chat_file', 'manage_checklist'])
  assert.deepEqual(names(backgroundTools('worker')), [
    'manage_checklist', 'search_memory', 'search_chat_history', 'write_chat_file', 'schedule_proactive_message',
  ])
  assert.deepEqual(names(backgroundTools('read')), ['search_handoff', 'web_search', 'web_fetch', 'search_stickers'])
  for (const row of registry) {
    if (row.group === 'vps' || (row.group === 'native' && row.schema !== schemas.TOOL_SCHEDULE_PROACTIVE)) {
      assert.equal(row.background, undefined)
    }
  }
})

test('shared dispatch keeps bookmark reads independent of database and skips other tools', async () => {
  const call = name => executeCompanionTool({ function: { name, arguments: '{"action":"list"}' } },
    { listMemoryBookmarks: async () => [] })
  assert.equal(await call('vps_status'), undefined)
  assert.equal(await call('memory_bookmark'), '[]')
})
