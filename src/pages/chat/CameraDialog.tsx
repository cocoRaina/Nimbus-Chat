import type { useAttachments } from './useAttachments'
import { createPortal } from 'react-dom'

export function CameraDialog({
  showCameraModal,
  closeCameraModal,
  videoRef,
  capturePhoto,
}: ReturnType<typeof useAttachments>) {
  return (
    <>
      {showCameraModal &&
        createPortal(
          <div className="camera-modal" onClick={closeCameraModal}>
            <video
              ref={videoRef}
              className="camera-preview"
              autoPlay
              playsInline
              muted
              onClick={(e) => e.stopPropagation()}
            />
            <div className="camera-controls" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="camera-close" aria-label="关闭" onClick={closeCameraModal}>
                ✕
              </button>
              <button type="button" className="camera-shutter" aria-label="拍照" onClick={capturePhoto} />
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
