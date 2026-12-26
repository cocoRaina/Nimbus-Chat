import { useCallback, useState } from 'react'
import { saveToAlbum } from '../../storage/album'
import { saveToy } from '../../storage/toybox'
import type { ChatPageProps } from '../ChatPage'

export function useSavedItems({ user }: Pick<ChatPageProps, 'user'>) {
  // 🖼 手动收藏进相册（可靠路径，不经过会编瞎话的模型）：长按带图消息 →
  // 弹输入理由 → 直接写库。
  const [albumSave, setAlbumSave] = useState<{ url: string } | null>(null)
  const [albumNote, setAlbumNote] = useState('')
  const [albumSaveStatus, setAlbumSaveStatus] = useState<string | null>(null)
  // 🧸 收藏小玩具：长按带 artifact 的消息 → 起个名字 → 存进 toy_box
  // （直接存代码本体，聊天记录以后被压缩/清理也不影响玩）。
  const [toySave, setToySave] = useState<{ code: string } | null>(null)
  const [toyTitle, setToyTitle] = useState('')
  const [toySaveStatus, setToySaveStatus] = useState<string | null>(null)
  const handleSaveToy = useCallback(async () => {
    const target = toySave
    setToySave(null)
    if (!target || !user) return
    try {
      const res = await saveToy(user.id, toyTitle, target.code, null)
      setToySaveStatus(
        'already_saved' in res
          ? `这个玩具已经在玩具库里啦（${res.already_saved.title}）`
          : '已收进玩具库 ✓ 可以从 Life 打开'
      )
    } catch (e) {
      setToySaveStatus(`收藏失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }, [toySave, toyTitle, user])
  const handleSaveToAlbum = useCallback(async () => {
    const target = albumSave
    setAlbumSave(null)
    if (!target || !user) return
    try {
      const res = await saveToAlbum(user.id, target.url, albumNote.trim() || null, [])
      setAlbumSaveStatus(
        'updated' in res ? '已更新备注 ✓' : 'already_saved' in res ? '这张已经在相册里了' : '已收藏进相册 ✓'
      )
    } catch (e) {
      setAlbumSaveStatus(`收藏失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }, [albumSave, albumNote, user])

  return {
    albumSave,
    setAlbumSave,
    albumNote,
    setAlbumNote,
    albumSaveStatus,
    setAlbumSaveStatus,
    toySave,
    setToySave,
    toyTitle,
    setToyTitle,
    toySaveStatus,
    setToySaveStatus,
    handleSaveToy,
    handleSaveToAlbum,
  }
}
