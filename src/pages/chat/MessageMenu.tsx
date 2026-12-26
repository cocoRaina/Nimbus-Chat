import type { useSavedItems } from './useSavedItems'
import type { useMessageMenu } from './useMessageMenu'
import type { useChatAppearance } from './useChatAppearance'
import { saveMemoryBookmark } from '../../storage/memoryBookmarks'
import { createPortal } from 'react-dom'
import type { ChatMessage } from '../../types'
import { extractArtifactCode } from '../../utils/artifact'
import { buzz } from './buzz'
import type { ChatPageProps } from '../ChatPage'

// 长按 AI 消息时的快捷表情回应（Telegram 风格一排）。再点同一个 = 撤销。
const QUICK_REACTIONS = ['❤️', '🥺', '😂', '😮', '😢', '👍']

export function MessageMenu({
  openActionsId,
  actionsMenuPosition,
  setOpenActionsId,
  liftedBubbleRef,
  chatTheme,
  actionsMenuRef,
  messages,
  reactionByMessageId,
  onReactToMessage,
  handleCopy,
  setBookmarkNotice,
  setRecallText,
  handleQuote,
  handleShareMessage,
  handleRegenerate,
  handleEdit,
  handleDelete,
  savedItems,
}: ReturnType<typeof useMessageMenu> &
  Pick<ChatPageProps, 'messages' | 'onReactToMessage'> & {
    chatTheme: ReturnType<typeof useChatAppearance>['chatTheme']
    reactionByMessageId: Map<string, string>
    setBookmarkNotice: (value: string) => void
    setRecallText: (value: string) => void
    savedItems: ReturnType<typeof useSavedItems>
    handleCopy: (message: ChatMessage) => Promise<void>
    handleQuote: (message: ChatMessage) => void
    handleShareMessage: (message: ChatMessage) => Promise<void>
    handleRegenerate: (message: ChatMessage) => void
    handleEdit: (message: ChatMessage) => void
    handleDelete: (message: ChatMessage) => void
  }) {
  const { setAlbumSave, setAlbumNote, setToySave, setToyTitle } = savedItems
  return (
    <>
      {openActionsId && actionsMenuPosition
        ? createPortal(
            <div className="msg-menu">
              <div className="msg-menu-scrim" onClick={() => setOpenActionsId(null)} />
              {liftedBubbleRef.current ? (
                <div
                  className={`msg-menu-clone${chatTheme ? ' chat-theme-surface' : ''}`}
                  aria-hidden="true"
                  style={{
                    top: liftedBubbleRef.current.rect.top,
                    left: liftedBubbleRef.current.rect.left,
                    width: liftedBubbleRef.current.rect.width,
                    height: liftedBubbleRef.current.rect.height,
                  }}
                  ref={(node) => {
                    // 命令式克隆被按的气泡 DOM——它带着全局 .bubble 样式，
                    // 浮在遮罩上就是「抬起」效果。portal 关闭即整体卸载。
                    const src = liftedBubbleRef.current?.element
                    if (node && src && node.childElementCount === 0) {
                      const clone = src.cloneNode(true) as HTMLElement
                      // The portal lifts the bubble only. Avatars use row-scoped sizing.
                      clone.querySelector('.message-avatar')?.remove()
                      clone.style.margin = '0'
                      clone.style.width = '100%'
                      clone.style.maxWidth = 'none'
                      if (chatTheme && src.classList.contains('theme-message-bubble')) {
                        const appearance = getComputedStyle(src)
                        clone.style.borderImage = appearance.borderImage
                        clone.style.background = appearance.background
                        clone.style.color = appearance.color
                        clone.style.padding = appearance.padding
                      }
                      node.appendChild(clone)
                    }
                  }}
                />
              ) : null}
              <div
                className="actions-menu actions-menu-portal"
                role="menu"
                style={{ top: actionsMenuPosition.top, left: actionsMenuPosition.left }}
                ref={actionsMenuRef}
              >
                {(() => {
                  const message = messages.find((item) => item.id === openActionsId)
                  if (!message) {
                    return null
                  }
                  return (
                    <>
                      {message.role === 'assistant' ? (
                        <div className="reaction-picker" role="group" aria-label="表情回应">
                          {QUICK_REACTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              className={`reaction-picker-btn${
                                reactionByMessageId.get(message.id) === emoji ? ' active' : ''
                              }`}
                              aria-label={`回应 ${emoji}`}
                              onClick={() => {
                                buzz()
                                setOpenActionsId(null)
                                void onReactToMessage(message.id, emoji)
                              }}
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <button type="button" role="menuitem" onClick={() => handleCopy(message)}>
                        复制
                      </button>
                      {!!message.content.trim() && !message.pending && !message.meta?.streaming && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenActionsId(null)
                            void saveMemoryBookmark(message)
                              .then(() => setBookmarkNotice('已保存到记忆书签'))
                              .catch(() => setBookmarkNotice('书签保存失败，请稍后重试'))
                          }}
                        >
                          留个记忆书签
                        </button>
                      )}
                      {message.meta?.memoryRecall && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenActionsId(null)
                            setBookmarkNotice('')
                            setRecallText(message.meta?.memoryRecall ?? '')
                          }}
                        >
                          查看这轮召回
                        </button>
                      )}
                      <button type="button" role="menuitem" onClick={() => handleQuote(message)}>
                        引用
                      </button>
                      <button type="button" role="menuitem" onClick={() => void handleShareMessage(message)}>
                        分享
                      </button>
                      {message.meta?.attachments?.some((a) => a.type === 'image') ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const img = message.meta?.attachments?.find((a) => a.type === 'image')
                            if (img && 'url' in img && img.url) {
                              setAlbumSave({ url: img.url })
                              setAlbumNote('')
                              setOpenActionsId(null)
                            }
                          }}
                        >
                          🖼 收藏进相册
                        </button>
                      ) : null}
                      {message.role === 'assistant' &&
                      message.meta?.streaming !== true &&
                      extractArtifactCode(message.content) ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const code = extractArtifactCode(message.content)
                            if (code) {
                              setToySave({ code })
                              setToyTitle('')
                              setOpenActionsId(null)
                            }
                          }}
                        >
                          🧸 收进玩具库
                        </button>
                      ) : null}
                      {message.role === 'assistant' ? (
                        <button type="button" role="menuitem" onClick={() => handleRegenerate(message)}>
                          重新生成
                        </button>
                      ) : null}
                      {message.role === 'user' ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenActionsId(null)
                            handleEdit(message)
                          }}
                        >
                          编辑
                        </button>
                      ) : null}
                      <button
                        type="button"
                        role="menuitem"
                        className="danger"
                        onClick={() => handleDelete(message)}
                      >
                        删除
                      </button>
                    </>
                  )
                })()}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
