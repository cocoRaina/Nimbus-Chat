import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBackStack } from '../src/navigation/backStack.ts'
import { createForegroundGate } from '../src/navigation/foregroundGate.ts'

test('back prefers the highest layer, then the most recently opened peer', () => {
  const stack = createBackStack()
  const closed = []
  const removeCamera = stack.register(0, () => closed.push('camera'))
  const removeFirst = stack.register(10, () => closed.push('first'))
  const removeSecond = stack.register(10, () => closed.push('second'))
  assert.equal(stack.consume(), true)
  removeSecond()
  stack.consume()
  removeFirst()
  stack.consume()
  removeCamera()
  assert.equal(stack.consume(), false)
  assert.deepEqual(closed, ['second', 'first', 'camera'])
})

test('visibility and native activation trigger one refresh regardless of event order', () => {
  let refreshes = 0
  const gate = createForegroundGate(() => { refreshes++ })
  gate.observe(true)
  gate.observe(true, true)
  assert.equal(refreshes, 1)

  gate.observe(true, false)
  gate.observe(false)
  gate.observe(true)
  assert.equal(refreshes, 1)
  gate.observe(true, true)
  assert.equal(refreshes, 2)

  gate.observe(false)
  gate.observe(false, false)
  gate.observe(false, true)
  gate.observe(true)
  assert.equal(refreshes, 3)
})

test('web visibility works without native events', () => {
  let refreshes = 0
  const gate = createForegroundGate(() => { refreshes++ })
  gate.observe(true)
  gate.observe(false)
  gate.observe(true)
  assert.equal(refreshes, 2)
})
