const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function messageDeleteFilter(messageIds: string[]): string {
  const ids = [...new Set(messageIds.filter(Boolean))]
  if (ids.length === 0) return ''

  const serverIds = ids.filter(id => UUID.test(id))
  const quoted = ids.map(id => '"' + id.replace(/["\\]/g, '\\$&') + '"')
  const clientFilter = 'client_id.in.(' + quoted.join(',') + ')'
  return serverIds.length ? 'id.in.(' + serverIds.join(',') + '),' + clientFilter : clientFilter
}
