import { useRef, useState } from 'react'
import { useChatThemes } from '../../hooks/useChatThemes'
import ConfirmDialog from '../../components/ConfirmDialog'
import { chatThemeStyle, removeChatTheme, setChatTheme, type ChatTheme } from '../../storage/chatThemes'
import './ChatThemeSettings.css'

export default function ChatThemeSettings({ userId }: { userId: string }) {
  const { active, themes, ready, error } = useChatThemes(userId)
  const fileInput = useRef<HTMLInputElement>(null)
  const [themeToRemove, setThemeToRemove] = useState<ChatTheme | null>(null)
  const [preview, setPreview] = useState<ChatTheme | null>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const shown = preview === undefined ? active : preview
  const pending = shown?.id !== active?.id

  async function pickTheme(file: File) {
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      const { importChatTheme } = await import('../../storage/chatThemeImport').catch(() => {
        throw new Error('主题导入组件加载失败，请重新打开 Nimbus 后再试。')
      })
      setPreview(await importChatTheme(file))
    } catch (error) {
      setFailed(true)
      setMessage(error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
        ? error.message
        : '无法解压主题文件，请重新下载主题包后再试。')
    } finally {
      setBusy(false)
    }
  }

  async function applyTheme() {
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      await setChatTheme(userId, shown)
      setPreview(undefined)
      setMessage(shown ? '已应用到聊天页' : '已恢复 Nimbus 默认主题')
    } catch {
      setFailed(true)
      setMessage('保存失败，请检查设备剩余空间后重试。')
    } finally {
      setBusy(false)
    }
  }

  async function deleteTheme(theme: ChatTheme) {
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      await removeChatTheme(userId, theme.id)
      setPreview((previous) => previous?.id === theme.id ? undefined : previous)
      setMessage(active?.id === theme.id ? '已删除主题，并恢复 Nimbus 默认样式' : '已删除主题')
    } catch {
      setFailed(true)
      setMessage('删除失败，请再试一次。')
    } finally {
      setThemeToRemove(null)
      setBusy(false)
    }
  }

  function selectTheme(theme: ChatTheme | null) {
    setPreview(theme)
    setFailed(false)
    setMessage('')
  }

  return (
    <section className="chat-theme-card" aria-labelledby="chat-theme-title">
      <div className="chat-theme-card__title">
        <span className="chat-theme-card__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.5 17.5H6l-3 2.2V7a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v2" />
            <path d="M11 12a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6l-2-1.5h-6a2 2 0 0 1-2-2zM7 8h8M7 11h1" />
          </svg>
        </span>
        <div>
          <h2 id="chat-theme-title">聊天主题</h2>
          <p>给你和小机的对话换个样子</p>
        </div>
      </div>

      <div className={`chat-theme-preview${shown ? ' chat-theme-surface' : ''}`} style={chatThemeStyle(shown)}>
        <div className="chat-theme-preview__caption"><span>预览</span><strong>{shown?.name ?? 'Nimbus 默认'}</strong></div>
        <div className="chat-theme-preview__messages">
          <div className="message out"><div className="bubble theme-message-bubble"><p>今天想换个新壁纸。</p></div></div>
          <div className="message in"><div className="bubble theme-message-bubble"><p>好啊，我陪你挑。</p></div></div>
        </div>
        <div className="chat-theme-preview__composer composer-line-row" aria-hidden="true">
          <span className="chat-theme-preview__placeholder">说点什么…</span>
          <span className="composer-send-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5m-5 5 5-5 5 5" />
            </svg>
          </span>
        </div>
      </div>

      {themes.length > 0 && (
        <details className="chat-theme-card__library">
          <summary>已保存的主题 <span>{themes.length}</span></summary>
          <div className="chat-theme-card__themes">
            {[null, ...themes].map((theme) => (
              <div className="chat-theme-card__theme-row" key={theme?.id ?? 'default'}>
                <button className="chat-theme-card__theme-select" type="button" disabled={busy} aria-pressed={theme?.id === shown?.id}
                  onClick={() => selectTheme(theme)}>
                  <span>{theme?.name ?? 'Nimbus 默认'}</span>
                  {theme?.id === active?.id && <small>使用中</small>}
                </button>
                {theme && <button className="chat-theme-card__theme-remove" type="button" disabled={busy}
                  aria-label={`删除主题 ${theme.name}`} onClick={() => setThemeToRemove(theme)}>删除</button>}
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Android file pickers can hide .ktheme files when their MIME type is unknown. */}
      <input ref={fileInput} type="file" hidden aria-label="选择 KakaoTalk 主题文件"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void pickTheme(file)
        }} />
      <div className="chat-theme-card__actions">
        <button type="button" className={pending ? 'ghost' : ''} disabled={!ready || busy || error}
          onClick={() => fileInput.current?.click()}>
          {busy && !pending ? '正在读取…' : pending ? '换一个文件' : '导入主题'}
        </button>
        {pending && (
          <button type="button" disabled={busy} onClick={() => void applyTheme()}>
            {busy ? '处理中…' : shown ? '应用主题' : '恢复默认'}
          </button>
        )}
        {pending && <button type="button" className="ghost" disabled={busy} onClick={() => selectTheme(active)}>取消预览</button>}
      </div>
      {error ? <p className="chat-theme-card__status is-error" role="alert">当前设备无法读取主题存储。</p>
        : message ? <p className={`chat-theme-card__status${failed ? ' is-error' : ''}`} role={failed ? 'alert' : 'status'}>{message}</p>
        : <p className="chat-theme-card__hint">支持 .ktheme 或 .zip 主题包 · 仅保存到这台设备</p>}
      <ConfirmDialog
        open={Boolean(themeToRemove)}
        title="删除聊天主题？"
        description={themeToRemove?.id === active?.id
          ? '删除后，聊天页会恢复 Nimbus 默认样式。'
          : '这个主题会从本机保存的主题列表移除。'}
        confirmLabel="删除主题"
        confirmDisabled={busy}
        cancelDisabled={busy}
        onCancel={() => setThemeToRemove(null)}
        onConfirm={() => { if (themeToRemove) void deleteTheme(themeToRemove) }}
      />
    </section>
  )
}
