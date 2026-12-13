const filler = /^(?:知道了|明白了|收到|可以|okk?|[嗯哦噢啊哈嘿好对行呀呢啦喔])+$/i
const shortReference = /^(?:那次|那天|那时候|那件事|那个|那后来|后来|然后|当时|她呢|他呢|它呢|那你呢|那我呢)/

const signal = (text: string) => text.replace(/[\s\p{P}\p{S}]/gu, '')
const isFiller = (text: string) => {
  const value = signal(text)
  return !value || filler.test(value)
}

export function buildAutoRecallQuery(content: string, previousUserTexts: string[]) {
  const parts = content.trim().split(/\n+/).filter((part) => !isFiller(part))
  if (!parts.length) return ''
  const latest = parts.join(' ')
  const normalized = signal(latest)
  if (normalized.length <= 20 && shortReference.test(normalized)) {
    const earlier = previousUserTexts.find((text) => signal(text).length >= 5 && !isFiller(text))
    return earlier ? `${latest} · 前面在聊：${earlier.trim().slice(-180)}` : ''
  }
  return normalized.length >= 5 ? latest : ''
}

export function pickVisibleRecall<T extends { snippet: string }>(rows: T[], context: string[], limit: number): T[] {
  const normalize = (text: string) => text.replace(/\s+/g, '').toLowerCase()
  const visible = context.map(normalize)
  const picked: T[] = []
  for (const row of rows) {
    if (picked.length >= limit) break
    const snippet = normalize(row.snippet)
    if (!snippet || visible.some((text) => text.includes(snippet))) continue
    picked.push(row)
    visible.push(snippet)
  }
  return picked
}
