export type RelatedMemory = {
  id: number | string
  category: string | null
  content: string
  tags: string[] | null
  created_at: string
}

type Hit = { id: unknown; source?: string; tags?: string[] | null }

const genericTags = new Set(['auto', '日常', '主题总结', '记忆'])

export function relationTags(tags: string[] | null | undefined): string[] {
  return Array.isArray(tags) ? tags.filter((tag) => typeof tag === 'string' && tag.trim() && !genericTags.has(tag)) : []
}

export function rankRelatedMemories(hits: Hit[], candidates: RelatedMemory[]): RelatedMemory[] {
  const anchorTags = hits.slice(0, 3).filter((hit) => hit.source === 'memory')
    .map((hit) => new Set(relationTags(hit.tags)))
  const memoryIds = new Set(hits.filter((hit) => hit.source === 'memory').map((hit) => String(hit.id)))
  return candidates
    .filter((candidate) => !memoryIds.has(String(candidate.id)))
    .map((candidate) => {
      const tags = new Set(relationTags(candidate.tags))
      const matches = anchorTags.map((anchor) => [...tags].filter((tag) => anchor.has(tag)).length)
      return { candidate, score: matches.reduce((sum, count) => sum + count, 0) }
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score || b.candidate.created_at.localeCompare(a.candidate.created_at))
    .map(({ candidate }) => candidate)
}
