import type { ChatMessage } from '../types'
import { fetchAutoRecall } from '../storage/memoryRecall'
import { buildAutoRecallQuery } from './recallQuery'

export function startTurnRecall(sessionMsgs: ChatMessage[], content: string, skipUser: boolean) {
  // Auto memory recall — same hybrid pipeline as the search_memory tool,
  // fired here in parallel with the health refresh below. Frozen into the
  // user message's meta so replay stays byte-stable. Never blocks the send
  // on failure (3.5s internal timeout, silent null).
  //
  // ⚠️ 2026-07-17 定案的静默罢工：连发架构下所有正常聊天都是
  // persistUserMessage 落库 → 定时器空参触发 sendMessage(sessionId, '',
  // {skipUser:true})。老代码 skipUser 直接跳过召回（content 也是空串），
  // 于是自动召回自连发上线起一次请求都没发出过（服务端日志零记录实锤）。
  // 修法：批量路径从本会话找出这批新用户消息（上一条 assistant 之后、
  // 还没冻过召回的）拼成查询照常召回；结果冻进最后一条用户消息的 meta
  // （本地 + 远端），随后的 payload 构建立刻读到，本轮即生效，重放稳定。
  let recallQuery = skipUser ? '' : content
  let recallTarget: ChatMessage | null = null
  let earlierRecallMessages = sessionMsgs
  if (skipUser) {
    let lastAssistantIdx = -1
    for (let i = sessionMsgs.length - 1; i >= 0; i -= 1) {
      if (sessionMsgs[i].role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    earlierRecallMessages = sessionMsgs.slice(0, lastAssistantIdx + 1)
    const freshUsers = sessionMsgs
      .slice(lastAssistantIdx + 1)
      .filter((m) => m.role === 'user' && !m.meta?.memoryRecall)
    if (freshUsers.length > 0) {
      recallQuery = freshUsers.map((m) => m.content).join('\n')
      recallTarget = freshUsers[freshUsers.length - 1]
    }
  }
  const previousUserTexts = earlierRecallMessages
    .filter((message) => message.role === 'user').slice(-4).reverse().map((message) => message.content)
  const autoRecallQuery = buildAutoRecallQuery(recallQuery, previousUserTexts)
  const recallPromise = autoRecallQuery ? fetchAutoRecall(autoRecallQuery) : Promise.resolve([])
  return { recallTarget, autoRecallQuery, recallPromise }
}
