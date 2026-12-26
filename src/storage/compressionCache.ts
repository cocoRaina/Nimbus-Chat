import { supabase } from '../supabase/client'
type CompressionCacheRow = {
  conversation_id: string
  compressed_up_to_message_id: string | null
  summary_text: string
  updated_at: string
}

export const loadCompressionCache = async (
  conversationId: string,
): Promise<CompressionCacheRow | null> => {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('compression_cache')
    .select('conversation_id,compressed_up_to_message_id,summary_text,updated_at')
    .eq('module', 'chat')
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.warn('读取 compression_cache 失败', error)
    return null
  }
  return data as CompressionCacheRow | null
}

export const saveCompressionCache = async (
  conversationId: string,
  summary: string,
  lastMessageId: string,
): Promise<void> => {
  if (!supabase) return
  const { error } = await supabase.from('compression_cache').upsert(
    {
      module: 'chat',
      conversation_id: conversationId,
      compressed_up_to_message_id: lastMessageId,
      summary_text: summary,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'module,conversation_id' },
  )
  if (error) {
    console.warn('写入 compression_cache 失败', error)
  }
}

// 一键清空压缩摘要(2026-07-25):删掉某会话的 compression_cache 行。用于摘要
// 攒烂了(如 append-only 之前的传话游戏产物)想推倒重来——下一条消息会从原始
// 历史重新压出一份干净摘要。返回是否成功。
export const clearCompressionCache = async (conversationId: string): Promise<boolean> => {
  if (!supabase) return false
  const { error } = await supabase
    .from('compression_cache')
    .delete()
    .eq('module', 'chat')
    .eq('conversation_id', conversationId)
  if (error) {
    console.warn('清空 compression_cache 失败', error)
    return false
  }
  return true
}

// ⚠️ 反「续写/演戏」防线（2026-07-25，移植自 session_digest v10）：弱摘要模型
// （如 deepseek-v4-flash）看到第一人称 + 「她：/我：」对话转写，会滑进「继续
// 聊天」模式——把对话原样复述/接着演，而不是总结（实测摘要写成一串 "嗯。"
// "你说得对。" 的对话碎片）。三重防线：①身份=回看整理者、明令这不是聊天；
// ②禁止回复/接话/复述原句；③user prompt 里转写用 <聊天记录> 包起来、结尾
// 再重复一遍任务（指令收尾对小模型尤其有效）。
