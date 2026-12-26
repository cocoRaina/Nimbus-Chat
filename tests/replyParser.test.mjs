import assert from 'node:assert/strict'
import test from 'node:test'
import { createReplyParser } from '../src/chat/replyParser.ts'
import { buildToolDigest } from '../src/chat/toolDigest.ts'
import { parseApiError } from '../src/chat/parseApiError.ts'

test('reply content survives every split point in both tag formats', () => {
  for (const tag of ['think', 'thinking']) {
    const input = '前<' + tag + '>A</' + tag + '>后'
    for (let i = 0; i <= input.length; i++) {
      const parser = createReplyParser()
      const parts = [input.slice(0, i), input.slice(i)].map(parser.splitReasoningFromContent)
      assert.equal(parts.map(p => p.contentChunk).join(''), '前后')
      assert.equal(parts.map(p => p.reasoningChunk).join(''), 'A')
    }
  }
})

test('tool rounds are isolated, including incomplete tags', () => {
  const previous = createReplyParser()
  previous.splitReasoningFromContent('<think>unfinished')
  const next = createReplyParser()
  assert.equal(next.splitReasoningFromContent('hello').contentChunk, 'hello')
  assert.deepEqual(next.splitEmbeddedCloseTag('a</thi'), { reasoning: 'a', leftover: '' })
  assert.deepEqual(next.splitEmbeddedCloseTag('nk>b'), { reasoning: '', leftover: 'b' })
  assert.equal(next.collectReasoningFromObject({ reasoning_content: 'x' }).text, 'x')
})

test('tool replay text stays stable and API failures remain readable', () => {
  assert.equal(buildToolDigest([{ name: 'lookup', args: {}, result: 'ok' }]), 'lookup({}) → ok')
  assert.equal(parseApiError('Failed to fetch'), '网络连接失败，请检查网络')
})
