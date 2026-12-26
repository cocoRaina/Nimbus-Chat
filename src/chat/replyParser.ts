type ReasoningType = 'reasoning' | 'thinking' | null

// One parser per model turn. Never carry an unfinished tag across a tool boundary.
export function createReplyParser() {
  let thinkCarry = ''
  let isInThink = false
  // Support both <think> (DeepSeek/QwQ) and <thinking> (some Claude-compatible routes)
  const openTagOptions = ['<thinking>', '<think>'] as const
  const closeTagMap: Record<string, string> = {
    '<thinking>': '</thinking>',
    '<think>': '</think>',
  }
  let activeCloseTag = ''

  const reasoningFields: Array<{
    key: 'reasoning' | 'thinking' | 'reasoning_content' | 'thinking_content'
    type: 'reasoning' | 'thinking'
  }> = [
    { key: 'reasoning', type: 'reasoning' },
    { key: 'thinking', type: 'thinking' },
    { key: 'reasoning_content', type: 'reasoning' },
    { key: 'thinking_content', type: 'thinking' },
  ]

  const collectReasoningFromObject = (
    source: Record<string, unknown> | null | undefined,
  ) => {
    if (!source) {
      return { text: '', type: null as ReasoningType }
    }
    let text = ''
    let type: ReasoningType = null
    for (const field of reasoningFields) {
      const value = source[field.key]
      if (typeof value === 'string' && value.length > 0) {
        text += value
        if (!type) {
          type = field.type
        }
      }
    }
    return { text, type }
  }

  const findPartialSuffix = (text: string, tag: string) => {
    const maxLength = Math.min(tag.length - 1, text.length)
    for (let length = maxLength; length > 0; length -= 1) {
      const fragment = tag.slice(0, length)
      if (text.endsWith(fragment)) {
        return fragment
      }
    }
    return ''
  }

  const findPartialOpenSuffix = (text: string): string => {
    let best = ''
    for (const tag of openTagOptions) {
      const p = findPartialSuffix(text, tag)
      if (p.length > best.length) best = p
    }
    return best
  }

  // Some relay gateways stuff the model's entire raw output — a
  // literal <thinking>...</thinking> block AND the visible reply that
  // follows it — into the reasoning/reasoning_content delta field
  // instead of only the content field (the split above only guards
  // the content field). Without this, that trailing reply text stays
  // trapped in the reasoning bucket forever: it renders inside the
  // collapsed 思考 panel instead of a normal bubble, and — worse —
  // it never reaches assistantContent, so it's silently missing from
  // what gets sent back to the model as its own prior turn. A
  // follow-up reply after a tool call then reads like the model
  // "forgot" what it just said, because structurally it did.
  let reasoningCloseCarry = ''
  // Once a close tag has been seen in the reasoning field, the visible
  // reply that follows streams in over MANY subsequent reasoning deltas
  // — not just the chunk containing the tag. This flag keeps routing
  // them to content until the next tool iteration resets it; without
  // it only the fragment sharing a chunk with </thinking> escapes the
  // reasoning bucket and the "amnesia" bug survives in streaming mode.
  let reasoningTagClosed = false
  const REASONING_CLOSE_TAGS = ['</thinking>', '</think>'] as const
  const splitEmbeddedCloseTag = (delta: string): { reasoning: string; leftover: string } => {
    if (reasoningTagClosed) {
      return { reasoning: '', leftover: delta }
    }
    const text = `${reasoningCloseCarry}${delta}`
    reasoningCloseCarry = ''
    let earliestIndex = -1
    let matchedTag = ''
    for (const tag of REASONING_CLOSE_TAGS) {
      const idx = text.indexOf(tag)
      if (idx !== -1 && (earliestIndex === -1 || idx < earliestIndex)) {
        earliestIndex = idx
        matchedTag = tag
      }
    }
    if (earliestIndex === -1) {
      let partial = ''
      for (const tag of REASONING_CLOSE_TAGS) {
        const p = findPartialSuffix(text, tag)
        if (p.length > partial.length) partial = p
      }
      if (partial) {
        reasoningCloseCarry = partial
        return { reasoning: text.slice(0, text.length - partial.length), leftover: '' }
      }
      return { reasoning: text, leftover: '' }
    }
    reasoningTagClosed = true
    return {
      reasoning: text.slice(0, earliestIndex),
      leftover: text.slice(earliestIndex + matchedTag.length),
    }
  }

  const splitReasoningFromContent = (delta: string) => {
    let text = `${thinkCarry}${delta}`
    thinkCarry = ''
    let contentChunk = ''
    let reasoningChunk = ''

    while (text.length > 0) {
      if (isInThink) {
        const closeTag = activeCloseTag
        const closeIndex = text.indexOf(closeTag)
        if (closeIndex === -1) {
          const partial = findPartialSuffix(text, closeTag)
          const cutoff = text.length - partial.length
          reasoningChunk += text.slice(0, cutoff)
          thinkCarry = partial
          text = ''
        } else {
          reasoningChunk += text.slice(0, closeIndex)
          text = text.slice(closeIndex + closeTag.length)
          isInThink = false
          activeCloseTag = ''
        }
      } else {
        // Find earliest open tag; prefer longer match when tied (openTagOptions is longer-first)
        let earliestIndex = -1
        let matchedOpenTag = ''
        for (const tag of openTagOptions) {
          const idx = text.indexOf(tag)
          if (idx !== -1 && (earliestIndex === -1 || idx < earliestIndex)) {
            earliestIndex = idx
            matchedOpenTag = tag
          }
        }
        if (earliestIndex === -1) {
          const partial = findPartialOpenSuffix(text)
          const cutoff = text.length - partial.length
          contentChunk += text.slice(0, cutoff)
          thinkCarry = partial
          text = ''
        } else {
          contentChunk += text.slice(0, earliestIndex)
          text = text.slice(earliestIndex + matchedOpenTag.length)
          isInThink = true
          activeCloseTag = closeTagMap[matchedOpenTag]
        }
      }
    }

    return { contentChunk, reasoningChunk }
  }

  return { collectReasoningFromObject, splitReasoningFromContent, splitEmbeddedCloseTag }
}
