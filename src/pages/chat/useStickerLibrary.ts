import { useEffect, useRef, useState } from 'react'
import { getActiveProvider } from '../../storage/apiProvider'
import {
  type Sticker,
  type RemoteStickerEntry,
  getStickers,
  deleteSticker,
  fileToStickerDataUrl,
} from '../../storage/stickers'
import {
  type PreparedSticker,
  prepareStickerFiles,
  dedupeStickerNames,
  sanitizeStickerName,
  uploadStickerPack,
  deleteRemoteSticker,
  dataUrlToBlob,
  captionStickerImage,
  backfillStickerDescriptions,
} from '../../storage/stickerImport'
import type { ChatPageProps } from '../ChatPage'

export function useStickerLibrary({
  onSendMessage,
  remoteStickerPacks,
  onRefreshStickers,
  user,
  draft,
  setDraft,
  selectedModel,
}: Pick<ChatPageProps, 'onSendMessage' | 'remoteStickerPacks' | 'onRefreshStickers' | 'user'> & {
  draft: string
  setDraft: React.Dispatch<React.SetStateAction<string>>
  selectedModel: string
}) {
  const [showStickerTray, setShowStickerTray] = useState(false)
  const [activeStickerPack, setActiveStickerPack] = useState<string>('我的')
  const [stickers, setStickers] = useState<Sticker[]>(() => getStickers())
  const [stickerImport, setStickerImport] = useState<{ dataUrl: string; base: string } | null>(null)
  const [stickerNameDraft, setStickerNameDraft] = useState('')
  // 批量导入（登录后走云端）：review = 列表里手动起名/改包名；uploading =
  // 逐张上传中。notice 汇报跳过的坏图。
  const [stickerBatch, setStickerBatch] = useState<{
    items: PreparedSticker[]
    pack: string
    phase: 'review' | 'uploading'
    progress: { done: number; total: number } | null
    notice: string | null
  } | null>(null)
  // 贴纸导入/删除的失败原因——以前静默吞掉（localStorage 满、HEIC 解不了都
  // 毫无提示，"传不上去了"就是这么来的），现在一律弹出来。
  const [stickerError, setStickerError] = useState<string | null>(null)
  // 小机看图自动命名/补描述的进度（导入弹窗按钮 + 旧表情一键补描述共用样式）
  const [stickerCaptioning, setStickerCaptioning] = useState<{ done: number; total: number } | null>(null)
  const [backfillDesc, setBackfillDesc] = useState<{ done: number; total: number } | null>(null)
  const stickerInputRef = useRef<HTMLInputElement | null>(null)
  // 输入框为空 → 点贴纸直接发（保留一键快发）；输入框有内容 → 把
  // [sticker:名字] 标记追加进草稿，跟文字一起随发送键发出（混合发送）。
  // 渲染端 splitStickerSegments 本来就支持文字+贴纸混排，标记随文字
  // 落进同一条消息即可。托盘保持打开，方便连选多个贴纸。
  const handleSendSticker = (name: string) => {
    const marker = `[sticker:${name}]`
    if (draft.trim()) {
      setDraft((prev) => `${prev.endsWith(' ') || prev.endsWith('\n') || !prev ? prev : `${prev} `}${marker}`)
      return
    }
    setShowStickerTray(false)
    void onSendMessage(marker)
  }

  // 「我的」(本地 localStorage) 页签只在还有存货、或者一个云端包都没有时
  // 显示——批量导入上云后,空的本地页签和云端包并排像是两个重复的"我的"。
  const showLocalStickerTab = stickers.length > 0 || !remoteStickerPacks || remoteStickerPacks.size === 0
  useEffect(() => {
    if (!showStickerTray) return
    const available = [
      ...(showLocalStickerTab ? ['我的'] : []),
      ...Array.from(remoteStickerPacks?.keys() ?? []),
    ]
    if (available.length > 0 && !available.includes(activeStickerPack)) {
      setActiveStickerPack(available[0])
    }
  }, [showStickerTray, showLocalStickerTab, remoteStickerPacks, activeStickerPack])

  // All sticker names already in use — remote packs + local — so batch
  // imports never collide with UNIQUE(user_id, name) or shadow a local one.
  const takenStickerNames = () => {
    const taken = new Set<string>(getStickers().map((s) => s.name))
    for (const entries of remoteStickerPacks?.values() ?? []) {
      for (const e of entries) taken.add(e.name)
    }
    return taken
  }

  const handleImportSticker = async (files: FileList | null) => {
    const list = files ? Array.from(files) : []
    if (list.length === 0) return
    // 未登录/无 Supabase：退回单张本地导入（localStorage），但失败要说话。
    if (!user) {
      try {
        const dataUrl = await fileToStickerDataUrl(list[0])
        const base = sanitizeStickerName(list[0].name.replace(/\.[^.]+$/, '')) || '贴纸'
        setStickerNameDraft(base)
        setStickerImport({ dataUrl, base })
      } catch {
        setStickerError('无法读取这张图片（可能是 HEIC 等 WebView 不支持的格式），换成 PNG/JPG/WebP 再试试')
      }
      return
    }
    // 登录后：批量导入到自己的 Supabase（贴纸桶 + stickers 表），跨设备同步，
    // AI 的 search_stickers 也搜得到，还不占 localStorage 配额。名字默认取文件名，
    // 弹窗里可点「🪄 小机自动命名」逐张看图起名+写视觉描述（早年嫌它要走国外渠道贵，
    // 现在聊天走中转便宜、且中转支持视觉，就把这条重新接上，见 handleAutoNameStickerBatch）。
    const { items, failures } = await prepareStickerFiles(list)
    if (items.length === 0) {
      setStickerError('一张都没读出来——可能全是 HEIC 等不支持的格式，换成 PNG/JPG/WebP 再试试')
      return
    }
    const notice = failures.length > 0 ? `${failures.length} 张读取失败已跳过。` : ''
    const deduped = dedupeStickerNames(
      items.map((it) => it.name),
      takenStickerNames()
    )
    items.forEach((it, i) => {
      it.name = deduped[i]
    })
    setStickerBatch({ items, pack: '我的表情', phase: 'review', progress: null, notice: notice || null })
  }

  const handleConfirmStickerBatch = async () => {
    if (!stickerBatch || stickerBatch.phase !== 'review') return
    const pack = sanitizeStickerName(stickerBatch.pack) || '我的表情'
    // 手动改名后再去一次重：改成已存在的名字会撞 UNIQUE 约束整行失败。
    const names = dedupeStickerNames(
      stickerBatch.items.map((it) => it.name),
      takenStickerNames()
    )
    const items = stickerBatch.items.map((it, i) => ({ ...it, name: names[i] }))
    setStickerBatch((prev) =>
      prev ? { ...prev, items, pack, phase: 'uploading', progress: { done: 0, total: items.length } } : null
    )
    try {
      const outcome = await uploadStickerPack(items, pack, (done, total) =>
        setStickerBatch((prev) => (prev ? { ...prev, progress: { done, total } } : null))
      )
      await onRefreshStickers?.()
      setStickerBatch(null)
      setActiveStickerPack(pack)
      if (outcome.failures.length > 0) {
        setStickerError(
          `导入完成：成功 ${outcome.uploaded} 张，失败 ${outcome.failures.length} 张（${outcome.failures[0].reason}）`
        )
      }
    } catch (error) {
      setStickerBatch((prev) => (prev ? { ...prev, phase: 'review', progress: null } : null))
      setStickerError(`上传失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 「🪄 小机自动命名」：逐张让小机看图，填上它起的名字 + 视觉描述。走当前渠道
  // （现在是中转，便宜且支持视觉）。生成后用户还能手改；某张失败就保留原名。
  const handleAutoNameStickerBatch = async () => {
    if (!stickerBatch || stickerBatch.phase !== 'review' || stickerCaptioning) return
    const model = selectedModel
    const provider = getActiveProvider()
    const total = stickerBatch.items.length
    setStickerCaptioning({ done: 0, total })
    for (let i = 0; i < total; i++) {
      const dataUrl = stickerBatch.items[i]?.dataUrl
      if (dataUrl) {
        const cap = await captionStickerImage(dataUrl, model, provider)
        if (cap) {
          setStickerBatch((prev) => {
            if (!prev) return null
            const items = [...prev.items]
            if (items[i]) {
              items[i] = {
                ...items[i],
                name: cap.name || items[i].name,
                description: cap.description || items[i].description,
              }
            }
            return { ...prev, items }
          })
        }
      }
      setStickerCaptioning({ done: i + 1, total })
    }
    setStickerCaptioning(null)
  }

  // 「给旧表情补视觉描述」：扫 description 为空的旧表情，逐张看图补描述（名字不动）。
  const handleBackfillDescriptions = async () => {
    if (backfillDesc) return
    setBackfillDesc({ done: 0, total: 0 })
    try {
      const outcome = await backfillStickerDescriptions(selectedModel, getActiveProvider(), (done, total) =>
        setBackfillDesc({ done, total })
      )
      await onRefreshStickers?.()
      setStickerError(
        outcome.total === 0
          ? '所有表情都已经有描述了，无需补。'
          : `补描述完成：${outcome.filled} 张成功${
              outcome.failed > 0 ? `，${outcome.failed} 张失败（可再点一次重试）` : ''
            }。`
      )
    } catch (error) {
      setStickerError(`补描述失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBackfillDesc(null)
    }
  }

  const handleDeleteSticker = (name: string) => {
    deleteSticker(name)
    setStickers(getStickers())
  }

  // 一键把本地(localStorage)贴纸搬进云端包:名字原样保留(和云端撞名才
  // 加后缀),上传成功的才从本地删,失败的留在原地下次再搬——绝不丢图。
  const [migratingLocal, setMigratingLocal] = useState(false)
  const handleMigrateLocalStickers = async () => {
    const localStickers = getStickers()
    if (!user || localStickers.length === 0 || migratingLocal) return
    setMigratingLocal(true)
    try {
      const remoteTaken = new Set<string>()
      for (const entries of remoteStickerPacks?.values() ?? []) {
        for (const e of entries) remoteTaken.add(e.name)
      }
      const items = await Promise.all(
        localStickers.map(async (s) => ({
          blob: await dataUrlToBlob(s.dataUrl),
          dataUrl: s.dataUrl,
          name: s.name,
        }))
      )
      const names = dedupeStickerNames(
        items.map((it) => it.name),
        remoteTaken
      )
      items.forEach((it, i) => {
        it.name = names[i]
      })
      const outcome = await uploadStickerPack(items, '我的表情')
      const failedNames = new Set(outcome.failures.map((f) => f.name))
      items.forEach((it, i) => {
        if (!failedNames.has(it.name)) deleteSticker(localStickers[i].name)
      })
      setStickers(getStickers())
      await onRefreshStickers?.()
      if (outcome.failures.length > 0) {
        setStickerError(
          `搬了 ${outcome.uploaded} 张到云端,${outcome.failures.length} 张失败(${outcome.failures[0].reason})——失败的还留在本地,稍后可以再试`
        )
      } else {
        setActiveStickerPack('我的表情')
      }
    } catch (error) {
      setStickerError(`搬运失败:${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setMigratingLocal(false)
    }
  }

  const handleDeleteRemoteSticker = async (entry: RemoteStickerEntry) => {
    try {
      await deleteRemoteSticker(entry.name, entry.url)
      await onRefreshStickers?.()
    } catch (error) {
      setStickerError(`删除失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    showStickerTray,
    setShowStickerTray,
    activeStickerPack,
    setActiveStickerPack,
    stickers,
    setStickers,
    stickerImport,
    setStickerImport,
    stickerNameDraft,
    setStickerNameDraft,
    stickerBatch,
    setStickerBatch,
    stickerError,
    setStickerError,
    stickerCaptioning,
    backfillDesc,
    stickerInputRef,
    handleSendSticker,
    showLocalStickerTab,
    handleImportSticker,
    handleConfirmStickerBatch,
    handleAutoNameStickerBatch,
    handleBackfillDescriptions,
    handleDeleteSticker,
    migratingLocal,
    handleMigrateLocalStickers,
    handleDeleteRemoteSticker,
  }
}
