import type { useSettingsForm } from './useSettingsForm'

export function CompressionSettings({
  sectionClass,
  compressionEnabled,
  setCompressionEnabled,
  setGenerationStatus,
  compressionRatioInput,
  handleCompressionRatioChange,
  errors,
  compressionKeepRecentInput,
  handleCompressionKeepRecentChange,
  draftSummarizerProvider,
  setDraftSummarizerProvider,
  customProviderName,
  draftSummarizerModel,
  setDraftSummarizerModel,
  draftEnabledModels,
  catalogMap,
  handleSaveGenerationSettings,
  hasUnsavedGeneration,
  generationDraftValid,
  generationStatus,
  generationError,
}: ReturnType<typeof useSettingsForm>['compression']) {
  return (
    <section className={sectionClass}>
      <div className="settings-form">
        <div className="compression-fields">
          <label className="toggle-control" htmlFor="compressionEnabled">
            <input
              id="compressionEnabled"
              type="checkbox"
              checked={compressionEnabled}
              onChange={(event) => {
                setCompressionEnabled(event.target.checked)
                setGenerationStatus('idle')
              }}
            />
            <span>{compressionEnabled ? '压缩已开启' : '压缩已关闭'}</span>
          </label>

          <label htmlFor="compressionRatio">触发比例 (0.1 - 0.95)</label>
          <input
            id="compressionRatio"
            type="number"
            min="0.1"
            max="0.95"
            step="0.05"
            value={compressionRatioInput}
            onChange={(event) => handleCompressionRatioChange(event.target.value)}
          />
          {errors.compressionRatio ? <span className="field-error">{errors.compressionRatio}</span> : null}
          <span className="settings-hint">
            达到该比例时自动压缩。Gemini 最多按 12%（12 万 token），其他支持工具的模型最多按 35%。
          </span>

          <label htmlFor="compressionKeepRecent">保留最近消息数 (4 - 200)</label>
          <input
            id="compressionKeepRecent"
            type="number"
            min="4"
            max="200"
            step="1"
            value={compressionKeepRecentInput}
            onChange={(event) => handleCompressionKeepRecentChange(event.target.value)}
          />
          {errors.compressionKeepRecent ? (
            <span className="field-error">{errors.compressionKeepRecent}</span>
          ) : null}

          <label>后台摘要提供商</label>
          <div className="system-prompt-actions" role="radiogroup" aria-label="压缩使用的 API">
            <button
              type="button"
              role="radio"
              aria-checked={draftSummarizerProvider === 'openrouter'}
              className={draftSummarizerProvider === 'openrouter' ? 'primary' : 'ghost'}
              onClick={() => {
                setDraftSummarizerProvider('openrouter')
                setGenerationStatus('idle')
              }}
            >
              OpenRouter
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={draftSummarizerProvider === 'msuicode'}
              className={draftSummarizerProvider === 'msuicode' ? 'primary' : 'ghost'}
              onClick={() => {
                setDraftSummarizerProvider('msuicode')
                setGenerationStatus('idle')
              }}
            >
              {customProviderName}
            </button>
          </div>

          <label htmlFor="summarizerModel">后台摘要模型</label>
          <select
            id="summarizerModel"
            value={draftSummarizerModel ?? ''}
            onChange={(event) => {
              const nextModel = event.target.value.trim()
              setDraftSummarizerModel(nextModel.length > 0 ? nextModel : null)
              setGenerationStatus('idle')
            }}
          >
            <option value="">自动（默认模型/经济模型）</option>
            {draftEnabledModels.map((modelId) => (
              <option key={modelId} value={modelId}>
                {catalogMap.get(modelId) ?? modelId}
              </option>
            ))}
          </select>
          <span className="settings-hint">仅在压缩聊天历史时使用。可从模型库中启用更多选项。</span>
        </div>
        <div className="system-prompt-actions">
          <button
            type="button"
            className="primary"
            onClick={() => void handleSaveGenerationSettings()}
            disabled={!hasUnsavedGeneration || !generationDraftValid || generationStatus === 'saving'}
          >
            {generationStatus === 'saving' ? '保存中…' : '保存'}
          </button>
          {hasUnsavedGeneration ? <span className="system-prompt-status">有未保存修改</span> : null}
          {generationStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
          {generationStatus === 'error' ? <span className="field-error">{generationError}</span> : null}
        </div>
      </div>
    </section>
  )
}
