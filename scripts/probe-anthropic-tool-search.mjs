import assert from 'node:assert/strict'

const search = { type: 'tool_search_tool_regex_20251119', name: 'tool_search_tool_regex' }
const album = {
  name: 'browse_album',
  description: 'Return the title of a synthetic, read-only sample photo album.',
  input_schema: { type: 'object', properties: {}, additionalProperties: false },
  defer_loading: true,
}
const fakeAlbum = { title: 'Nimbus sample album' }
const searchId = 'srvtoolu_probe'
const callId = 'toolu_probe'

async function probe(send, model, report = () => {}) {
  const base = {
    model,
    max_tokens: 512,
    tools: [search, album],
    system: [{
      type: 'text',
      text: 'This is a tool discovery test. Use tool search to discover browse_album, call it, then reply with the title returned by the tool. If you already have a result from browse_album, do not search or call it again. Reply with the title and stop.',
      cache_control: { type: 'ephemeral' },
    }],
  }
  const messages = [{ role: 'user', content: 'Find the browse_album tool and tell me the title from it.' }]
  const first = await send({ ...base, messages })
  report(1, first)
  assert.ok(Array.isArray(first.content), 'First response has no native content array')
  assert.ok(first.content.some(block => block.type === 'server_tool_use' && block.name === search.name),
    'No native tool-search call in the response')
  assert.ok(first.content.some(block => block.type === 'tool_search_tool_result' &&
    block.content?.tool_references?.some(reference => reference.tool_name === album.name)),
  'Native tool search did not discover browse_album')
  const call = first.content.find(block => block.type === 'tool_use' && block.name === album.name)
  assert.ok(call?.id, 'Claude discovered the album tool but did not call it')
  assert.equal(first.stop_reason, 'tool_use')

  // Replay the native assistant blocks in their original order, including the
  // search result and its references. The local album result is synthetic.
  const second = await send({
    ...base,
    messages: [
      ...messages,
      { role: 'assistant', content: first.content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(fakeAlbum) }] },
    ],
  })
  report(2, second)
  assert.equal(second.stop_reason, 'end_turn')
  const reply = second.content?.filter(block => block.type === 'text').map(block => block.text).join(' ')
  assert.ok(reply?.includes(fakeAlbum.title), 'Final reply did not use the synthetic album result')

  return [first, second].map(({ usage }) => ({
    input: usage?.input_tokens ?? null,
    cacheRead: usage?.cache_read_input_tokens ?? null,
    cacheWrite: usage?.cache_creation_input_tokens ?? null,
  }))
}

function createMock() {
  let firstTools
  const content = [
    { type: 'server_tool_use', id: searchId, name: search.name, input: { query: 'browse_album' } },
    { type: 'tool_search_tool_result', tool_use_id: searchId, content: {
      type: 'tool_search_tool_search_result',
      tool_references: [{ type: 'tool_reference', tool_name: album.name }],
    } },
    { type: 'tool_use', id: callId, name: album.name, input: {} },
  ]
  return async (body) => {
    const payload = JSON.parse(JSON.stringify(body))
    if (payload.messages.length === 1) {
      assert.deepEqual(payload.tools, [search, album])
      firstTools = payload.tools
      return { content, stop_reason: 'tool_use' }
    }
    assert.deepEqual(payload.tools, firstTools)
    assert.deepEqual(payload.messages[1].content, content)
    assert.deepEqual(payload.messages[2].content, [
      { type: 'tool_result', tool_use_id: callId, content: JSON.stringify(fakeAlbum) },
    ])
    return { content: [{ type: 'text', text: fakeAlbum.title }], stop_reason: 'end_turn' }
  }
}

async function main() {
  if (process.argv[2] === '--mock') {
    await probe(createMock(), 'claude-probe')
    console.log('Mock passed: native discovery, album call, exact replay, final reply.')
    return
  }

  const { NIMBUS_PROBE_MESSAGES_URL, NIMBUS_PROBE_API_KEY, NIMBUS_PROBE_MODEL } = process.env
  if (!NIMBUS_PROBE_MESSAGES_URL || !NIMBUS_PROBE_API_KEY || !NIMBUS_PROBE_MODEL) {
    throw new Error('Set NIMBUS_PROBE_MESSAGES_URL, NIMBUS_PROBE_API_KEY and NIMBUS_PROBE_MODEL for a live test, or pass --mock.')
  }
  const endpoint = new URL(NIMBUS_PROBE_MESSAGES_URL)
  assert.equal(endpoint.protocol, 'https:', 'The live test requires HTTPS')
  assert.equal(endpoint.username + endpoint.password, '', 'Use a URL without embedded credentials')
  const auth = process.env.NIMBUS_PROBE_AUTH === 'bearer'
    ? { authorization: `Bearer ${NIMBUS_PROBE_API_KEY}` }
    : { 'x-api-key': NIMBUS_PROBE_API_KEY }
  const usage = await probe(async (body) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
      redirect: 'error',
    })
    if (!response.ok) throw new Error(`The relay returned HTTP ${response.status}`)
    return response.json()
  }, NIMBUS_PROBE_MODEL, (round, { stop_reason, content, usage }) => {
    console.log(JSON.stringify({
      round,
      stopReason: stop_reason,
      blocks: content?.map(({ type, name }) => ({ type, name })),
      input: usage?.input_tokens ?? null,
      cacheRead: usage?.cache_read_input_tokens ?? null,
      cacheWrite: usage?.cache_creation_input_tokens ?? null,
    }))
  })
  console.log(JSON.stringify({ nativeToolSearch: 'passed', usage }, null, 2))
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
