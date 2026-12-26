import {
  DEFAULT_MSUICODE_BASE,
  setMsuicodeFormat,
  setOpenRouterFormat,
  type ApiFormat,
} from '../../storage/apiProvider'
import type { useSettingsForm } from './useSettingsForm'

const openRouterApiFormats: ReadonlyArray<{ id: ApiFormat; label: string }> = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
]
const customApiFormats: ReadonlyArray<{ id: ApiFormat; label: string }> = [
  ...openRouterApiFormats,
  { id: 'gemini', label: 'Gemini' },
]

export function ModelSettings({
  sectionClass,
  category,
  titles,
  activeProvider,
  handleSwitchProvider,
  activeApiFormat,
  setMsuicodeFormatState,
  setOpenRouterFormatState,
  openRouterApiKeyVisible,
  openRouterApiKeyInput,
  setOpenRouterApiKeyInput,
  setOpenRouterApiKeyStatus,
  setOpenRouterApiKeyVisible,
  handleSaveOpenRouterApiKey,
  handleClearOpenRouterApiKey,
  openRouterApiKeyStatus,
  msuicodeBaseUrlInput,
  setMsuicodeBaseUrlInput,
  setMsuicodeApiKeyStatus,
  msuicodeApiKeyVisible,
  msuicodeApiKeyInput,
  setMsuicodeApiKeyInput,
  setMsuicodeApiKeyVisible,
  handleSaveMsuicodeApiKey,
  handleClearMsuicodeApiKey,
  msuicodeApiKeyStatus,
  handleSaveCurrentRelayAsPreset,
  relayPresets,
  handleApplyRelayPreset,
  handleDeleteRelayPreset,
  handleResetSelfHeal,
  selfHealResetStatus,
  selfHealSummary,
  ccHeaders,
  handleToggleCcHeaders,
  draftEnabledModels,
  selectedModelId,
  catalogMap,
  handleSetDefault,
  setPendingDisable,
  searchTerm,
  setSearchTerm,
  catalogStatus,
  setCatalogReloadKey,
  catalogError,
  visibleCatalog,
  handleEnableModel,
  filteredCatalog,
  handleSaveModelSettings,
  hasUnsavedModelSettings,
  modelStatus,
  modelError,
}: ReturnType<typeof useSettingsForm>['model']) {
  return (
    <section id="preferences-models" className={sectionClass + ' settings-models'}>
      {category && <h2>{titles.models}</h2>}
      <div className="settings-form settings-model-group">
        <section className="settings-model-section">
          <h3>API 渠道</h3>
          <div className="settings-model-options" role="group" aria-label="API 渠道">
            <button
              type="button"
              aria-pressed={activeProvider === 'openrouter'}
              onClick={() => handleSwitchProvider('openrouter')}
            >
              OpenRouter
            </button>
            <button
              type="button"
              aria-pressed={activeProvider === 'msuicode'}
              onClick={() => handleSwitchProvider('msuicode')}
            >
              自定义中转
            </button>
          </div>
          <span className="settings-model-label">API 格式</span>
          <div className="settings-model-options" role="group" aria-label="API 格式">
            {(activeProvider === 'msuicode' ? customApiFormats : openRouterApiFormats).map(
              ({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={activeApiFormat === id}
                  onClick={() => {
                    if (activeProvider === 'msuicode') {
                      setMsuicodeFormatState(id)
                      setMsuicodeFormat(id)
                    } else {
                      setOpenRouterFormatState(id)
                      setOpenRouterFormat(id)
                    }
                  }}
                >
                  {label}
                </button>
              )
            )}
          </div>
          <p className="settings-hint">
            {activeApiFormat === 'gemini'
              ? 'Gemini 原生接口 · 上游自动缓存'
              : activeApiFormat === 'anthropic'
              ? 'Claude 原生接口 · 前缀缓存'
              : 'OpenAI 兼容接口 · 缓存以渠道返回为准'}
          </p>
        </section>

        <section className="settings-model-section">
          <h3>连接设置</h3>
          {activeProvider === 'openrouter' ? (
            <>
              <label htmlFor="openrouter-api-key">API Key</label>
              <div className="settings-model-key">
                <input
                  id="openrouter-api-key"
                  type={openRouterApiKeyVisible ? 'text' : 'password'}
                  value={openRouterApiKeyInput}
                  onChange={(event) => {
                    setOpenRouterApiKeyInput(event.target.value)
                    setOpenRouterApiKeyStatus('idle')
                  }}
                  placeholder="sk-or-v1-..."
                />
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setOpenRouterApiKeyVisible((current) => !current)}
                >
                  {openRouterApiKeyVisible ? '隐藏' : '显示'}
                </button>
              </div>
              <div className="system-prompt-actions settings-model-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={handleSaveOpenRouterApiKey}
                  disabled={!openRouterApiKeyInput.trim()}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="ghost danger"
                  onClick={handleClearOpenRouterApiKey}
                  disabled={!openRouterApiKeyInput.trim()}
                >
                  清除
                </button>
                {openRouterApiKeyStatus === 'saved' ? (
                  <span className="system-prompt-status">已保存到本地</span>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <label htmlFor="msuicode-base-url">Base URL</label>
              <input
                id="msuicode-base-url"
                type="text"
                value={msuicodeBaseUrlInput}
                onChange={(event) => {
                  setMsuicodeBaseUrlInput(event.target.value)
                  setMsuicodeApiKeyStatus('idle')
                }}
                placeholder={DEFAULT_MSUICODE_BASE}
              />
              <label htmlFor="msuicode-api-key">API Key</label>
              <div className="settings-model-key">
                <input
                  id="msuicode-api-key"
                  type={msuicodeApiKeyVisible ? 'text' : 'password'}
                  value={msuicodeApiKeyInput}
                  onChange={(event) => {
                    setMsuicodeApiKeyInput(event.target.value)
                    setMsuicodeApiKeyStatus('idle')
                  }}
                  placeholder="sk-..."
                />
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setMsuicodeApiKeyVisible((current) => !current)}
                >
                  {msuicodeApiKeyVisible ? '隐藏' : '显示'}
                </button>
              </div>
              <div className="system-prompt-actions settings-model-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={handleSaveMsuicodeApiKey}
                  disabled={!msuicodeApiKeyInput.trim()}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="ghost danger"
                  onClick={handleClearMsuicodeApiKey}
                  disabled={!msuicodeApiKeyInput.trim()}
                >
                  清除
                </button>
                {msuicodeApiKeyStatus === 'saved' ? (
                  <span className="system-prompt-status">已保存到本地</span>
                ) : null}
              </div>
              <details className="settings-model-disclosure">
                <summary>
                  中转预设{' '}
                  <span className="settings-card-chevron" aria-hidden="true">
                    ›
                  </span>
                </summary>
                <div className="system-prompt-actions">
                  <button
                    type="button"
                    className="ghost small"
                    onClick={handleSaveCurrentRelayAsPreset}
                    disabled={!(msuicodeBaseUrlInput.trim() || msuicodeApiKeyInput.trim())}
                  >
                    ＋ 把当前中转存为预设
                  </button>
                </div>
                {relayPresets.length > 0 ? (
                  <ul className="relay-preset-list">
                    {relayPresets.map((preset) => (
                      <li key={preset.id} className="relay-preset-item">
                        <button
                          type="button"
                          className="relay-preset-apply"
                          onClick={() => handleApplyRelayPreset(preset)}
                        >
                          <span className="relay-preset-name">{preset.name}</span>
                          <span className="relay-preset-url">
                            {preset.baseUrl}（
                            {preset.format === 'anthropic'
                              ? 'Anthropic'
                              : preset.format === 'gemini'
                              ? 'Gemini'
                              : 'OpenAI'}
                            ）
                          </span>
                        </button>
                        <button
                          type="button"
                          className="relay-preset-delete"
                          aria-label="删除预设"
                          onClick={() => handleDeleteRelayPreset(preset.id)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="settings-hint">存成预设，一点切换多个中转站。</span>
                )}
              </details>
              {activeProvider === 'msuicode' && activeApiFormat === 'anthropic' ? (
                <details className="settings-model-disclosure">
                  <summary>
                    Anthropic 渠道选项{' '}
                    <span className="settings-card-chevron" aria-hidden="true">
                      ›
                    </span>
                  </summary>
                  <label>渠道自愈</label>
                  <div className="system-prompt-actions">
                    <button type="button" className="ghost small" onClick={handleResetSelfHeal}>
                      重置
                    </button>
                    {selfHealResetStatus === 'done' ? (
                      <span className="system-prompt-status">已重置</span>
                    ) : null}
                  </div>
                  {selfHealSummary.length > 0 ? (
                    <span className="settings-hint">{selfHealSummary.join('；')}</span>
                  ) : null}

                  <label htmlFor="ccHeaders">模拟 Claude Code 请求头</label>
                  <label className="toggle-control">
                    <input
                      id="ccHeaders"
                      type="checkbox"
                      checked={ccHeaders}
                      onChange={handleToggleCcHeaders}
                    />
                    <span>{ccHeaders ? '已开启' : '已关闭'}</span>
                  </label>
                  <span className="settings-hint">
                    带 CC 的 User-Agent，逆向号池靠它才给持久缓存（治长间隔冷写）。仅 APK
                    生效；个别池会注入代码助手人设，脏了就关。
                  </span>
                </details>
              ) : null}
            </>
          )}
        </section>

        <section className="settings-model-section">
          <h3>模型库</h3>
          {draftEnabledModels.length === 0 ? (
            <div className="empty-state">暂无启用模型，从下方启用。</div>
          ) : (
            <div className="settings-model-default">
              <div className="model-select-row settings-model-input-row">
                <label htmlFor="enabled-models">默认聊天模型</label>
                <select
                  id="enabled-models"
                  value={selectedModelId}
                  title={catalogMap.get(selectedModelId) ?? selectedModelId}
                  onChange={(event) => handleSetDefault(event.target.value)}
                >
                  {draftEnabledModels.map((modelId) => (
                    <option key={modelId} value={modelId}>
                      {catalogMap.get(modelId) ?? modelId}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ghost danger small"
                  onClick={() => setPendingDisable(selectedModelId)}
                >
                  停用
                </button>
              </div>
              {catalogMap.get(selectedModelId) && catalogMap.get(selectedModelId) !== selectedModelId ? (
                <div className="model-selected-meta">
                  <span className="model-id">{selectedModelId}</span>
                </div>
              ) : null}
            </div>
          )}
          <div className="model-select-row settings-model-input-row">
            <input
              className="search-input"
              type="search"
              placeholder="搜索模型名称或 ID"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              aria-label="搜索模型"
            />
            <button
              type="button"
              className="ghost small"
              disabled={catalogStatus === 'loading'}
              onClick={() => setCatalogReloadKey((v) => v + 1)}
              title="换分组后重新拉取模型列表"
            >
              {catalogStatus === 'loading' ? '…' : '↺ 刷新'}
            </button>
          </div>
          {catalogStatus === 'loading' ? <div className="catalog-status">加载中…</div> : null}
          {catalogStatus === 'error' ? <div className="catalog-status error">{catalogError}</div> : null}
          {searchTerm.trim().length > 0 ? (
            <div className="catalog-dropdown">
              {visibleCatalog.length === 0 && catalogStatus !== 'loading' ? (
                <div className="catalog-empty">未找到匹配模型。</div>
              ) : null}
              <ul className="catalog-results">
                {visibleCatalog.map((model) => {
                  const enabled = draftEnabledModels.includes(model.id)
                  return (
                    <li key={model.id} className="catalog-result-item">
                      <div className="catalog-meta">
                        <strong>{model.name ?? model.id}</strong>
                        <span className="model-id">{model.id}</span>
                        {model.context_length ? (
                          <span className="context-length">上下文 {model.context_length}</span>
                        ) : null}
                      </div>
                      <div className="catalog-actions">
                        {enabled ? (
                          <span className="badge subtle">已启用</span>
                        ) : (
                          <button type="button" onClick={() => handleEnableModel(model.id, false)}>
                            启用
                          </button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
              {filteredCatalog.length > visibleCatalog.length ? (
                <div className="catalog-hint">继续输入缩小范围。</div>
              ) : null}
            </div>
          ) : null}
          <div className="system-prompt-actions">
            <button
              type="button"
              className="primary"
              onClick={() => void handleSaveModelSettings()}
              disabled={!hasUnsavedModelSettings || modelStatus === 'saving'}
            >
              {modelStatus === 'saving' ? '保存中…' : '保存'}
            </button>
            {hasUnsavedModelSettings ? <span className="system-prompt-status">有未保存修改</span> : null}
            {modelStatus === 'saved' ? <span className="system-prompt-status">已保存</span> : null}
            {modelStatus === 'error' ? <span className="field-error">{modelError}</span> : null}
          </div>
        </section>
      </div>
    </section>
  )
}
