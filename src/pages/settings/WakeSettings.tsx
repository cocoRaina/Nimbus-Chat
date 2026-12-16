import { useCallback, useEffect, useState } from 'react'
import {
  fetchAutonomousWakeConfig,
  saveAutonomousWakeConfig,
  DEFAULT_WAKE_CONFIG,
  type AutonomousWakeConfig,
  type WakeFormat,
} from '../../storage/autonomousWake'

export default function WakeSettings({
  className,
  title,
  modelIds,
}: {
  className: string
  title?: string
  modelIds: string[]
}) {
  const [wakeConfig, setWakeConfig] = useState<AutonomousWakeConfig>(DEFAULT_WAKE_CONFIG)
  const [draftWakeConfig, setDraftWakeConfig] = useState<AutonomousWakeConfig>(DEFAULT_WAKE_CONFIG)
  const [wakeStatus, setWakeStatus] = useState<'idle' | 'loading' | 'saving' | 'saved' | 'error'>('idle')
  const [loaded, setLoaded] = useState(false)
  const [followChatModel, setFollowChatModel] = useState(true)
  const [wakeError, setWakeError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setWakeStatus('loading')
    void fetchAutonomousWakeConfig()
      .then((cfg) => {
        if (cancelled) return
        setWakeConfig(cfg)
        setDraftWakeConfig(cfg)
        setFollowChatModel(!cfg.wakeModel.trim())
        setLoaded(true)
        setWakeStatus('saved')
      })
      .catch(() => {
        if (cancelled) return
        setWakeError('读取自主唤醒设置失败，请刷新后重试')
        setWakeStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const wakeModel = followChatModel ? '' : draftWakeConfig.wakeModel.trim()
  const hasUnsavedWake =
    draftWakeConfig.enabled !== wakeConfig.enabled ||
    draftWakeConfig.wakeProvider !== wakeConfig.wakeProvider ||
    draftWakeConfig.maxWakesPerDay !== wakeConfig.maxWakesPerDay ||
    wakeModel !== wakeConfig.wakeModel ||
    draftWakeConfig.wakeFormat !== wakeConfig.wakeFormat

  const handleSaveWake = useCallback(async () => {
    setWakeStatus('saving')
    setWakeError(null)
    const config = { ...draftWakeConfig, wakeModel }
    const res = await saveAutonomousWakeConfig(config)
    if (res.ok) {
      setWakeConfig(config)
      setWakeStatus('saved')
    } else {
      setWakeStatus('error')
      setWakeError(res.error ?? '保存失败')
    }
  }, [draftWakeConfig, wakeModel])

  return (
    <section className={className}>
      {title && <h2>{title}</h2>}
      <div className="settings-form">
        {wakeStatus === 'loading' ? (
          <span className="settings-hint">读取中…</span>
        ) : (
          <>
            <div className="field-group">
              <label htmlFor="wakeEnabled">自主唤醒</label>
              <label className="toggle-control">
                <input
                  id="wakeEnabled"
                  type="checkbox"
                  checked={draftWakeConfig.enabled}
                  onChange={(event) =>
                    setDraftWakeConfig((c) => ({ ...c, enabled: event.target.checked }))
                  }
                />
                <span>{draftWakeConfig.enabled ? '已开启' : '已关闭'}</span>
              </label>
            </div>

            <fieldset className="wake-model-mode">
              <legend>唤醒模型</legend>
              <div className="wake-model-options">
                <label>
                  <input
                    type="radio"
                    name="wakeModelMode"
                    value="chat"
                    checked={followChatModel}
                    onChange={() => setFollowChatModel(true)}
                  />
                  <span>跟随聊天</span>
                </label>
                <label>
                  <input
                    type="radio"
                    name="wakeModelMode"
                    value="fixed"
                    checked={!followChatModel}
                    onChange={() => setFollowChatModel(false)}
                  />
                  <span>指定模型</span>
                </label>
              </div>
            </fieldset>
            {followChatModel ? (
              <span className="settings-hint">下次唤醒会跟随聊天的模型、渠道和 API 格式。中转需要服务端配置对应的地址和密钥。</span>
            ) : (
              <>
                <label htmlFor="wakeModel">指定唤醒模型</label>
                <input
                  id="wakeModel"
                  list="wakeModels"
                  maxLength={200}
                  value={draftWakeConfig.wakeModel}
                  onChange={(event) => setDraftWakeConfig((c) => ({ ...c, wakeModel: event.target.value }))}
                />
                <datalist id="wakeModels">
                  {modelIds.map((id) => <option key={id} value={id} />)}
                </datalist>
              </>
            )}

            {!followChatModel && (
              <>
                <label>唤醒走哪个站</label>
                <div className="system-prompt-actions" role="radiogroup" aria-label="唤醒使用的 API">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={draftWakeConfig.wakeProvider === 'openrouter'}
                    className={draftWakeConfig.wakeProvider === 'openrouter' ? 'primary' : 'ghost'}
                    onClick={() =>
                      setDraftWakeConfig((c) => ({
                        ...c,
                        wakeProvider: 'openrouter',
                        wakeFormat: c.wakeFormat === 'gemini' ? 'auto' : c.wakeFormat,
                      }))
                    }
                  >
                    OpenRouter
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={draftWakeConfig.wakeProvider === 'relay'}
                    className={draftWakeConfig.wakeProvider === 'relay' ? 'primary' : 'ghost'}
                    onClick={() =>
                      setDraftWakeConfig((c) => ({ ...c, wakeProvider: 'relay' }))
                    }
                  >
                    中转
                  </button>
                </div>
                <span className="settings-hint">
                  中转地址和密钥使用服务端配置。
                </span>

                <label htmlFor="wakeFormat">唤醒 API 格式</label>
                <select
                  id="wakeFormat"
                  value={draftWakeConfig.wakeFormat}
                  onChange={(event) => setDraftWakeConfig((c) => ({
                    ...c, wakeFormat: event.target.value as WakeFormat,
                  }))}
                >
                  <option value="auto">自动（Claude 原生，其余用 OpenAI 兼容）</option>
                  <option value="anthropic">Claude 原生</option>
                  <option value="openai">OpenAI 兼容</option>
                  {draftWakeConfig.wakeProvider === 'relay' && <option value="gemini">Gemini 原生</option>}
                </select>
              </>
            )}
            {wakeConfig.lastNote && <span className="settings-hint">上次唤醒 · {wakeConfig.lastNote}</span>}

            <label htmlFor="wakeMaxPerDay">每天最多唤醒次数 (1 - 12)</label>
            <input
              id="wakeMaxPerDay"
              type="number"
              min="1"
              max="12"
              step="1"
              value={draftWakeConfig.maxWakesPerDay}
              onChange={(event) => {
                const n = Math.round(Number(event.target.value))
                setDraftWakeConfig((c) => ({
                  ...c,
                  maxWakesPerDay: Number.isFinite(n) ? Math.max(1, Math.min(12, n)) : c.maxWakesPerDay,
                }))
              }}
            />
            <span className="settings-hint">
              他还会在这个上限内自己决定隔几小时醒一次（1–8h）、深夜 0–8 点不醒、你在聊天时让路。
            </span>

            <div className="system-prompt-actions">
              <button
                type="button"
                className="primary"
                onClick={() => void handleSaveWake()}
                disabled={!loaded || !hasUnsavedWake || (!followChatModel && !wakeModel) || wakeStatus === 'saving'}
              >
                {wakeStatus === 'saving' ? '保存中…' : '保存'}
              </button>
              {hasUnsavedWake ? <span className="system-prompt-status">有未保存修改</span> : null}
              {!hasUnsavedWake && wakeStatus === 'saved' ? (
                <span className="system-prompt-status">已保存</span>
              ) : null}
              {wakeStatus === 'error' ? (
                <span className="field-error">{wakeError ?? '保存失败'}</span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
