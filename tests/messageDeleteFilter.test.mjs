import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messageDeleteFilter } from '../src/chat/messageDeleteFilter.ts'

test('matches UUIDs by server or client ID and keeps local IDs out of the UUID filter', () => {
  const id = '10000000-0000-0000-0000-000000000001'
  assert.equal(
    messageDeleteFilter([id, id, 'local-001']),
    'id.in.(' + id + '),client_id.in.("' + id + '","local-001")',
  )
})

test('quotes legacy client IDs so punctuation cannot change the filter', () => {
  assert.equal(
    messageDeleteFilter(['old,id', 'quote"slash\\']),
    'client_id.in.("old,id","quote\\"slash\\\\")',
  )
  assert.equal(messageDeleteFilter(['']), '')
})
