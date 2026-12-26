import type { useStickerLibrary } from './useStickerLibrary'
import { type RemoteStickerEntry, proxyStorageUrl } from '../../storage/stickers'
import type { ChatPageProps } from '../ChatPage'

export function StickerPanel({
  showStickerTray,
  showLocalStickerTab,
  activeStickerPack,
  setActiveStickerPack,
  remoteStickerPacks,
  user,
  stickers,
  migratingLocal,
  handleMigrateLocalStickers,
  backfillDesc,
  handleBackfillDescriptions,
  handleSendSticker,
  handleDeleteSticker,
  stickerInputRef,
  handleDeleteRemoteSticker,
}: ReturnType<typeof useStickerLibrary> & Pick<ChatPageProps, 'user' | 'remoteStickerPacks'>) {
  return (
    <>
      {showStickerTray ? (
        <div className="sticker-panel">
          <div className="sticker-panel__tabs">
            {showLocalStickerTab ? (
              <button
                type="button"
                className={`sticker-panel__tab${
                  activeStickerPack === '我的' ? ' sticker-panel__tab--active' : ''
                }`}
                onClick={() => setActiveStickerPack('我的')}
              >
                本地
              </button>
            ) : null}
            {remoteStickerPacks &&
              Array.from(remoteStickerPacks.keys()).map((pack) => (
                <button
                  key={pack}
                  type="button"
                  className={`sticker-panel__tab${
                    activeStickerPack === pack ? ' sticker-panel__tab--active' : ''
                  }`}
                  onClick={() => setActiveStickerPack(pack)}
                >
                  {pack}
                </button>
              ))}
          </div>
          {activeStickerPack === '我的' && user && stickers.length > 0 ? (
            <button
              type="button"
              className="sticker-panel__migrate"
              disabled={migratingLocal}
              onClick={() => void handleMigrateLocalStickers()}
            >
              {migratingLocal ? '搬运中…' : `⬆ 把这 ${stickers.length} 张全部搬到云端(合并进"我的表情")`}
            </button>
          ) : null}
          {activeStickerPack !== '我的' && user ? (
            <button
              type="button"
              className="sticker-panel__migrate"
              disabled={backfillDesc !== null}
              onClick={() => void handleBackfillDescriptions()}
            >
              {backfillDesc
                ? `🪄 补描述中 ${backfillDesc.done}/${backfillDesc.total || '…'}`
                : '🪄 给旧表情补视觉描述（让小机搜得更准）'}
            </button>
          ) : null}
          <div className="sticker-panel__grid">
            {activeStickerPack === '我的' ? (
              <>
                {stickers.map((s) => (
                  <div key={s.name} className="sticker-panel__item">
                    <button
                      type="button"
                      className="sticker-panel__send"
                      onClick={() => handleSendSticker(s.name)}
                      title={s.name}
                    >
                      <img src={s.dataUrl} alt={s.name} loading="lazy" />
                    </button>
                    <button
                      type="button"
                      className="sticker-panel__del"
                      aria-label="删除"
                      onClick={() => handleDeleteSticker(s.name)}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="sticker-panel__add"
                  onClick={() => stickerInputRef.current?.click()}
                >
                  <span className="sticker-panel__add-icon">＋</span>
                  <span className="sticker-panel__add-label">导入</span>
                </button>
              </>
            ) : (
              <>
                {(remoteStickerPacks?.get(activeStickerPack) ?? []).map((s: RemoteStickerEntry) => (
                  <div key={s.name} className="sticker-panel__item">
                    <button
                      type="button"
                      className="sticker-panel__send"
                      onClick={() => handleSendSticker(s.name)}
                      title={s.name}
                    >
                      <img src={proxyStorageUrl(s.url)} alt={s.name} loading="lazy" />
                    </button>
                    <button
                      type="button"
                      className="sticker-panel__del"
                      aria-label="删除"
                      onClick={() => void handleDeleteRemoteSticker(s)}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="sticker-panel__add"
                  onClick={() => stickerInputRef.current?.click()}
                >
                  <span className="sticker-panel__add-icon">＋</span>
                  <span className="sticker-panel__add-label">导入</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}
