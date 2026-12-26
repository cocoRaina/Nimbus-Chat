import type { useStickerLibrary } from './useStickerLibrary'
import ConfirmDialog from '../../components/ConfirmDialog'
import { getStickers, upsertSticker } from '../../storage/stickers'
import { sanitizeStickerName } from '../../storage/stickerImport'

export function StickerDialogs({
  stickerImport,
  stickerNameDraft,
  setStickers,
  setStickerError,
  setStickerImport,
  setStickerNameDraft,
  stickerBatch,
  stickerCaptioning,
  handleConfirmStickerBatch,
  setStickerBatch,
  handleAutoNameStickerBatch,
  stickerError,
}: ReturnType<typeof useStickerLibrary>) {
  return (
    <>
      <ConfirmDialog
        open={stickerImport !== null}
        title="导入表情"
        description="AI 也会按这个名字发送"
        confirmLabel="确认"
        onConfirm={() => {
          if (!stickerImport) return
          const t = stickerNameDraft.trim() || stickerImport.base
          const name = sanitizeStickerName(t)
          if (name) {
            upsertSticker({ name, desc: '', dataUrl: stickerImport.dataUrl })
            const saved = getStickers()
            setStickers(saved)
            // localStorage 写入在配额满时静默失败（write() 吞掉异常）——
            // 写完读回来核对，丢了就明说，别再让"传不上去"毫无声息。
            if (!saved.some((s) => s.name === name)) {
              setStickerError('本地存储空间满了，这张没存进去。登录后导入会存到云端，不受此限制。')
            }
          }
          setStickerImport(null)
        }}
        onCancel={() => setStickerImport(null)}
      >
        <input
          type="text"
          className="rename-input"
          value={stickerNameDraft}
          onChange={(e) => setStickerNameDraft((e.target as HTMLInputElement).value)}
          autoFocus
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={stickerBatch !== null}
        title={
          stickerBatch?.phase === 'uploading' ? '正在上传…' : `导入 ${stickerBatch?.items.length ?? 0} 张表情`
        }
        description={'给每张起个名字。AI 按名字搜索和发送，"想你了/无语"这类情绪短语最好用'}
        confirmLabel={
          stickerBatch?.phase === 'uploading'
            ? `上传中 ${stickerBatch.progress?.done ?? 0}/${stickerBatch.progress?.total ?? 0}`
            : '导入'
        }
        confirmDisabled={stickerBatch?.phase !== 'review' || stickerCaptioning !== null}
        cancelDisabled={stickerBatch?.phase === 'uploading' || stickerCaptioning !== null}
        onConfirm={() => void handleConfirmStickerBatch()}
        onCancel={() => {
          if (stickerBatch?.phase !== 'uploading' && !stickerCaptioning) setStickerBatch(null)
        }}
      >
        {stickerBatch ? (
          <div className="sticker-batch">
            {stickerBatch.notice ? <p className="sticker-batch__notice">{stickerBatch.notice}</p> : null}
            <label className="sticker-batch__pack">
              <span>表情包名</span>
              <input
                type="text"
                value={stickerBatch.pack}
                disabled={stickerBatch.phase === 'uploading'}
                onChange={(e) => {
                  const pack = (e.target as HTMLInputElement).value
                  setStickerBatch((prev) => (prev ? { ...prev, pack } : null))
                }}
              />
            </label>
            <div className="sticker-batch__ai">
              <button
                type="button"
                className="ghost small"
                disabled={stickerBatch.phase !== 'review' || stickerCaptioning !== null}
                onClick={() => void handleAutoNameStickerBatch()}
              >
                {stickerCaptioning
                  ? `🪄 小机看图中 ${stickerCaptioning.done}/${stickerCaptioning.total}…`
                  : '🪄 小机自动命名'}
              </button>
              <span className="sticker-batch__hint">
                让小机逐张看图起名 + 写视觉描述（走当前渠道，可先点这个再手动微调）
              </span>
            </div>
            <div className="sticker-batch__list">
              {stickerBatch.items.map((item, idx) => (
                <div key={idx} className="sticker-batch__row">
                  <img src={item.dataUrl} alt="" />
                  <div className="sticker-batch__fields">
                    <input
                      type="text"
                      value={item.name}
                      placeholder="名字"
                      disabled={stickerBatch.phase !== 'review' || stickerCaptioning !== null}
                      onChange={(e) => {
                        const name = (e.target as HTMLInputElement).value
                        setStickerBatch((prev) => {
                          if (!prev) return null
                          const items = [...prev.items]
                          items[idx] = { ...items[idx], name }
                          return { ...prev, items }
                        })
                      }}
                    />
                    <input
                      type="text"
                      value={item.description ?? ''}
                      placeholder="视觉描述（小机看图写，可留空）"
                      disabled={stickerBatch.phase !== 'review' || stickerCaptioning !== null}
                      onChange={(e) => {
                        const description = (e.target as HTMLInputElement).value
                        setStickerBatch((prev) => {
                          if (!prev) return null
                          const items = [...prev.items]
                          items[idx] = { ...items[idx], description }
                          return { ...prev, items }
                        })
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={stickerError !== null}
        title="表情包"
        description={stickerError ?? ''}
        confirmLabel="确定"
        cancelLabel=""
        onConfirm={() => setStickerError(null)}
        onCancel={() => setStickerError(null)}
      />
    </>
  )
}
