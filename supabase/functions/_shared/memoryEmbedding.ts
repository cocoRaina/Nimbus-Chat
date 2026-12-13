const url = 'https://api.siliconflow.cn/v1/embeddings'
const model = 'BAAI/bge-m3'
const dimensions = 1024

export async function embedMemoryTexts(texts: string[], key: string, timeout = 8000): Promise<number[][]> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw new Error(`向量服务请求失败（HTTP ${response.status}）。`)
  const payload = await response.json() as { data?: Array<{ index: number; embedding: number[] }> }
  const ordered = [...(payload.data ?? [])].sort((a, b) => a.index - b.index)
  if (ordered.length !== texts.length || ordered.some(({ index, embedding }, i) =>
    index !== i || !Array.isArray(embedding) || embedding.length !== dimensions ||
    !embedding.every((value) => typeof value === 'number' && Number.isFinite(value)),
  )) throw new Error('向量服务返回的数量或维度不正确。')
  return ordered.map(({ embedding }) => embedding)
}

export async function memoryTextHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
