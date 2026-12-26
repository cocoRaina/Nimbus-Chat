import { useModalBack } from '../../navigation/useModalBack'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { maxChatFiles, readChatFile } from '../../chat/chatFiles'
import type { ChatFile, MessageAttachment } from '../../types'

export function useAttachments({
  setOpenAttachMenu,
  setUploadErrorDialog,
}: {
  setOpenAttachMenu: (value: boolean) => void
  setUploadErrorDialog: (value: boolean) => void
}) {
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<ChatFile | Extract<MessageAttachment, { type: 'image' }>>
  >([])
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const documentInputRef = useRef<HTMLInputElement | null>(null)
  // Separate input with capture="environment" so tapping the 拍照 button
  // jumps straight into the camera on Android instead of routing through
  // the system chooser (which would let the user pick "Files" / "Photos"
  // and defeat the point of having a dedicated camera shortcut).
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const handleFilePick = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      const { uploadChatImage } = await import('../../storage/imageUpload')
      const uploads = await Promise.all(Array.from(files).map((file) => uploadChatImage(file)))
      setPendingAttachments((prev) => [
        ...prev,
        ...uploads.map((u) => ({
          type: 'image' as const,
          url: u.url,
          width: u.width,
          height: u.height,
        })),
      ])
    } catch (uploadError) {
      console.warn('图片上传失败', uploadError)
      setUploadErrorDialog(true)
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (cameraInputRef.current) cameraInputRef.current.value = ''
    }
  }

  const handleDocumentPick = async (files: File[]) => {
    if (!files.length) return
    const queued = pendingAttachments.filter((attachment) => attachment.type === 'file').length
    setFileError('')
    if (queued + files.length > maxChatFiles) {
      setFileError(`每条消息最多附 ${maxChatFiles} 个文件。`)
      return
    }

    setUploading(true)
    try {
      const documents = await Promise.all(files.map(readChatFile))
      setPendingAttachments((prev) => [...prev, ...documents])
    } catch (error) {
      setFileError(error instanceof Error ? error.message : '文件读取失败，请重试。')
    } finally {
      setUploading(false)
    }
  }

  // Use @capacitor/camera on native (opens the real camera app via Intent),
  // fall back to the hidden file input on web/PWA where the plugin is a no-op.
  const openNativeCamera = async () => {
    setOpenAttachMenu(false)
    if (Capacitor.getPlatform() === 'android') {
      try {
        const { Camera } = await import('@capacitor/camera')
        // takePhoto replaces the deprecated getPhoto in @capacitor/camera v8
        const media = await Camera.takePhoto({ quality: 90 })
        const src = media.webPath ?? media.uri
        if (!src) return
        const res = await fetch(src)
        const blob = await res.blob()
        const file = new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg' })
        const dt = new DataTransfer()
        dt.items.add(file)
        void handleFilePick(dt.files)
        return
      } catch {
        // user cancelled — do nothing
        return
      }
    }
    // Web fallback: in-app camera modal via getUserMedia
    const request = ++cameraRequestRef.current
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      })
      if (request !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
      cameraStreamRef.current = stream
      setShowCameraModal(true)
    } catch {
      if (request === cameraRequestRef.current) cameraInputRef.current?.click()
    }
  }

  // On Android, use Camera.chooseFromGallery() so the native multi-select
  // gallery intent fires. Triggering the HTML <input multiple> via .click()
  // goes through Android's file chooser but Capacitor doesn't forward the
  // multiple-file selection correctly — only one image comes back.
  const openNativeGallery = async () => {
    setOpenAttachMenu(false)
    if (Capacitor.getPlatform() === 'android') {
      try {
        const { Camera } = await import('@capacitor/camera')
        // chooseFromGallery replaces the deprecated pickImages in @capacitor/camera v8
        const result = await Camera.chooseFromGallery({ allowMultipleSelection: true, quality: 90 })
        if (!result.results.length) return
        const dt = new DataTransfer()
        for (let i = 0; i < result.results.length; i++) {
          const media = result.results[i]
          // webPath is served by Capacitor's local WebView handler
          // (capacitor://localhost/_capacitor_file_/...) — fetch works because
          // CapacitorHttp only patches http/https, not the capacitor:// scheme.
          const src = media.webPath ?? media.uri
          if (!src) continue
          const res = await fetch(src)
          const blob = await res.blob()
          dt.items.add(new File([blob], `pick_${Date.now()}_${i}.jpg`, { type: 'image/jpeg' }))
        }
        if (dt.files.length) void handleFilePick(dt.files)
      } catch {
        // User cancelled or fetch failed — fall back to HTML file input.
        fileInputRef.current?.click()
      }
      return
    }
    fileInputRef.current?.click()
  }

  // Web-only in-app camera (used as fallback when @capacitor/camera unavailable)
  const [showCameraModal, setShowCameraModal] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const cameraStreamRef = useRef<MediaStream | null>(null)
  const cameraRequestRef = useRef(0)
  const stopCamera = useCallback(() => {
    cameraRequestRef.current++
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
    cameraStreamRef.current = null
  }, [])
  useEffect(() => stopCamera, [stopCamera])

  useEffect(() => {
    if (showCameraModal && videoRef.current && cameraStreamRef.current) {
      videoRef.current.srcObject = cameraStreamRef.current
    }
  }, [showCameraModal])

  const closeCameraModal = () => {
    stopCamera()
    setShowCameraModal(false)
  }

  useModalBack(showCameraModal, closeCameraModal)

  const capturePhoto = () => {
    const video = videoRef.current
    if (!video) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 1280
    canvas.height = video.videoHeight || 720
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const file = new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg' })
        const dt = new DataTransfer()
        dt.items.add(file)
        void handleFilePick(dt.files)
        closeCameraModal()
      },
      'image/jpeg',
      0.92
    )
  }

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index))
  }

  return {
    pendingAttachments,
    setPendingAttachments,
    uploading,
    fileError,
    setFileError,
    fileInputRef,
    documentInputRef,
    cameraInputRef,
    handleFilePick,
    handleDocumentPick,
    openNativeCamera,
    openNativeGallery,
    showCameraModal,
    videoRef,
    closeCameraModal,
    capturePhoto,
    removePendingAttachment,
  }
}
