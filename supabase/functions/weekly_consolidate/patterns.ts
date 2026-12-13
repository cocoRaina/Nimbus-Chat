export type WeeklyPattern = { content: string; dates: string[] }

export function reviewedPatterns(raw: unknown, known: string[], digestDates: string[]): WeeklyPattern[] {
  if (!Array.isArray(raw)) return []
  const allowed = new Set(digestDates)
  const key = (text: string) => text.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '')
  const seen = new Set(known.map(key))
  const patterns: WeeklyPattern[] = []
  for (const candidate of raw) {
    if (!candidate || typeof candidate.content !== 'string' || !Array.isArray(candidate.dates)) continue
    const content = candidate.content.trim()
    const dates = [...new Set<string>(candidate.dates.filter((date: unknown) =>
      typeof date === 'string' && allowed.has(date)))].sort()
    if (content.length < 15 || content.length > 120 || dates.length < 2 || seen.has(key(content))) continue
    seen.add(key(content))
    patterns.push({ content, dates })
  }
  return patterns
}

export function elapsedWeekStart(date: string) {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return day.toISOString().slice(0, 10)
}
