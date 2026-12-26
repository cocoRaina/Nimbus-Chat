import { getVpsUrl, saveVpsUrl, getVpsApiKey, saveVpsApiKey, isVpsConfigured, isBackgroundChatEnabled, setBackgroundChatEnabled } from '../../storage/vpsConfig'
import { useState } from 'react'

import { isPushSupported, isPushSubscribed, subscribePush, unsubscribePush } from '../../storage/webPush'

export default function ServiceSettings({ className, title }: { className: string; title?: string }) {
  const [vpsUrl, setVpsUrl] = useState(() => getVpsUrl())
  const [vpsApiKey, setVpsApiKey] = useState(() => getVpsApiKey())
  const [vpsSaved, setVpsSaved] = useState(false)

  const [backgroundEnabled, setBackground] = useState(isBackgroundChatEnabled)
  const [pushEnabled, setPushEnabled] = useState(() => isPushSubscribed())
  const [pushBusy, setPushBusy] = useState(false)

  return (
    <section id="preferences-vps" className={className}>
      {title && <h2>{title}</h2>}
      <div className="settings-form">
        <label htmlFor="vpsUrl">VPS 地址</label>
        <input
          id="vpsUrl"
          type="url"
          placeholder="https://api.example.com"
          value={vpsUrl}
          onChange={(e) => { setVpsUrl(e.target.value); setVpsSaved(false) }}
        />
        <span className="settings-hint">Nginx 反代后的 HTTPS 地址，末尾不加 /</span>

        <label htmlFor="vpsApiKey">API Key</label>
        <input
          id="vpsApiKey"
          type="password"
          placeholder="nimbus-api-key"
          value={vpsApiKey}
          onChange={(e) => { setVpsApiKey(e.target.value); setVpsSaved(false) }}
        />

        <div className="system-prompt-actions">
          <button
            type="button"
            className="primary"
            onClick={() => {
              saveVpsUrl(vpsUrl)
              saveVpsApiKey(vpsApiKey)
              setVpsSaved(true)
            }}
          >
            保存
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              saveVpsUrl('')
              saveVpsApiKey('')

              setBackgroundChatEnabled(false)
              setBackground(false)
              setVpsUrl('')
              setVpsApiKey('')
              setVpsSaved(false)
            }}
          >
            清除
          </button>
          {vpsSaved ? <span className="system-prompt-status">已保存</span> : null}
        </div>

        {isVpsConfigured() && (
          <label>
            <input type="checkbox" checked={backgroundEnabled} onChange={(event) => {
              const enabled = event.target.checked
              setBackgroundChatEnabled(enabled)
              setBackground(enabled)
            }} />
            文字聊天交给 VPS 后台回复（单勾已发送，双勾可退出）
            <span className="settings-hint">图片、语音、渠道不匹配，或 VPS 不支持所选缓存模式时，仍在前台回复。后台工具范围与前台不同。</span>
          </label>
        )}

        {isVpsConfigured() && isPushSupported() && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--hairline, rgba(0,0,0,0.06))' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={pushEnabled}
                disabled={pushBusy}
                onChange={async () => {
                  setPushBusy(true)
                  try {
                    if (pushEnabled) {
                      await unsubscribePush()
                      setPushEnabled(false)
                    } else {
                      const ok = await subscribePush()
                      setPushEnabled(ok)
                    }
                  } finally {
                    setPushBusy(false)
                  }
                }}
                style={{ accentColor: 'var(--ab-strong, #6c5ce7)', width: 18, height: 18 }}
              />
              <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                {pushBusy ? '处理中…' : '推送通知'}
              </span>
            </label>
            <span className="settings-hint">开启后，小机发送通知时会推送到这台设备</span>
          </div>
        )}
      </div>
    </section>
  )
}
