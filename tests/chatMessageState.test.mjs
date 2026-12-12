import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeMessages, updateMessage } from '../src/chat/messageState.ts'

const at = '2026-12-12T00:00:00.000Z'
const message = (id, sessionId = 'a', overrides = {}) => ({
  id, sessionId, role: 'user', content: id, createdAt: at, clientCreatedAt: at, ...overrides,
})

test('updates only the requested message when older rows have no client ID', () => {
  const original = [message('one'), message('two'), message('three', 'b')]
  const updated = updateMessage(original, { ...original[1], content: 'changed' })
  assert.equal(updated[0], original[0])
  assert.equal(updated[2], original[2])
  assert.equal(updated[1].content, 'changed')
  assert.equal(updateMessage(original, message('missing')), original)
})

test('confirms an optimistic message once and also reconciles same-count changes', () => {
  const local = [message('local', 'a', { clientId: 'local', pending: true })]
  const confirmed = message('remote', 'a', { clientId: 'local', content: 'confirmed', pending: false })
  const merged = mergeMessages(local, [confirmed, { ...confirmed, content: 'edited remotely' }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 'remote')
  assert.equal(merged[0].content, 'edited remotely')
  assert.equal(mergeMessages(merged, [{ ...merged[0] }]), merged)
})

test('matches client IDs only within the same session', () => {
  const local = [message('local', 'a', { clientId: 'same' })]
  const merged = mergeMessages(local, [message('remote', 'b', { clientId: 'same' })])
  assert.equal(merged.length, 2)
  assert.equal(merged[0], local[0])
})
