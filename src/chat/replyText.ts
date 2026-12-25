import { parseMoodMarker, stripMoodMarker } from '../storage/moodCore.ts'
import { extractReaction } from '../storage/reactions.ts'

// 内部回放标记（[本轮思考] / [本轮已调用工具]）只该出现在发给模型的请求体里，
// 用来给它跨轮的思考/工具连续性。但模型偶尔会照抄上下文里这个格式，把自己
// 这轮的思考当正文吐出来（截图实锤：`[本轮思考] She's asking how to…` 直接
// 进气泡）。展示/落库前一律切掉开头的这些标记段——注入格式是
// `标记 payload\n\n正文`，按此切；容错到单换行/整段皆为标记。正文中间偶然
// 出现的方括号不受影响（只锚定开头）。
export const stripReplayMarkers = (text: string): string => {
  if (!text) return text
  // 模型偶尔把 [本轮思考]/[本轮已调用工具] 连同整段工具轨迹照抄进正文（不一定在
  // 开头，也可能另起一行出现在中间）。凡是【独占一行】的这类标记，连同它后面
  // 那段直到空行/结尾一并切掉；行内偶发的方括号不受影响（要求标记在行首）。
  const re = /(^|\n)[ \t]*\[(?:本轮思考|本轮已调用工具)\][\s\S]*?(?=\n\n|$)/g
  return text.replace(re, '$1').replace(/^\s+/, '')
}

export function processAssistantReply(raw: string, moodEnabled: boolean) {
  const content = stripReplayMarkers(stripMoodMarker(raw))
  return { content, assessment: moodEnabled ? parseMoodMarker(raw) : null, reaction: extractReaction(content) }
}
