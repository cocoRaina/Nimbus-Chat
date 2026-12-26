import type { useSettingsForm } from './useSettingsForm'

export function GenerationSettings({
  sectionClass,
  category,
  titles,
  temperatureInput,
  handleTemperatureChange,
  errors,
  topPInput,
  handleTopPChange,
  maxTokensInput,
  handleMaxTokensChange,
  draftChatReasoning,
  handleChatReasoningToggle,
  draftChatHighReasoning,
  handleChatHighReasoningToggle,
  draftManualThinking,
  handleManualThinkingToggle,
}: ReturnType<typeof useSettingsForm>['generation']) {
  return (
    <section className={sectionClass}>
      {category && <h2>{titles.generation}</h2>}
      <div className="settings-form">
        <div className="field-group">
          <label htmlFor="temperature">温度 (0 - 2)</label>
          <input
            id="temperature"
            type="number"
            min="0"
            max="2"
            step="0.1"
            value={temperatureInput}
            onChange={(event) => handleTemperatureChange(event.target.value)}
          />
          {errors.temperature ? <span className="field-error">{errors.temperature}</span> : null}
        </div>
        <div className="field-group">
          <label htmlFor="topP">Top P (0 - 1)</label>
          <input
            id="topP"
            type="number"
            min="0"
            max="1"
            step="0.05"
            value={topPInput}
            onChange={(event) => handleTopPChange(event.target.value)}
          />
          {errors.topP ? <span className="field-error">{errors.topP}</span> : null}
        </div>
        <div className="field-group">
          <label htmlFor="maxTokens">最大 tokens (32 - 4000)</label>
          <input
            id="maxTokens"
            type="number"
            min="32"
            max="4000"
            step="1"
            value={maxTokensInput}
            onChange={(event) => handleMaxTokensChange(event.target.value)}
          />
          {errors.maxTokens ? <span className="field-error">{errors.maxTokens}</span> : null}
        </div>
        <div className="settings-subhead">🔮 思考链</div>
        <div className="field-group">
          <label htmlFor="chatReasoningEnabled">日常聊天思考链</label>
          <label className="toggle-control">
            <input
              id="chatReasoningEnabled"
              type="checkbox"
              checked={draftChatReasoning}
              onChange={(event) => handleChatReasoningToggle(event.target.checked)}
            />
            <span>{draftChatReasoning ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        <div className="field-group">
          <label htmlFor="chatHighReasoningEnabled">
            聊天：高触发 Thinking（仅非 Claude 模型，如 GPT-5.x）
          </label>
          <label className="toggle-control">
            <input
              id="chatHighReasoningEnabled"
              type="checkbox"
              checked={draftChatHighReasoning}
              onChange={(event) => handleChatHighReasoningToggle(event.target.checked)}
            />
            <span>{draftChatHighReasoning ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        <p className="field-help">
          仅对非 Claude 的 reasoning 模型（如 GPT-5.x）生效：开启后附加 reasoning: effort=high。Claude
          系列不受此开关影响——它每轮固定带思考链，深度思考档已移除（实测会撑大 prompt、破坏缓存）。
        </p>
        <div className="field-group">
          <label htmlFor="manualThinkingOnly">纯手写思考链（不发原生参数）</label>
          <label className="toggle-control">
            <input
              id="manualThinkingOnly"
              type="checkbox"
              checked={draftManualThinking}
              onChange={(event) => handleManualThinkingToggle(event.target.checked)}
            />
            <span>{draftManualThinking ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        <p className="field-help">
          开启后，任何模型都<strong>不再发送原生 thinking 参数</strong>（reasoning:…），只靠给模型的
          &lt;thinking&gt; 标签提醒来产生思考链，前端把标签折进思考面板。适合原生思考会
          400/卡死的模型/中转（如某些中转的
          opus-5）。关闭则为默认：支持的模型走原生思考、手写标签兜底。注意：opus-5
          系列即使关掉此开关也已被内置名单强制走手写。
        </p>
      </div>
    </section>
  )
}
