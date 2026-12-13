import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildAutoRecallQuery } from '../src/chat/recallQuery.ts'
import { buildKeywords, directAutoRecall, isAutoRecall } from '../supabase/functions/search_memory/recallPolicy.ts'

test('automatic recall ignores filler and resolves a short follow-up with nearby user context', () => {
  assert.equal(buildAutoRecallQuery('嗯嗯\n好呀！', ['聊聊去年去青岛的事']), '')
  assert.equal(buildAutoRecallQuery('那次呢？', []), '')
  assert.equal(
    buildAutoRecallQuery('那次呢？', ['嗯嗯嗯嗯嗯', '聊聊去年去青岛的事']),
    '那次呢？ · 前面在聊：聊聊去年去青岛的事',
  )
  assert.equal(
    buildAutoRecallQuery('还记得去年在青岛过生日的事吗？', ['晚上要吃什么']),
    '还记得去年在青岛过生日的事吗？',
  )
})

test('automatic calls from new and existing clients accept direct semantic hits only', () => {
  assert.ok(isAutoRecall({ mode: 'auto' }))
  assert.ok(isAutoRecall({ lean: true, exclude_locked: true }))
  assert.ok(!isAutoRecall({ mode: 'manual', lean: true, exclude_locked: true }))
  assert.ok(!isAutoRecall({ lean: true }))
  const exact = { id: 1, similarity: 0.5 }
  assert.deepEqual(directAutoRecall([
    exact,
    { id: 2, similarity: 0.49 },
    { id: 3, similarity: 0.8, recall_path: 'shared_tags' },
    { id: 4 },
  ]), [exact])
})

test('manual search favors specific keywords and preserves deliberate single-character lookup', () => {
  assert.deepEqual(buildKeywords('猫'), ['猫'])
  const terms = buildKeywords('还记得我们之前聊过的青岛吗？ Nimbus_test')
  assert.ok(terms.includes('青岛'))
  assert.ok(terms.includes('nimbus_test'))
  assert.ok(!terms.includes('记得'))
  assert.ok(!terms.includes('我们'))
  assert.ok(!terms.includes('之前'))
})

test('a recall is suppressed while its text is visible and can return after compression', async () => {
  const { pickVisibleRecall } = await import('../src/chat/recallQuery.ts')
  const memory = { snippet: '她现在也可以喝少量冰饮', line: '(2026-12-03) 她现在也可以喝少量冰饮' }
  assert.deepEqual(pickVisibleRecall([memory], ['[相关记忆] ' + memory.line], 3), [])
  assert.deepEqual(pickVisibleRecall([memory], ['那次后来怎么说的'], 3), [memory])
  assert.deepEqual(pickVisibleRecall([memory, memory], [], 3), [memory])
})

test('weekly proposals require evidence on two real diary dates and remove exact duplicates', async () => {
  const { elapsedWeekStart, reviewedPatterns } = await import('../supabase/functions/weekly_consolidate/patterns.ts')
  const valid = { content: '她准备重要考试时，喜欢先把复习任务列成短清单。', dates: ['2026-12-09', '2026-12-04'] }
  assert.deepEqual(reviewedPatterns([
    { ...valid, dates: ['2026-12-09', '2026-12-09'] },
    { ...valid, dates: ['2026-12-09', '2026-12-08'] },
    valid,
    valid,
  ], [], ['2026-12-04', '2026-12-09']), [{ ...valid, dates: ['2026-12-04', '2026-12-09'] }])
  assert.deepEqual(reviewedPatterns([valid], [valid.content], valid.dates), [])
  assert.equal(elapsedWeekStart('2026-12-13'), '2026-12-07')
})

test('embedding client reorders by index and rejects incomplete provider batches', async (t) => {
  const { embedMemoryTexts } = await import('../supabase/functions/_shared/memoryEmbedding.ts')
  const a = Array.from({ length: 1024 }, () => 1)
  const b = Array.from({ length: 1024 }, () => 2)
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: [{ index: 1, embedding: b }, { index: 0, embedding: a }],
  }))
  assert.deepEqual(await embedMemoryTexts(['旧事', '新事'], 'mock'), [a, b])
  mocked.mock.mockImplementation(async () => Response.json({ data: [{ index: 1, embedding: b }] }))
  await assert.rejects(embedMemoryTexts(['旧事', '新事'], 'mock'), /数量或维度/)
})
