import type { useSavedItems } from './useSavedItems'
import ConfirmDialog from '../../components/ConfirmDialog'

export function SavedItemDialogs({
  albumSave,
  handleSaveToAlbum,
  setAlbumSave,
  albumNote,
  setAlbumNote,
  albumSaveStatus,
  setAlbumSaveStatus,
  toySave,
  handleSaveToy,
  setToySave,
  toyTitle,
  setToyTitle,
  toySaveStatus,
  setToySaveStatus,
}: ReturnType<typeof useSavedItems>) {
  return (
    <>
      <ConfirmDialog
        open={albumSave !== null}
        title="🖼 收藏进相册"
        description="给这张图写点想留住它的理由（可留空）。"
        confirmLabel="收藏"
        onConfirm={() => void handleSaveToAlbum()}
        onCancel={() => setAlbumSave(null)}
      >
        <textarea
          className="rename-input"
          rows={3}
          value={albumNote}
          onChange={(e) => setAlbumNote((e.target as HTMLTextAreaElement).value)}
          placeholder="比如：你那天笑得眼睛都弯了，想留住"
          autoFocus
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={albumSaveStatus !== null}
        title="相册"
        description={albumSaveStatus ?? ''}
        confirmLabel="好"
        cancelLabel=""
        onConfirm={() => setAlbumSaveStatus(null)}
        onCancel={() => setAlbumSaveStatus(null)}
      />
      <ConfirmDialog
        open={toySave !== null}
        title="🧸 收进玩具库"
        description="给这个小玩具起个名字，存进玩具库以后随时能玩。"
        confirmLabel="收藏"
        onConfirm={() => void handleSaveToy()}
        onCancel={() => setToySave(null)}
      >
        <input
          className="rename-input"
          type="text"
          value={toyTitle}
          onChange={(e) => setToyTitle((e.target as HTMLInputElement).value)}
          placeholder="比如：戳猫猫、生日贺卡、抽签转盘"
          autoFocus
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={toySaveStatus !== null}
        title="玩具库"
        description={toySaveStatus ?? ''}
        confirmLabel="好"
        cancelLabel=""
        onConfirm={() => setToySaveStatus(null)}
        onCancel={() => setToySaveStatus(null)}
      />
    </>
  )
}
