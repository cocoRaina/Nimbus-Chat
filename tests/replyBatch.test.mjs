import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReplyBatch } from '../src/chat/replyBatch.ts'

const advance = async (mock, ms) => {
  mock.timers.tick(ms)
  await Promise.resolve()
  await Promise.resolve()
}

test('groups consecutive sends and waits until typing has stopped for five seconds', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  const batch = createReplyBatch({ isBusy: () => false, reply: async id => { calls.push(id) } })
  batch.arm('a')
  await advance(mock, 3000)
  batch.arm('a')
  await advance(mock, 4000)
  batch.activity()
  await advance(mock, 4999)
  assert.deepEqual(calls, [])
  await advance(mock, 1)
  assert.deepEqual(calls, ['a'])
})

test('switching conversations keeps both batches and waits for the first reply', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  const first = Promise.withResolvers()
  let busy = true
  const batch = createReplyBatch({
    isBusy: () => busy,
    reply: async id => {
      calls.push(id)
      if (id === 'a') await first.promise
    },
  })
  batch.arm('a')
  batch.arm('b')
  assert.deepEqual(calls, [])
  busy = false
  await advance(mock, 5000)
  assert.deepEqual(calls, ['a'])
  await advance(mock, 5000)
  assert.deepEqual(calls, ['a'])
  first.resolve()
  await advance(mock, 0)
  assert.deepEqual(calls, ['a', 'b'])
})

test('cancelling one conversation leaves the other batch queued', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  let busy = true
  const batch = createReplyBatch({ isBusy: () => busy, reply: async id => { calls.push(id) } })
  batch.arm('a')
  batch.arm('b')
  batch.cancel('a')
  busy = false
  await advance(mock, 5000)
  assert.deepEqual(calls, ['b'])
  batch.arm('c')
  batch.clear()
  await advance(mock, 5000)
  assert.deepEqual(calls, ['b'])
})

test('a background reply holds the next batch and flushes the accumulated message IDs once', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  let running = true
  const batch = createReplyBatch({
    isBusy: (session) => running && session === 'chat',
    reply: async (session, ids) => { calls.push([session, ids]) },
  })
  batch.arm('chat', 'first')
  await advance(mock, 2000)
  batch.arm('chat', 'second')
  batch.arm('chat', 'second')
  await advance(mock, 5000)
  assert.deepEqual(calls, [])
  running = false
  await advance(mock, 5000)
  assert.deepEqual(calls, [['chat', ['first', 'second']]])
})

test('a busy background session does not hold up another conversation', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  let busy = true
  const batch = createReplyBatch({
    isBusy: id => id === 'a' && busy,
    reply: async (id, ids) => { calls.push([id, ids]) },
  })
  batch.arm('a', 'a1')
  batch.arm('b', 'b1')
  await advance(mock, 5000)
  assert.deepEqual(calls, [['b', ['b1']]])
  busy = false
  await advance(mock, 1000)
  assert.deepEqual(calls, [['b', ['b1']], ['a', ['a1']]])
})
