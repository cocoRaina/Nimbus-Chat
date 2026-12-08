import { useEffect, useRef, useState } from 'react'

type Report = {
  checkedAt: string
  gateway: boolean
  nginx: boolean
  ports: Record<'80' | '443' | '3000', boolean | null>
}

export default function StudioMaintenance({ request }: {
  request: (signal: AbortSignal, resource: string, body?: object) => Promise<Response>
}) {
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

  return <details className="studio-stat studio-maintenance">
    <summary><strong>VPS 维修</strong></summary>
    <button className="studio-status-action" type="button" disabled={busy} onClick={() => void run()}>检查服务与端口</button>
    {report && <>
      <dl>
        <div><dt>Nimbus API</dt><dd>{report.gateway ? '健康' : '无健康响应'}</dd></div>
        <div><dt>Nginx</dt><dd>{report.nginx ? '运行中' : '未确认运行'}</dd></div>
        {Object.entries(report.ports).map(([port, listening]) => <div key={port}>
          <dt>端口 {port}</dt><dd>{listening === null ? '未知' : listening ? '监听中' : '未监听'}</dd>
        </div>)}
      </dl>
      <small>检查于 {new Date(report.checkedAt).toLocaleTimeString()}</small>
      <div className="studio-maintenance-buttons">
        {!report.gateway && <button className="studio-status-action" type="button" disabled={busy} onClick={() => {
          if (window.confirm('尝试恢复 Nimbus API？若仍无健康响应，将通过 PM2 重启并复查。')) {
            void run('recover-nimbus')
          }
        }}>恢复 Nimbus API</button>}
        {report.nginx && <button className="studio-status-action" type="button" disabled={busy} onClick={() => {
          if (window.confirm('检查 Nginx 配置并重载？配置检查通过后才会重载。')) void run('reload-nginx')
        }}>检查并重载 Nginx</button>}
      </div>
    </>}
    {busy && <p role="status">正在处理…</p>}
    {message && <p role="status">{message}</p>}
  </details>
}
