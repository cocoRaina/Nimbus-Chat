import { useState } from 'react'
import {
  clearQWeatherCredential,
  getQWeatherCredential,
  saveQWeatherCredential,
} from '../../storage/qweatherKey'
import { peekCachedWeather, fetchCurrentWeather, type WeatherSnapshot } from '../../storage/weather'

export default function WeatherSettings({ className, title }: { className: string; title?: string }) {
  const [qweatherHost, setQweatherHost] = useState(() => getQWeatherCredential()?.apiHost ?? '')
  const [qweatherPem, setQweatherPem] = useState(() => getQWeatherCredential()?.privateKeyPem ?? '')
  const [qweatherPemVisible, setQweatherPemVisible] = useState(false)
  const [qweatherKid, setQweatherKid] = useState(() => getQWeatherCredential()?.credentialId ?? '')
  const [qweatherSub, setQweatherSub] = useState(() => getQWeatherCredential()?.projectId ?? '')
  const [qweatherCredStatus, setQweatherCredStatus] = useState<'idle' | 'saved'>('idle')
  const [weatherSnap, setWeatherSnap] = useState<WeatherSnapshot | null>(() => peekCachedWeather())
  const [weatherRefreshing, setWeatherRefreshing] = useState(false)

  return (
    <section className={className}>
      {title && <h2>{title}</h2>}
      <div className="settings-form">
        <span className="settings-hint">第一栏填专属 API Host（形如 abc123.qweatherapi.com，不填会 403），第二栏填16进制 API Key。Ed25519 才需下面的 PEM+凭据ID+项目ID。</span>

        <label htmlFor="qweather-host">API Host（控制台「设置」页）</label>
        <input
          id="qweather-host"
          type="text"
          value={qweatherHost}
          onChange={(e) => { setQweatherHost(e.target.value); setQweatherCredStatus('idle') }}
          placeholder="如 abc123def.qweatherapi.com"
        />

        <label htmlFor="qweather-pem">API Key（和风天气）</label>
        <div className="model-select-row">
          <input
            id="qweather-pem"
            type={qweatherPemVisible ? 'text' : 'password'}
            value={qweatherPem}
            onChange={(e) => { setQweatherPem(e.target.value); setQweatherCredStatus('idle') }}
            placeholder="-----BEGIN PRIVATE KEY-----..."
          />
          <button type="button" className="ghost small" onClick={() => setQweatherPemVisible((v) => !v)}>
            {qweatherPemVisible ? '隐藏' : '显示'}
          </button>
        </div>

        <label htmlFor="qweather-kid">凭据ID（kid，Ed25519 凭据才需要填）</label>
        <input
          id="qweather-kid"
          type="text"
          value={qweatherKid}
          onChange={(e) => { setQweatherKid(e.target.value); setQweatherCredStatus('idle') }}
          placeholder="如 CA5CN4E7H8（普通 API Key 可留空）"
        />

        <label htmlFor="qweather-sub">项目ID（sub，Ed25519 凭据才需要填）</label>
        <input
          id="qweather-sub"
          type="text"
          value={qweatherSub}
          onChange={(e) => { setQweatherSub(e.target.value); setQweatherCredStatus('idle') }}
          placeholder="控制台项目 ID（普通 API Key 可留空）"
        />

        <div className="system-prompt-actions">
          <button
            type="button"
            className="primary"
            onClick={() => {
              const pem = qweatherPem.trim()
              if (!pem) return
              saveQWeatherCredential({
                privateKeyPem: pem,
                credentialId: qweatherKid.trim(),
                projectId: qweatherSub.trim(),
                apiHost: qweatherHost.trim(),
              })
              setQweatherCredStatus('saved')
            }}
            disabled={!qweatherPem.trim()}
          >
            保存
          </button>
          <button
            type="button"
            className="ghost danger"
            onClick={() => {
              clearQWeatherCredential()
              setQweatherHost('')
              setQweatherPem('')
              setQweatherKid('')
              setQweatherSub('')
              setQweatherCredStatus('idle')
            }}
            disabled={!qweatherPem.trim() && !qweatherKid.trim() && !qweatherSub.trim() && !qweatherHost.trim()}
          >
            清除
          </button>
          {qweatherCredStatus === 'saved' ? <span className="system-prompt-status">已保存到本地</span> : null}
        </div>

        <label>当前天气缓存</label>
        {weatherSnap ? (
          <div className="settings-hint" style={{ fontFamily: 'monospace', lineHeight: 1.7 }}>
            <div>来源：{weatherSnap.source === 'qweather' ? '✅ 和风天气' : `⚠️ Open-Meteo${weatherSnap.qweatherError ? `（和风失败: ${weatherSnap.qweatherError}）` : '（未填 key）'}`}</div>
            <div>坐标：{weatherSnap.lat.toFixed(4)}, {weatherSnap.lon.toFixed(4)}</div>
            <div>城市：{weatherSnap.city ?? '未知'}</div>
            <div>天气：{weatherSnap.temperatureC}°C {weatherSnap.condition}</div>
            <div>刷新于：{new Date(weatherSnap.fetchedAt).toLocaleTimeString('zh-CN')}</div>
          </div>
        ) : (
          <p className="settings-hint">暂无缓存（沈暮开口前不会主动定位）</p>
        )}
        <div className="system-prompt-actions">
          <button
            type="button"
            className="ghost small"
            disabled={weatherRefreshing}
            onClick={async () => {
              setWeatherRefreshing(true)
              window.localStorage.removeItem('nimbus_weather_cache_v1')
              try {
                const snap = await fetchCurrentWeather()
                setWeatherSnap(snap)
              } finally {
                setWeatherRefreshing(false)
              }
            }}
          >
            {weatherRefreshing ? '定位中…' : '强制刷新'}
          </button>
        </div>
      </div>
    </section>
  )
}
