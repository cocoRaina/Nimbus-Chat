export const autoRecallMinimum = 0.50

export function isAutoRecall(payload: { mode?: string; lean?: boolean; exclude_locked?: boolean }) {
  // Already-installed clients identify automatic recall with these two flags.
  return payload.mode === 'auto' ||
    (payload.mode === undefined && payload.lean === true && payload.exclude_locked === true)
}

export function directAutoRecall<T extends { similarity?: unknown; recall_path?: string }>(rows: T[]) {
  return rows.filter(({ similarity, recall_path }) =>
    typeof similarity === 'number' && similarity >= autoRecallMinimum && recall_path !== 'shared_tags')
}

const genericBigrams = new Set([
  '我们', '你们', '记得', '还记', '有没', '没有', '以前', '之前', '后来',
  '这个', '那个', '那次', '什么', '怎么', '一下', '想想',
])

export function buildKeywords(query: string): string[] {
  const explicitTerm = query.trim()
  if (/^[\u3400-\u9fff]$/u.test(explicitTerm)) return [explicitTerm]
  const tokens = new Set<string>()
  for (const [word] of query.matchAll(/[a-zA-Z0-9][a-zA-Z0-9'_-]*/g)) {
    if (word.length >= 2) tokens.add(word.toLowerCase())
  }
  for (const [run] of query.matchAll(/[\u3400-\u9fff]+/gu)) {
    for (let i = 0; i + 1 < run.length; i += 1) {
      const token = run.slice(i, i + 2)
      if (!genericBigrams.has(token)) tokens.add(token)
    }
  }
  return [...tokens].slice(0, 16)
}
