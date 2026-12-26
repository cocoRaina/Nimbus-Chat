export const parseApiError = (raw: string): string => {
  try {
    const json = JSON.parse(raw) as Record<string, unknown>
    const inner = (json?.error ?? json) as Record<string, unknown>
    const msg = typeof inner?.message === 'string' ? inner.message : null
    if (msg) {
      const lower = msg.toLowerCase()
      if (lower.includes('disk overload') || lower.includes('disk full')) return '服务商磁盘负载过高，请稍后重试'
      if (lower.includes('rate limit') || lower.includes('too many requests')) return '请求过于频繁，请稍后重试'
      if (lower.includes('insufficient') || lower.includes('credit') || lower.includes('quota')) return '账户余额不足，请充值后重试'
      if (lower.includes('invalid api key') || lower.includes('unauthorized') || lower.includes('authentication')) return 'API Key 无效，请在设置中检查'
      if (lower.includes('context length') || lower.includes('too many tokens') || lower.includes('token limit')) return '消息太长超出模型限制，请开启新会话'
      if ((lower.includes('model') && lower.includes('not found')) || lower.includes('model_not_found')) return '模型不可用，请在设置中切换模型'
      if (lower.includes('timeout') || lower.includes('timed out')) return '请求超时，请稍后重试'
      return msg
    }
  } catch {
    // not JSON
  }
  const lower = raw.toLowerCase()
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) return '网络连接失败，请检查网络'
  if (!raw || raw.length > 200) return '请稍后重试'
  return raw
}
