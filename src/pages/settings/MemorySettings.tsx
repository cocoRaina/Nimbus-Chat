import type { useSettingsForm } from './useSettingsForm'

export function MemorySettings({
  sectionClass,
  draftAutoExtractEnabled,
  handleToggleAutoExtract,
  draftExtractProvider,
  setDraftExtractProvider,
  setExtractStatus,
  customProviderName,
  draftExtractModel,
  setDraftExtractModel,
  draftEnabledModels,
  catalogMap,
  handleSaveExtractSettings,
  hasUnsavedExtract,
  extractStatus,
}: ReturnType<typeof useSettingsForm>['memory']) {
  return (
    <section className={sectionClass}>
      <div className="settings-form">
        <div className="field-group">
          <label htmlFor="autoExtractEnabled">自动提取</label>
          <label className="toggle-control">
            <input
              id="autoExtractEnabled"
              type="checkbox"
              checked={draftAutoExtractEnabled}
              onChange={(event) => {
                void handleToggleAutoExtract(event.target.checked)
              }}
            />
            <span>{draftAutoExtractEnabled ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        {draftAutoExtractEnabled ? (
          <>
            <div className="field-group">
              <label>提取提供商</label>
              <div className="system-prompt-actions" role="radiogroup" aria-label="提取使用的 API">
                <button
                  type="button"
                  role="radio"
                  aria-checked={draftExtractProvider === 'openrouter'}
                  className={draftExtractProvider === 'openrouter' ? 'primary' : 'ghost'}
                  onClick={() => {
                    setDraftExtractProvider('openrouter')
                    setExtractStatus('idle')
                  }}
                >
                  OpenRouter
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={draftExtractProvider === 'msuicode'}
                  className={draftExtractProvider === 'msuicode' ? 'primary' : 'ghost'}
                  onClick={() => {
                    setDraftExtractProvider('msuicode')
                    setExtractStatus('idle')
                  }}
                >
                  {customProviderName}
                </button>
              </div>
              <span className="settings-hint">和聊天分开走 —— 比如聊天走中转站，提取走 OpenRouter。</span>
            </div>
            <div className="field-group">
              <label htmlFor="extractModel">后台记忆提取模型</label>
              <select
                id="extractModel"
                value={draftExtractModel}
                onChange={(event) => {
                  setDraftExtractModel(event.target.value)
                  setExtractStatus('idle')
                }}
              >
                {draftEnabledModels.map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {catalogMap.get(modelId) ?? modelId}
                  </option>
                ))}
              </select>
              <span className="settings-hint">
                从「启用的模型」里选一个上方提供商认得的模型，推荐用便宜的小模型。
              </span>
            </div>
            <p className="field-help">
              每 12 轮用户发言自动触发一次提取，冷却 10 分钟。待确认记忆 ≥ 50 条时暂停。
            </p>
          </>
        ) : null}
        <div className="system-prompt-actions">
          <button
            type="button"
            className="primary"
            onClick={() => void handleSaveExtractSettings()}
            disabled={!hasUnsavedExtract || extractStatus === 'saving'}
          >
            {extractStatus === 'saving' ? '保存中…' : '保存'}
          </button>
          {hasUnsavedExtract ? <span className="system-prompt-status">有未保存修改</span> : null}
          {extractStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          {extractStatus === 'error' ? <span className="field-error">保存失败</span> : null}
        </div>
      </div>
    </section>
  )
}
