import { Link } from 'react-router-dom'
import type { ChatSession } from '../types'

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
  ['朋友圈', '/snacks'], ['记忆', '/memory-vault'], ['健康', '/health-sync'],
  ['每日打卡', '/checkin'], ['设置', '/settings'], ['用量', '/usage'],
  ['导出', '/export'], ['控制台', '/console'],
]

export function LifePage() {
  return (
    <main className="blue-page" data-nimbus-scroll="tab">
      <header className="blue-page-heading"><h1>生活</h1></header>
      <ul className="blue-link-list">
        {lifeLinks.map(([label, route]) => <li key={route}><Link to={route}>{label}</Link></li>)}
      </ul>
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
