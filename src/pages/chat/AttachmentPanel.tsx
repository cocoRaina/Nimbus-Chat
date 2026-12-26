import type { useAttachments } from './useAttachments'
import { chatFileMaxKb } from '../../chat/chatFiles'
import { AttachmentGlyph } from '../ChatMessageRow'

export function AttachmentPanel({
  openAttachMenu,
  openNativeCamera,
  openNativeGallery,
  setOpenAttachMenu,
  documentInputRef,
}: ReturnType<typeof useAttachments> & {
  openAttachMenu: boolean
  setOpenAttachMenu: (open: boolean) => void
}) {
  return (
    <>
      {openAttachMenu ? (
        <div className="attach-panel">
          <div className="attach-panel__grid">
            <button type="button" className="attach-panel__tile" onClick={() => void openNativeCamera()}>
              <span className="attach-panel__tile-icon">
                <AttachmentGlyph name="camera" />
              </span>
              <span className="attach-panel__tile-label">拍照</span>
            </button>
            <button type="button" className="attach-panel__tile" onClick={() => void openNativeGallery()}>
              <span className="attach-panel__tile-icon">
                <AttachmentGlyph name="gallery" />
              </span>
              <span className="attach-panel__tile-label">从相册</span>
            </button>
            <button
              type="button"
              className="attach-panel__tile"
              title={`文本文件，每个最多 ${chatFileMaxKb} KB`}
              onClick={() => {
                setOpenAttachMenu(false)
                documentInputRef.current?.click()
              }}
            >
              <span className="attach-panel__tile-icon">
                <AttachmentGlyph name="file" />
              </span>
              <span className="attach-panel__tile-label">文件</span>
            </button>
          </div>
        </div>
      ) : null}
    </>
  )
}
