import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { User } from '@supabase/supabase-js'
import type { ChatMessage, ChatSession } from '../types'
import { isVpsConfigured } from '../storage/vpsConfig'
import { useAppBack } from '../navigation'
import { getChatListPreview } from './ChatPage'
import LocalAvatar from '../components/LocalAvatar'

export function ChatLanding({ sessions, messages, ready, onCreate }: {
  sessions: ChatSession[]
  messages: ChatMessage[]
  ready: boolean
  onCreate: () => Promise<ChatSession>
}) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [failed, setFailed] = useState(false)
  const avatar = localStorage.getItem('syzygy-homepage-avatar')
  const recent = useMemo(() => {
    const previews = new Map<string, { date: string; text: string }>()
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]
      if (previews.has(message.sessionId)) continue
      const text = getChatListPreview(message)
      if (text) previews.set(message.sessionId, { date: message.createdAt, text })
    }
    return previews
  }, [messages])
  const keyword = query.trim().toLowerCase()
  const activity = (session: ChatSession) =>
    new Date(recent.get(session.id)?.date ?? session.updatedAt).getTime() || 0
  const matching = sessions
    .filter(({ id, title }) => title.toLowerCase().includes(keyword) || recent.get(id)?.text.toLowerCase().includes(keyword))
    .sort((a, b) => Number(a.isArchived) - Number(b.isArchived) || activity(b) - activity(a))

  return (
    <main className="blue-page blue-simple blue-chat-list" data-nimbus-scroll="tab">
      <header className="blue-page-heading blue-simple-heading">
        <h1>Chat</h1>
        <button className="blue-small-control" type="button" aria-label="新建会话" disabled={!ready || creating}
          onClick={async () => {
            setCreating(true)
            setFailed(false)
            try {
              const session = await onCreate()
              navigate(`/chat/${session.id}`)
            } catch {
              setFailed(true)
            } finally {
              setCreating(false)
            }
          }}>＋</button>
      </header>
      <input className="blue-chat-search" type="search" aria-label="搜索会话" placeholder="搜索会话"
        value={query} onChange={(event) => setQuery(event.target.value)} />
      {failed && <p role="alert">新建会话失败，请重试。</p>}
      {!ready ? <p role="status">正在加载会话…</p> : matching.length ? (
        <ul className="blue-conversations">
          {matching.map((session) => {
            const preview = recent.get(session.id)
            const date = new Date(preview?.date ?? session.updatedAt)
            const time = Number.isNaN(date.getTime()) ? '' : date.toDateString() === new Date().toDateString()
              ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
              : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
            return (
              <li key={session.id}><Link to={`/chat/${session.id}`}>
                <span className="blue-conversation-avatar" aria-hidden="true">
                  {avatar ? <img src={avatar} alt="" /> : <Icon path="M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2" />}
                </span>
                <span className="blue-conversation-copy">
                  <strong>{session.title || '未命名会话'}</strong>
                  <small>{preview?.text ?? '暂无消息'}</small>
                </span>
                <time>{time}</time>
              </Link></li>
            )
          })}
        </ul>
      ) : <p>{keyword ? '没有匹配的会话' : '还没有会话，点右上角开始聊天。'}</p>}
    </main>
  )
}

const lifeGroups = [
  { title: '日常', links: [
    ['朋友圈', '/snacks', 'M3 5h18v12H8l-5 4z M7 10h10M7 13h7'],
    ['每日打卡', '/checkin', 'M4 5h16v16H4z M8 3v4m8-4v4m-9 7 3 3 6-6'],
    ['健康', '/health-sync', 'M12 20 4 12C-1 6 7 1 12 7c5-6 13-1 8 5z'],
  ] },
  { title: '收藏', links: [
    ['相册', '/memory-vault?view=album', 'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.1'],
    ['玩具库', '/memory-vault?view=toybox', 'm12 3 9 5v8l-9 5-9-5V8z M3 8l9 5 9-5m-9 5v8'],
    ['随笔', '/memory-vault?view=essays', 'm4 20 4-1L21 6l-3-3L5 16z M15 6l3 3'],
  ] },
  { title: '回忆', links: [
    ['记忆库', '/memory-vault', 'M4 4h16v16H4z M8 8h8m-8 4h8m-8 4h5'],
  ] },
] as const

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

export function LifePage() {
  return (
    <main className="blue-page blue-simple blue-life" data-nimbus-scroll="tab">
      <header className="blue-page-heading blue-simple-heading">
        <h1>Life</h1>
        <Link className="blue-small-control" aria-label="个人资料" to="/settings">
          <Icon path="M9 3h6l1 3 3 1 2 4-2 2v4l-4 3-3-1-3 1-4-3v-4l-2-2 2-4 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0" />
        </Link>
      </header>
      {lifeGroups.map(({ title, links }) => (
        <section className="blue-life-group" key={title} aria-label={title}>
          <h2>{title}</h2>
          <nav className="blue-life-list" aria-label={title}>
            {links.map(([label, route, icon]) => (
              <Link key={route} className={route === '/memory-vault' ? 'blue-life-memory' : undefined} to={route}>
                <Icon path={icon} />
                <span>{label}{route === '/memory-vault' && <small>日记、交接信与时间轴</small>}</span>
                <span className="blue-life-arrow" aria-hidden="true">›</span>
              </Link>
            ))}
          </nav>
        </section>
      ))}
    </main>
  )
}

const preference = '/settings/preferences'

type ProfileLink = {
  label: string
  to: string
  detail?: string
}

function ProfileGroup({ title, links }: { title: string; links: ProfileLink[] }) {
  return (
    <section className="blue-profile-group" aria-label={title}>
      <h2>{title}</h2>
      <div className="blue-surface">
        {links.map(({ label, to, detail }) => (
          <Link className="blue-settings-row" key={to} to={to}>
            <strong>{label}</strong>
            <span className="blue-profile-row-end">
              {detail && <small>{detail}</small>}
              <span aria-hidden="true">›</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export function ProfilePage({ user }: { user: User | null }) {
  const goBack = useAppBack('/life')
  const name = user?.user_metadata?.display_name
  const displayName = typeof name === 'string' && name.trim() ? name.trim() : '我的资料'

  return (
    <main className="blue-page blue-simple blue-settings" data-nimbus-scroll="profile">
      <header className="blue-page-heading blue-simple-heading">
        <button className="blue-small-control" type="button" aria-label="返回" onClick={goBack}>‹</button>
        <h1>Profile</h1>
      </header>
      <section className="blue-profile-identity" aria-label="个人资料">
        <div className="blue-profile-avatars">
          <div className="blue-profile-avatar">
            <LocalAvatar storageKey="my-homepage-avatar" alt="我的头像" uploadLabel="上传我的头像" />
          </div>
          <div className="blue-profile-avatar">
            <LocalAvatar storageKey="syzygy-homepage-avatar" alt="沈暮的头像" uploadLabel="上传沈暮头像" />
          </div>
        </div>
        <div>
          <h2>{displayName}</h2>
          {user?.email && <p>{user.email}</p>}
          <Link to="/auth">管理账号</Link>
        </div>
      </section>
      <div className="blue-settings-list">
        <ProfileGroup title="个性化" links={[
          { label: '首页与壁纸', to: '/home-layout' },
          { label: '语音', to: `${preference}?section=voice` },
          { label: '天气', to: `${preference}?section=weather` },
        ]} />
        <ProfileGroup title="连接与诊断" links={[
          { label: '模型与 API', to: `${preference}?section=models` },
          { label: 'VPS 与推送', to: `${preference}?section=vps`, detail: isVpsConfigured() ? '已配置' : '未配置' },
          { label: '控制台', to: '/console' },
          { label: '用量与诊断', to: '/usage' },
        ]} />
        <ProfileGroup title="更多" links={[
          { label: '数据与导出', to: '/export' },
          { label: '高级设置', to: `${preference}?section=advanced` },
        ]} />
      </div>
    </main>
  )
}
