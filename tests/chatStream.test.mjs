import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChatStream } from '../src/chat/ChatStream.ts'
import { readChatEvents } from '../src/chat/readChatEvents.ts'

test('chat stream survives a brief idle period and aborts a stalled connection', ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setInterval'] })
  mock.method(console, 'warn', () => {})
  const stream = new ChatStream()

  mock.timers.tick(12_000)
  assert.equal(stream.signal.aborted, false)

  mock.timers.tick(172_000)
  assert.equal(stream.signal.aborted, true)
  assert.equal(stream.stallReason, 'connection')
})

test('returning to the foreground cancels a stream after eight seconds without data', ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const stream = new ChatStream()

  mock.timers.tick(8_000)
  stream.markChunk()
  mock.timers.tick(8_000)
  stream.checkOnForeground()
  assert.equal(stream.signal.aborted, false)

  mock.timers.tick(1)
  stream.checkOnForeground()
  assert.equal(stream.signal.aborted, true)
})

test('heartbeats keep the connection active but cannot prevent a content timeout', ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setInterval'] })
  mock.method(console, 'warn', () => {})
  const stream = new ChatStream()

  for (let elapsed = 0; elapsed < 300_000; elapsed += 60_000) {
    mock.timers.tick(60_000)
    stream.markChunk()
  }
  assert.equal(stream.signal.aborted, false)

  mock.timers.tick(4_000)
  assert.equal(stream.signal.aborted, true)
  assert.equal(stream.stallReason, 'content')
})

test('manual abort preserves the cancellation reason after the timeout window', ({ mock }) => {
  mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const stream = new ChatStream()

  stream.abort()
  mock.timers.tick(360_000)

  assert.equal(stream.signal.aborted, true)
  assert.equal(stream.stallReason, null)
})

test('reads SSE across UTF-8 and event boundaries and stops at DONE', async () => {
  const encoded = new TextEncoder().encode(': heartbeat\r\n\r\ndata: 你\r\n\r\ndata: [DONE]\n\ndata: ignored\n\n')
  const chunks = Array.from(encoded, (byte) => Uint8Array.of(byte))
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  let chunksRead = 0
  const messages = []

  for await (const message of readChatEvents(body, () => { chunksRead++ })) {
    messages.push(message)
  }

  assert.deepEqual(messages, ['你'])
  assert.ok(chunksRead < chunks.length)
  assert.equal(body.locked, false)
})
