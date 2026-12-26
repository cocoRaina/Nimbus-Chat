import { type ReactNode } from 'react'
import type { useSettingsForm } from './useSettingsForm'

function PromptDisclosure({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  return (
    <details className="settings-prompt-disclosure">
      <summary>
        <span className="settings-card-copy">
          <strong>{title}</strong>
          <small>{value.trim().replace(/\s+/g, ' ') || '点击填写'}</small>
        </span>
        <span className="settings-card-chevron" aria-hidden="true">
          ›
        </span>
      </summary>
      <div className="settings-prompt-editor">{children}</div>
    </details>
  )
}

export function PersonaSettings({
  sectionClass,
  category,
  titles,
  draftSystemPrompt,
  handleSystemPromptChange,
  hasUnsavedSystemPrompt,
  handleSaveSystemPrompt,
  systemPromptStatus,
  draftSnackSystemPrompt,
  handleSnackOverlayChange,
  hasUnsavedSnackOverlay,
  handleSaveSnackOverlay,
  handleResetSnackOverlay,
  snackOverlayStatus,
  draftSyzygyPostPrompt,
  handleSyzygyPostPromptChange,
  hasUnsavedSyzygyPostPrompt,
  handleSaveSyzygyPostPrompt,
  handleResetSyzygyPostPrompt,
  syzygyPostStatus,
  draftSyzygyReplyPrompt,
  handleSyzygyReplyPromptChange,
  hasUnsavedSyzygyReplyPrompt,
  handleSaveSyzygyReplyPrompt,
  handleResetSyzygyReplyPrompt,
  syzygyReplyStatus,
}: ReturnType<typeof useSettingsForm>['persona']) {
  return (
    <section className={sectionClass + ' settings-persona-section'}>
      {category && <h2>{titles.persona}</h2>}
      <div className="settings-form">
        <PromptDisclosure title="基础人设" value={draftSystemPrompt}>
          <textarea
            className="system-prompt"
            aria-label="基础人设"
            placeholder="例如：你是一个耐心的助手，请用简洁的方式回答。"
            value={draftSystemPrompt}
            onChange={(event) => handleSystemPromptChange(event.target.value)}
          />
          <div className="system-prompt-actions">
            <button
              type="button"
              className="primary"
              disabled={!hasUnsavedSystemPrompt}
              onClick={() => void handleSaveSystemPrompt()}
            >
              保存
            </button>
            {systemPromptStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          </div>
        </PromptDisclosure>
        <PromptDisclosure title="我的主页" value={draftSnackSystemPrompt}>
          <p className="field-help">仅用于我的主页；基础系统提示词保持不变。</p>
          <textarea
            className="system-prompt"
            aria-label="我的主页"
            value={draftSnackSystemPrompt}
            onChange={(event) => handleSnackOverlayChange(event.target.value)}
          />
          <div className="system-prompt-actions">
            <button
              type="button"
              className="primary"
              disabled={!hasUnsavedSnackOverlay}
              onClick={() => void handleSaveSnackOverlay()}
            >
              保存
            </button>
            <button type="button" className="ghost" onClick={handleResetSnackOverlay}>
              恢复默认
            </button>
            {snackOverlayStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          </div>
        </PromptDisclosure>
        <PromptDisclosure title="TA 的发帖风格" value={draftSyzygyPostPrompt}>
          <textarea
            className="system-prompt"
            aria-label="TA 的发帖风格"
            value={draftSyzygyPostPrompt}
            onChange={(event) => handleSyzygyPostPromptChange(event.target.value)}
          />
          <div className="system-prompt-actions">
            <button
              type="button"
              className="primary"
              disabled={!hasUnsavedSyzygyPostPrompt}
              onClick={() => void handleSaveSyzygyPostPrompt()}
            >
              保存
            </button>
            <button type="button" className="ghost" onClick={handleResetSyzygyPostPrompt}>
              恢复默认
            </button>
            {syzygyPostStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          </div>
        </PromptDisclosure>
        <PromptDisclosure title="TA 的回复风格" value={draftSyzygyReplyPrompt}>
          <textarea
            className="system-prompt"
            aria-label="TA 的回复风格"
            value={draftSyzygyReplyPrompt}
            onChange={(event) => handleSyzygyReplyPromptChange(event.target.value)}
          />
          <div className="system-prompt-actions">
            <button
              type="button"
              className="primary"
              disabled={!hasUnsavedSyzygyReplyPrompt}
              onClick={() => void handleSaveSyzygyReplyPrompt()}
            >
              保存
            </button>
            <button type="button" className="ghost" onClick={handleResetSyzygyReplyPrompt}>
              恢复默认
            </button>
            {syzygyReplyStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          </div>
        </PromptDisclosure>
      </div>
    </section>
  )
}
