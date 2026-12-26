// Compact, frozen one-liner describing a turn's tool calls. Persistent
// history never replays real tool_use/tool_result blocks (they'd bloat the
// cached prefix and drag the thinking-signature replay rules across turns —
// see docs/caching.md §7), so without this the model has no memory of having
// called a tool at all: next turn it re-searches the same memories and
// re-saves / re-schedules duplicates. The digest is generated once at save
// time and stored in message meta (like moodNarration / image captions), so
// replay is byte-stable; old messages without a stored digest replay
// unchanged, meaning shipping this does not invalidate any existing cache
// prefix.
export const buildToolDigest = (
  records: Array<{ name: string; args: unknown; result: unknown; timestamp?: string }>,
): string => {
  const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s)
  const asStr = (v: unknown) => {
    if (typeof v === 'string') return v
    try {
      return JSON.stringify(v)
    } catch {
      return String(v)
    }
  }
  const lines = records
    .map((r) => `${r.name}(${clip(asStr(r.args), 160)}) → ${clip(asStr(r.result), 200)}`)
    .join('；')
  // Bake the call time into the digest itself. The surrounding user messages
  // carry frozen [当前时间] prefixes on the replay path, but the compression
  // path feeds *stored* content (no time prefixes) to the summarizer — an
  // undated "写过日记" in a summary would make the model think today's diary
  // is already done and skip it forever. All calls in one turn share one stamp.
  const rawStamp = records[0]?.timestamp
  const stampDate = rawStamp ? new Date(rawStamp) : null
  const stamp =
    stampDate && !Number.isNaN(stampDate.getTime())
      ? stampDate.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
      : ''
  return stamp ? `${stamp} ${lines}` : lines
}
