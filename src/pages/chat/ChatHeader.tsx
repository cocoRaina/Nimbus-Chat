import ConfirmDialog from '../../components/ConfirmDialog'
import { DirectoryRow } from '../../components/DirectoryRow'
import { useNavigate } from 'react-router-dom'
import { useCallback, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { getActiveProvider, getMsuicodeFormat, getOpenRouterFormat } from '../../storage/apiProvider'
import { WALLPAPERS, setSoundEnabled } from '../../storage/chatFeel'
import type { ChatPageProps } from '../ChatPage'
import type { useHeaderMenu } from './useHeaderMenu'
import type { useChatAppearance } from './useChatAppearance'

type HeaderProps = Pick<
  ChatPageProps,
  | 'session'
  | 'enabledModels'
  | 'defaultModel'
  | 'defaultReasoning'
  | 'highReasoningEnabled'
  | 'onSelectModel'
  | 'onSelectReasoning'
  | 'manualThinkingOnly'
  | 'onToggleManualThinking'
  | 'keepaliveEnabled'
  | 'onToggleKeepalive'
  | 'onManualCompress'
  | 'onClearCompression'
  | 'contextUsage'
  | 'toolStatus'
  | 'autonomousBusy'
  | 'onOpenDrawer'
> & {
  menu: ReturnType<typeof useHeaderMenu>
  appearance: ReturnType<typeof useChatAppearance>
  selectedModel: string
  sessionOverride: string | null
  goBack: () => void
  assistantAvatar: string | null
  assistantName: string
  awaitingReply: boolean
  callReady: boolean
  handleUserDial: () => void
  setMoodOpen: (open: boolean) => void
  setRenameDraft: (value: string) => void
  setRenameDialog: (open: boolean) => void
  setCompressionDialog: (message: string) => void
}

export function ChatHeader({
  session,
  enabledModels,
  defaultModel,
  defaultReasoning,
  highReasoningEnabled,
  onSelectModel,
  onSelectReasoning,
  manualThinkingOnly,
  onToggleManualThinking,
  keepaliveEnabled,
  onToggleKeepalive,
  onManualCompress,
  onClearCompression,
  contextUsage,
  toolStatus,
  autonomousBusy,
  onOpenDrawer,
  selectedModel,
  sessionOverride,
  goBack,
  assistantAvatar,
  assistantName,
  awaitingReply,
  callReady,
  handleUserDial,
  setMoodOpen,
  setRenameDraft,
  setRenameDialog,
  setCompressionDialog,
  menu,
  appearance,
}: HeaderProps) {
  const {
    openHeaderMenu,
    setOpenHeaderMenu,
    headerMenuPosition,
    headerMenuRef,
    headerMenuPortalRef,
    headerMenuButtonRef,
  } = menu
  const navigate = useNavigate()
  const { themedWallpaper, wallpaper, soundEnabled, setSoundEnabledState, cycleWallpaper } = appearance
  const [compressing, setCompressing] = useState(false)
  const handleManualCompress = useCallback(async () => {
    if (compressing) return
    setCompressing(true)
    setOpenHeaderMenu(false)
    try {
      const result = await onManualCompress()
      setCompressionDialog(result.message)
    } finally {
      setCompressing(false)
    }
  }, [compressing, onManualCompress, setOpenHeaderMenu, setCompressionDialog])
  const [confirmClear, setConfirmClear] = useState(false)
  const handleClearCompression = useCallback(async () => {
    if (compressing) return
    setConfirmClear(false)
    setCompressing(true)
    try {
      const result = await onClearCompression()
      setCompressionDialog(result.message)
    } finally {
      setCompressing(false)
    }
  }, [compressing, onClearCompression, setCompressionDialog])
  const sessionOverrideReasoning = session.overrideReasoning ?? null
  const reasoningEnabled = sessionOverrideReasoning ?? defaultReasoning
  const reasoningHint = sessionOverrideReasoning === null ? '（默认）' : '（会话覆盖）'

  // Explain when 思考链 is toggled ON but the current model + provider combo
  // means no reasoning will actually come back, so the switch isn't a
  // silent no-op. Mirrors the two real gates:
  //   1. App.tsx only attaches `reasoning` for Claude models, or for any
  //      model when the global "高触发 Thinking" setting is on.
  //   2. openrouter.ts only routes Claude through the native /v1/messages
  //      path (where thinking is honored) when the active provider isn't in
  //      OpenAI-compat format. An OpenAI-format relay silently drops it.
  // Recomputed each render off localStorage-backed provider settings; the
  // header menu is opened on demand so it always reflects the latest format.
  const reasoningInactiveHint = useMemo(() => {
    if (!reasoningEnabled) return null
    const provider = getActiveProvider()
    const format = provider === 'openrouter' ? getOpenRouterFormat() : getMsuicodeFormat()
    if (format === 'gemini') return null
    const isClaude = /claude|anthropic/i.test(selectedModel)
    if (!isClaude) {
      return highReasoningEnabled
        ? null
        : '当前模型不是 Claude，思考链需在「设置 → 思考链」打开「高触发 Thinking」才会附加。'
    }
    const userPickedOpenAi = provider === 'openrouter' && format === 'openai'
    const useAnthropicNative = !userPickedOpenAi && (format === 'anthropic' || provider === 'openrouter')
    if (!useAnthropicNative) {
      return '当前 API 提供方是「OpenAI 兼容」格式，Claude 思考链不会生效。到「设置 → API 提供方」切到「Anthropic 兼容」即可。'
    }
    return null
  }, [reasoningEnabled, selectedModel, highReasoningEnabled, openHeaderMenu])
  const modelOptions = useMemo(() => {
    const unique = new Set<string>()
    enabledModels.forEach((model) => unique.add(model))
    unique.add(defaultModel)
    if (sessionOverride) {
      unique.add(sessionOverride)
    }
    return Array.from(unique)
  }, [defaultModel, enabledModels, sessionOverride])
  return (
    <header className="chat-header top-nav app-shell__header">
      <button type="button" className="page-back-btn" aria-label="返回首页" onClick={goBack}>
        ‹
      </button>
      {assistantAvatar ? (
        <img className="chat-header-avatar" src={assistantAvatar} alt={assistantName} />
      ) : null}
      <div className="header-title">
        <h1 className="ui-title">{assistantName}</h1>
        {toolStatus ? (
          // While a tool is running, show a single calm "处理中…" instead of the
          // raw per-tool status line. The full breakdown of what ran is available
          // afterward in the "tools" fold above the reply bubble (ToolChain).
          <span className="chat-typing-subtitle" aria-live="polite">
            处理中
            <span className="chat-typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </span>
        ) : awaitingReply ? (
          <span className="chat-typing-subtitle" aria-live="polite">
            正在输入
            <span className="chat-typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </span>
        ) : autonomousBusy ? (
          <span className="chat-typing-subtitle" aria-live="polite">
            沈暮在忙
            <span className="chat-typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </span>
        ) : null}
      </div>
      <div className="header-actions" ref={headerMenuRef}>
        {callReady ? (
          <button
            type="button"
            className="ghost chat-header-icon"
            aria-label="打电话"
            onClick={handleUserDial}
          >
            📞
          </button>
        ) : null}
        <button
          type="button"
          className="ghost chat-header-icon"
          aria-label="沈暮的心"
          onClick={() => {
            setOpenHeaderMenu(false)
            setMoodOpen(true)
          }}
        >
          💗
        </button>
        <button
          ref={headerMenuButtonRef}
          type="button"
          className="ghost chat-header-icon"
          aria-label="设置 / 菜单"
          onClick={(event) => {
            event.stopPropagation()
            setOpenHeaderMenu((current) => !current)
          }}
        >
          ⚙️
        </button>
        <button type="button" className="ghost chat-header-icon" aria-label="会话列表" onClick={onOpenDrawer}>
          ≡
        </button>
        {openHeaderMenu
          ? createPortal(
              <div
                className="header-menu"
                ref={headerMenuPortalRef}
                style={{
                  top: `${headerMenuPosition.top}px`,
                  right: `${headerMenuPosition.right}px`,
                  maxWidth: `calc(100% - ${headerMenuPosition.right + 12}px)`,
                }}
              >
                <DirectoryRow
                  label="模型与 API 连接"
                  to="/settings/preferences?section=models"
                  onClick={() => setOpenHeaderMenu(false)}
                />
                <label className="header-menu-toggle">
                  <input
                    type="checkbox"
                    checked={reasoningEnabled}
                    onChange={(event) => onSelectReasoning(event.target.checked)}
                  />
                  <span>🧠 思考链 {reasoningHint}</span>
                </label>
                {reasoningInactiveHint ? (
                  <p className="header-menu-warning">⚠️ {reasoningInactiveHint}</p>
                ) : null}
                <label className="header-menu-toggle">
                  <input
                    type="checkbox"
                    checked={manualThinkingOnly}
                    onChange={(event) => onToggleManualThinking(event.target.checked)}
                  />
                  <span>✍️ 纯手写思考（不发原生参数）</span>
                </label>
                <label className="header-menu-select">
                  <span>本会话模型</span>
                  <select
                    value={selectedModel}
                    title={selectedModel}
                    onChange={(event) => {
                      const next = event.target.value
                      onSelectModel(next === defaultModel ? null : next)
                    }}
                  >
                    {modelOptions.map((modelId) => (
                      <option key={modelId} value={modelId}>
                        {modelId === defaultModel ? `默认：${modelId}` : modelId}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={handleManualCompress} disabled={compressing}>
                  {compressing ? '⏳ 压缩中…' : '📦 手动压缩对话'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenHeaderMenu(false)
                    setConfirmClear(true)
                  }}
                  disabled={compressing}
                >
                  {compressing ? '⏳ 处理中…' : '清空压缩摘要'}
                </button>
                {contextUsage &&
                  contextUsage.trigger > 0 &&
                  (() => {
                    const { current, trigger } = contextUsage
                    const pct = current > 0 ? Math.min(100, Math.round((current / trigger) * 100)) : 0
                    const level = pct >= 100 ? 'full' : pct >= 80 ? 'high' : 'ok'
                    const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`)
                    return (
                      <div className={`ctx-meter ctx-meter--${level}`}>
                        <div className="ctx-meter__labels">
                          <span>自动压缩进度</span>
                          <span className="ctx-meter__nums">
                            {current > 0 ? `${fmt(current)} / ${fmt(trigger)}` : '发一条消息后显示'}
                          </span>
                        </div>
                        <div className="ctx-meter__track">
                          <div className="ctx-meter__fill" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="ctx-meter__hint">
                          {current <= 0
                            ? '满格后自动压缩，把上下文压回精简'
                            : level === 'full'
                            ? '已满格 · 下一条会自动压缩'
                            : level === 'high'
                            ? `${pct}% · 快满了，接近自动压缩`
                            : `${pct}% · 到 100% 自动压缩`}
                        </p>
                      </div>
                    )
                  })()}
                <label className="header-menu-toggle">
                  <input type="checkbox" checked={keepaliveEnabled} onChange={onToggleKeepalive} />
                  <span>🔥 缓存保活</span>
                </label>
                {themedWallpaper ? (
                  <button type="button" onClick={() => navigate('/settings/group/appearance')}>
                    聊天主题设置
                  </button>
                ) : (
                  <button type="button" onClick={cycleWallpaper}>
                    🎨 聊天背景：{WALLPAPERS.find((w) => w.id === wallpaper)?.label}
                  </button>
                )}
                <label className="header-menu-toggle">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(event) => {
                      setSoundEnabledState(event.target.checked)
                      setSoundEnabled(event.target.checked)
                    }}
                  />
                  <span>🔔 消息音效</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setRenameDraft(assistantName)
                    setRenameDialog(true)
                    setOpenHeaderMenu(false)
                  }}
                >
                  ✏️ 修改名称
                </button>
              </div>,
              document.body
            )
          : null}
      </div>
      <ConfirmDialog
        open={confirmClear}
        className="chat-summary-dialog"
        title="清空本次对话的摘要？"
        description="聊天记录会保留。下次发送消息时，小机会根据原始对话重新生成摘要。"
        confirmLabel="清空摘要"
        onCancel={() => setConfirmClear(false)}
        onConfirm={handleClearCompression}
      />
    </header>
  )
}
