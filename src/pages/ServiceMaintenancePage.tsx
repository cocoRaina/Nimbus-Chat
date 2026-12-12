import { useAppBack } from '../navigation/useAppBack'
import { supabase } from '../supabase/client'
import { getVpsUrl } from '../storage/vpsConfig'
import { isNativeStreamAvailable, nativeStreamFetchOrThrow } from '../native/streamHttp'
import { useEffect, useRef, useState } from 'react'

type Report = {
  checkedAt: string
  gateway: boolean
  nginx: boolean
  ports: Record<'80' | '443' | '3000', boolean | null>
}

async function request(signal: AbortSignal, resource: string, body?: object) {
  const base = getVpsUrl()
  if (!base || new URL(base).protocol !== 'https:') throw new Error('请先配置 HTTPS 的 VPS 地址。')
  const { data } = await supabase?.auth.getSession() ?? {}
  if (!data?.session?.access_token) throw new Error('请重新登录 Nimbus。')
  const endpoint = base.replace(/\/$/, '') + '/api/' + resource
  const options = {
    method: body ? 'POST' : 'GET',
    signal,
    headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }
  const response = isNativeStreamAvailable()
    ? await nativeStreamFetchOrThrow(endpoint, { ...options, rejectRedirects: true }, 45_000)
    : await fetch(endpoint, { ...options, redirect: 'error' })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(typeof result.error === 'string' ? result.error : '无法读取 VPS 状态。')
  }
  return response
}

export default function ServiceMaintenancePage({ embedded = false }: { embedded?: boolean }) {
  const goBack = useAppBack('/settings/group/services')
  const active = useRef<AbortController | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => () => active.current?.abort(), [])

  async function run(action?: 'recover-nimbus' | 'reload-nginx') {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setMessage('')
    try {
      const response = await request(controller.signal, action ? 'maintenance/repair' : 'maintenance/status',
        action ? { action, confirm: true } : undefined)
      if (action) {
        const result = await response.json() as { verified: boolean; diagnosis: Report }
        if (controller.signal.aborted) return
        setReport(result.diagnosis)
        setMessage(result.verified ? '维修操作完成，复查通过。' : '操作已执行，服务状态还未确认恢复。')
      } else {
        const next = await response.json() as Report
        if (!controller.signal.aborted) setReport(next)
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '无法确认维修状态。')
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const content = <section className={embedded ? "blue-panel service-maintenance" : "blue-surface service-maintenance"}>
    {embedded && <h2>服务维护</h2>}
    <button className="ghost" type="button" disabled={busy} onClick={() => void run()}>检查服务与端口</button>
    {report && <>
      <dl>
        <div><dt>Nimbus API</dt><dd>{report.gateway ? '健康' : '无健康响应'}</dd></div>
        <div><dt>Nginx</dt><dd>{report.nginx ? '运行中' : '未确认运行'}</dd></div>
        {Object.entries(report.ports).map(([port, listening]) => <div key={port}>
          <dt>端口 {port}</dt><dd>{listening === null ? '未知' : listening ? '监听中' : '未监听'}</dd>
        </div>)}
      </dl>
      <small>检查于 {new Date(report.checkedAt).toLocaleTimeString()}</small>
      <div className="service-maintenance-buttons">
        {!report.gateway && <button className="ghost" type="button" disabled={busy} onClick={() => {
          if (window.confirm('尝试恢复 Nimbus API？若仍无健康响应，将通过 PM2 重启并复查。')) {
            void run('recover-nimbus')
          }
        }}>恢复 Nimbus API</button>}
        {report.nginx && <button className="ghost" type="button" disabled={busy} onClick={() => {
          if (window.confirm('检查 Nginx 配置并重载？配置检查通过后才会重载。')) void run('reload-nginx')
        }}>检查并重载 Nginx</button>}
      </div>
    </>}
    {busy && <p role="status">正在处理…</p>}
    {message && <p role="status">{message}</p>}
    </section>
  if (embedded) return content
  return <main className="blue-page blue-simple blue-settings">
    <header className="blue-page-heading blue-simple-heading">
      <button className="blue-small-control" type="button" aria-label="返回" onClick={goBack}>‹</button>
      <h1>服务维护</h1>
    </header>
    {content}
  </main>
}
