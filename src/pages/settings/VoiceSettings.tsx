import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../supabase/client'
import { getTtsConfig, saveTtsConfig, commitTtsConfig, hydrateTtsConfig, readbackTtsActive, DEFAULT_TTS_BASE, type TtsProvider, type TtsConfig } from '../../storage/ttsConfig'
import { getCallConfig, saveCallConfig, type CallConfig } from '../../storage/callConfig'

const TTS_MODELS = ['speech-2.8-turbo', 'speech-2.8-hd']
type VoiceModel = { id: string; name: string }

export default function VoiceSettings({ className }: { className: string }) {
  const [ttsDraft, setTtsDraft] = useState(() => getTtsConfig())
  const [voiceModels, setVoiceModels] = useState<VoiceModel[]>([])
  const [voiceModelSearch, setVoiceModelSearch] = useState('')
  const [voiceModelStatus, setVoiceModelStatus] = useState('')
  const voiceModelRequest = useRef<AbortController | null>(null)
  const [ttsApiKeyVisible, setTtsApiKeyVisible] = useState(false)
  const [ttsStatus, setTtsStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  // Diagnostic readback after Save: what the durable store actually holds.
  const [ttsCheck, setTtsCheck] = useState<
    { native: boolean; provider: string; voiceLen: number; keyLen: number } | null
  >(null)
  const [ttsError, setTtsError] = useState<string | null>(null)
  // Write-through: persist each TTS field to localStorage as it changes, not
  // only on the Save click. Filling these often means alt-tabbing to ElevenLabs
  // to copy the key/voice id; Android can reclaim the WebView in the background
  // and reload, wiping any draft that lived only in React state. Saving on every
  // change means a reload re-reads the same values instead of losing them.
  // 📞 语音通话（callhome）：开关 + 勿扰，挂在 TTS 区块里（通话依赖 TTS）
  const [callCfg, setCallCfg] = useState<CallConfig>(() => getCallConfig())
  const patchCall = useCallback((patch: Partial<CallConfig>) => {
    setCallCfg((c) => ({ ...c, ...patch }))
    saveCallConfig(patch)
  }, [])
  const patchTts = useCallback((patch: Partial<TtsConfig>) => {
    if (patch.elApiKey !== undefined || patch.provider !== undefined) {
      voiceModelRequest.current?.abort()
      voiceModelRequest.current = null
      setVoiceModels([])
      if (patch.provider !== undefined) setVoiceModelSearch('')
      setVoiceModelStatus('')
    }
    setTtsDraft((d) => ({ ...d, ...patch }))
    saveTtsConfig(patch)
    setTtsStatus('saved')
  }, [])
  useEffect(() => () => voiceModelRequest.current?.abort(), [])

  async function refreshVoiceModels() {
    if (voiceModelRequest.current) return
    const key = ttsDraft.elApiKey.trim()
    if (!key) {
      setVoiceModelStatus('请先填写 ElevenLabs API Key。')
      return
    }
    const controller = new AbortController()
    voiceModelRequest.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 15_000)
    setVoiceModelStatus('正在拉取模型…')
    try {
      if (!supabase) throw new Error('请先配置 Supabase。')
      const { data, error } = await supabase.functions.invoke<{ models?: VoiceModel[]; error?: string }>('tts', {
        body: { action: 'models', provider: 'elevenlabs', api_key: key },
        signal: controller.signal,
      })
      if (data?.error) throw new Error(data.error)
      if (error || !Array.isArray(data?.models)) {
        throw new Error('暂时无法读取模型列表。请确认语音服务已更新，或手动输入模型 ID。')
      }
      if (voiceModelRequest.current !== controller) return
      if (controller.signal.aborted) throw new Error('拉取超时')
      const models = [...new Map(data.models.map((model) => [model.id, model])).values()]
      setVoiceModels(models)
      setVoiceModelStatus(models.length ? `已拉取 ${models.length} 个语音模型。` : '供应商未返回可用的语音模型。')
    } catch (error) {
      if (voiceModelRequest.current !== controller) return
      setVoiceModelStatus(controller.signal.aborted ? '拉取超时，请重试。'
        : error instanceof TypeError ? '无法连接 ElevenLabs，请检查网络后重试。'
          : error instanceof Error ? error.message : '拉取失败，请重试。')
    } finally {
      window.clearTimeout(timeout)
      if (voiceModelRequest.current === controller) voiceModelRequest.current = null
    }
  }

  // On native, the WebView's localStorage may have dropped a recent write; pull
  // the durable Preferences copy back into the sync mirror, then refresh the
  // draft so re-opening this page shows what was actually saved.
  useEffect(() => {
    void hydrateTtsConfig().then(() => setTtsDraft(getTtsConfig()))
  }, [])

  return (
    <section className={className}>
      <div className="settings-form">
        <label className="header-menu-toggle" style={{ paddingLeft: 0 }}>
          <input
            type="checkbox"
            checked={ttsDraft.enabled}
            onChange={(e) => patchTts({ enabled: e.target.checked })}
          />
          <span>开启语音条</span>
        </label>

        <label htmlFor="tts-provider">供应商</label>
        <select id="tts-provider" value={ttsDraft.provider}
          onChange={(e) => patchTts({ provider: e.target.value as TtsProvider })}>
          <option value="minimax">MiniMax（中文最稳·按量便宜）</option>
          <option value="elevenlabs">ElevenLabs（最真实·会笑会叹气·免费档够轻量用）</option>
        </select>

        {ttsDraft.provider === 'elevenlabs' ? (
          <>
            <label htmlFor="tts-el-voice-id">Voice ID</label>
            <input id="tts-el-voice-id" type="text" value={ttsDraft.elVoiceId}
              onChange={(e) => patchTts({ elVoiceId: e.target.value })}
              placeholder="从 ElevenLabs 语音库复制（如 21m00Tcm...）" />
            <label htmlFor="tts-el-api-key">API Key</label>
            <div className="model-select-row">
              <input id="tts-el-api-key" type={ttsApiKeyVisible ? 'text' : 'password'} value={ttsDraft.elApiKey}
                onChange={(e) => patchTts({ elApiKey: e.target.value })}
                placeholder="sk_...（仅存本地）" />
              <button type="button" className="ghost small" onClick={() => setTtsApiKeyVisible((v) => !v)}>
                {ttsApiKeyVisible ? '隐藏' : '显示'}
              </button>
            </div>
            <label htmlFor="tts-el-stability">情绪稳定度（{ttsDraft.elStability}）</label>
            <select id="tts-el-stability" value={String(ttsDraft.elStability)}
              onChange={(e) => patchTts({ elStability: Number(e.target.value) })}>
              <option value="0">0 · Creative（最放飞·最有情绪）</option>
              <option value="0.5">0.5 · Natural（自然·推荐）</option>
              <option value="1">1 · Robust（最稳·像念稿）</option>
            </select>
            <span className="settings-hint">v3 支持文本内 [laughs]/[sighs] 等语气标签；免费档不自动扣费。</span>
          </>
        ) : (
          <>
            <label htmlFor="tts-voice-id">Voice ID</label>
            <input id="tts-voice-id" type="text" value={ttsDraft.voiceId}
              onChange={(e) => patchTts({ voiceId: e.target.value })}
              placeholder="moss_audio_..." />
            <label htmlFor="tts-api-key">API Key</label>
            <div className="model-select-row">
              <input id="tts-api-key" type={ttsApiKeyVisible ? 'text' : 'password'} value={ttsDraft.apiKey}
                onChange={(e) => patchTts({ apiKey: e.target.value })}
                placeholder="MiniMax API Key（仅存本地）" />
              <button type="button" className="ghost small" onClick={() => setTtsApiKeyVisible((v) => !v)}>
                {ttsApiKeyVisible ? '隐藏' : '显示'}
              </button>
            </div>
            <label htmlFor="tts-group-id">GroupId（MiniMax 控制台，可能必填）</label>
            <input id="tts-group-id" type="text" value={ttsDraft.groupId}
              onChange={(e) => patchTts({ groupId: e.target.value })}
              placeholder="留空先试，报错再填" />
            <label htmlFor="tts-base-url">Base URL</label>
            <input id="tts-base-url" type="text" value={ttsDraft.baseUrl}
              onChange={(e) => patchTts({ baseUrl: e.target.value })}
              placeholder={DEFAULT_TTS_BASE} />
            <span className="settings-hint">国际版 {DEFAULT_TTS_BASE}；国内账号用 https://api.minimaxi.com</span>
          </>
        )}

        <section className="voice-model-library" aria-labelledby="voice-model-library-title">
          <div className="section-title nested-prompt-title">
            <h2 id="voice-model-library-title" className="ui-title">语音模型库</h2>
            <p>当前模型：{ttsDraft.provider === 'elevenlabs' ? ttsDraft.elModel : ttsDraft.model}</p>
          </div>
          <div className="model-select-row">
            <input className="search-input" type="search" aria-label="搜索语音模型"
              placeholder="搜索模型名称或输入模型 ID" value={voiceModelSearch}
              onChange={(event) => setVoiceModelSearch(event.target.value)} />
            {ttsDraft.provider === 'elevenlabs' && <button type="button" className="ghost small"
              disabled={voiceModelStatus === '正在拉取模型…'}
              onClick={() => void refreshVoiceModels()}>刷新模型</button>}
          </div>
          {voiceModelStatus && <p className="catalog-status" role="status">{voiceModelStatus}</p>}
          {ttsDraft.provider === 'minimax' && <p className="settings-hint">可从内置列表选择，也可以输入 MiniMax 文档中的模型 ID。</p>}
          <ul className="catalog-results">
            {(ttsDraft.provider === 'elevenlabs' ? voiceModels : TTS_MODELS.map((id) => ({ id, name: id })))
              .filter(({ id, name }) => `${name} ${id}`.toLowerCase().includes(voiceModelSearch.trim().toLowerCase()))
              .map(({ id, name }) => {
                const eleven = ttsDraft.provider === 'elevenlabs'
                const selected = id === (eleven ? ttsDraft.elModel : ttsDraft.model)
                return <li key={id} className="catalog-result-item">
                  <div className="catalog-result-info">
                    <strong>{name}</strong>
                    {name !== id && <span className="model-id">{id}</span>}
                  </div>
                  <button type="button" className="ghost small" disabled={selected}
                    onClick={() => patchTts(eleven ? { elModel: id } : { model: id })}>
                    {selected ? '使用中' : '使用'}
                  </button>
                </li>
              })}
          </ul>
          {voiceModelSearch.trim() && <button type="button" className="ghost small" onClick={() => {
            const id = voiceModelSearch.trim()
            patchTts(ttsDraft.provider === 'elevenlabs' ? { elModel: id } : { model: id })
            setVoiceModelSearch('')
          }}>使用手动输入的 ID</button>}
        </section>

        <div className="system-prompt-actions">
          <button type="button" className="primary"
            disabled={ttsStatus === 'saving'}
            onClick={() => {
              setTtsStatus('saving')
              setTtsError(null)
              setTtsCheck(null)
              void (async () => {
                try {
                  await commitTtsConfig(ttsDraft)
                  // Read it straight back out of durable storage to prove it landed.
                  setTtsCheck(await readbackTtsActive())
                  setTtsStatus('saved')
                } catch (e) {
                  setTtsError(e instanceof Error ? e.message : String(e))
                  setTtsStatus('idle')
                }
              })()
            }}>
            {ttsStatus === 'saving' ? '保存中…' : '保存'}
          </button>
          {ttsStatus === 'saved' ? <span className="system-prompt-status">已保存 ✓</span> : null}
        </div>
        {ttsCheck ? (
          <span className="settings-hint">
            存储自检 → 原生存储:{ttsCheck.native ? '开' : '关(localStorage)'}｜
            供应商:{ttsCheck.provider}｜Voice ID:{ttsCheck.voiceLen}位｜API Key:{ttsCheck.keyLen}位
            {ttsCheck.voiceLen > 0 && ttsCheck.keyLen > 0 ? '（已落盘✓）' : '（写入失败❌）'}
          </span>
        ) : null}
        {ttsError ? <span className="voice-bar__err">保存出错：{ttsError}</span> : null}
        <span className="settings-hint">边填自动存；填完点「保存」更稳。</span>

        <hr />
        <label className="header-menu-toggle" style={{ paddingLeft: 0 }}>
          <input
            type="checkbox"
            checked={callCfg.enabled}
            onChange={(e) => patchCall({ enabled: e.target.checked })}
          />
          <span>📞 开启语音通话（callhome）</span>
        </label>
        <span className="settings-hint">
          TA 可主动打来（回复带 [call:理由] 全屏响铃 90 秒，没接留语音），右上角 📞 也能打给 TA。按住说话轮次制，需先配好上面的 TTS。
        </span>
        <label className="header-menu-toggle" style={{ paddingLeft: 0 }}>
          <input
            type="checkbox"
            checked={callCfg.dnd}
            onChange={(e) => patchCall({ dnd: e.target.checked })}
          />
          <span>🔕 勿扰模式（拦下 TA 的主动来电）</span>
        </label>
        <span className="settings-hint">聊天里说「开勿扰」也能切。</span>
      </div>
    </section>
  )
}
