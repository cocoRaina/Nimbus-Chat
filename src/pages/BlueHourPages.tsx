import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ChatSession } from '../types'
import { fetchRecentCheckins } from '../storage/supabaseSync'
import { isVpsConfigured } from '../storage/vpsConfig'
import { useAppBack } from '../navigation'

export function ChatLanding({ sessions, ready }: { sessions: ChatSession[]; ready: boolean }) {
  return (
    <main className="blue-page" data-nimbus-scroll="tab">
      <header className="blue-page-heading"><h1>聊天</h1></header>
      {!ready ? <p role="status">正在加载会话…</p> : sessions.length ? (
        <ul className="blue-link-list">
          {sessions.map((session) => (
            <li key={session.id}><Link to={`/chat/${session.id}`}>{session.title || '未命名会话'}</Link></li>
          ))}
        </ul>
      ) : <Link className="blue-primary-link" to="/chat">开始聊天</Link>}
    </main>
  )
}

const lifeLinks = [
  ['朋友圈', '/snacks', 'M3 5h18v12H8l-5 4z M7 10h10M7 13h7'],
  ['每日打卡', '/checkin', 'M4 5h16v16H4z M8 3v4m8-4v4m-9 7 3 3 6-6'],
  ['健康', '/health-sync', 'M12 20 4 12C-1 6 7 1 12 7c5-6 13-1 8 5z'],
  ['记忆库', '/memory-vault', 'M4 4h16v16H4z M8 8h8m-8 4h8m-8 4h5'],
  ['相册', '/memory-vault?view=album', 'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.1'],
  ['日记', '/memory-vault?view=diaries', 'M5 3h14v18H5z M9 8h6m-6 4h6m-6 4h4'],
  ['信件', '/memory-vault?view=letters', 'M3 5h18v14H3z M3 6l9 7 9-7'],
  ['随笔', '/memory-vault?view=essays', 'm4 20 4-1L21 6l-3-3L5 16z M15 6l3 3'],
] as const

const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

export function LifePage() {
  const [today] = useState(() => new Date())
  const [selected, setSelected] = useState(today)
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1))
  const [checked, setChecked] = useState<Set<string> | null>(null)

  useEffect(() => {
    let active = true
    void fetchRecentCheckins().then((rows) => {
      if (active) setChecked(new Set(rows.map(({ checkinDate }) => checkinDate)))
    }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const weekday = (month.getDay() + 6) % 7
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const selectedKey = dateKey(selected)
  const todayKey = dateKey(today)
  return (
    <main className="blue-page blue-simple" data-nimbus-scroll="tab">
      <header className="blue-page-heading blue-simple-heading">
        <h1>Life</h1>
        <Link className="blue-small-control" aria-label="设置" to="/settings">
          <Icon path="M9 3h6l1 3 3 1 2 4-2 2v4l-4 3-3-1-3 1-4-3v-4l-2-2 2-4 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0" />
        </Link>
      </header>
      <nav className="blue-life-grid" aria-label="生活功能">
        {lifeLinks.map(([label, route, icon]) => (
          <Link key={route} to={route}><Icon path={icon} /><span>{label}</span></Link>
        ))}
      </nav>
      <section className="blue-surface blue-calendar" aria-label="打卡日历">
        <header>
          <button className="blue-small-control" type="button" aria-label="上个月" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
          <div className="blue-calendar-heading">
            <h2>打卡日历</h2>
            <span>{month.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })}</span>
          </div>
          <button className="blue-small-control" type="button" aria-label="下个月" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
        </header>
        <div className="blue-calendar-grid">
          {['一', '二', '三', '四', '五', '六', '日'].map((label) => <span key={label}>{label}</span>)}
          {Array.from({ length: weekday }, (_, index) => <span aria-hidden="true" key={`empty-${index}`} />)}
          {Array.from({ length: count }, (_, index) => {
            const date = new Date(month.getFullYear(), month.getMonth(), index + 1)
            const key = dateKey(date)
            const marked = checked?.has(key)
            return <button key={key} className={marked ? 'has-checkin' : undefined} type="button"
              aria-label={`${key}${marked ? '，已打卡' : ''}`} aria-pressed={selectedKey === key}
              aria-current={key === todayKey ? 'date' : undefined} onClick={() => setSelected(date)}>{index + 1}</button>
          })}
        </div>
        <p className="blue-calendar-legend"><span aria-hidden="true" />圆点表示已打卡 · 最近 60 条记录</p>
      </section>
      <section className="blue-day" aria-label="所选日期打卡记录">
        <header>
          <h2>{selected.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}</h2>
          {selectedKey !== todayKey && <button type="button" onClick={() => {
            setSelected(today)
            setMonth(new Date(today.getFullYear(), today.getMonth(), 1))
          }}>回到今天</button>}
        </header>
        <Link className="blue-surface blue-settings-row" to="/checkin">
          <span><strong>每日打卡</strong><small>{checked ? (checked.has(selectedKey) ? '已打卡' : '没有近期打卡记录') : '查看打卡记录'}</small></span>
          <span aria-hidden="true">›</span>
        </Link>
      </section>
    </main>
  )
}

const preference = '/settings/preferences'

export function SettingsLanding() {
  const goBack = useAppBack('/life')
  return (
    <main className="blue-page blue-simple blue-settings" data-nimbus-scroll="settings">
      <header className="blue-page-heading blue-simple-heading">
        <button className="blue-small-control" type="button" aria-label="返回" onClick={goBack}>‹</button><h1>Settings</h1>
      </header>
      <div className="blue-settings-list">
        <div className="blue-surface blue-settings-group">
          <strong>外观与主题</strong>
          <div><Link to="/home-layout">首页与壁纸</Link><Link to={`${preference}?section=appearance`}>头像</Link></div>
        </div>
        <Link className="blue-surface blue-settings-row" to={`${preference}?section=models`}><span><strong>模型与 API</strong><small>默认聊天模型与供应商</small></span><span aria-hidden="true">›</span></Link>
        <div className="blue-surface blue-settings-group">
          <span className="blue-settings-status"><strong>VPS 与控制台</strong><small>{isVpsConfigured() ? '已配置' : '未配置'}</small></span>
          <div><Link to={`${preference}?section=vps`}>连接配置与推送</Link><Link to="/console">打开控制台</Link></div>
        </div>
        <Link className="blue-surface blue-settings-row" to="/usage"><span><strong>用量与诊断</strong><small>用量、错误与运行记录</small></span><span aria-hidden="true">›</span></Link>
        <div className="blue-surface blue-settings-group">
          <strong>语音与天气</strong>
          <div><Link to={`${preference}?section=voice`}>语音</Link><Link to={`${preference}?section=weather`}>天气</Link></div>
        </div>
        <Link className="blue-surface blue-settings-row" to="/export"><span><strong>数据与导出</strong><small>查看原有导出选项</small></span><span aria-hidden="true">›</span></Link>
        <Link className="blue-surface blue-settings-row" to={`${preference}?section=advanced`}><span><strong>高级设置</strong><small>思考、记忆、人设与自主唤醒</small></span><span aria-hidden="true">›</span></Link>
      </div>
    </main>
  )
}

export function StudioPage() {
  return (
    <main className="blue-page" data-nimbus-scroll="tab">
      <header className="blue-page-heading"><h1>Studio</h1><p>工作室</p></header>
      <section className="glass-card blue-studio">
        <h2>协作会话</h2>
        <p>三方会话和 Codex 接入将在后续阶段提供。</p>
      </section>
    </main>
  )
}
