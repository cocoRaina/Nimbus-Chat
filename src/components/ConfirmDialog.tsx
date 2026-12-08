import { useEffect, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './ConfirmDialog.css'

export type ConfirmDialogProps = {
  open: boolean
  title: string
  description?: string
  className?: string
  children?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  neutralLabel?: string
  confirmDisabled?: boolean
  cancelDisabled?: boolean
  neutralDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
  onNeutral?: () => void
}

const ConfirmDialog = ({
  open,
  title,
  description,
  className,
  children,
  confirmLabel = '确认',
  cancelLabel = '取消',
  neutralLabel,
  confirmDisabled = false,
  cancelDisabled = false,
  neutralDisabled = false,
  onConfirm,
  onCancel,
  onNeutral,
}: ConfirmDialogProps) => {
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event.defaultPrevented) return
      event.preventDefault()
      if (!cancelDisabled) onCancel()
    }
    window.addEventListener('nimbus:modalback', close)
    return () => window.removeEventListener('nimbus:modalback', close)
  }, [open, cancelDisabled, onCancel])

  if (!open) {
    return null
  }

  const dialog = (
    <div className={className ? `confirm-backdrop ${className}` : "confirm-backdrop"}
      role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}>
      <div className="confirm-dialog">
        <h2 id={titleId}>{title}</h2>
        {description ? <p id={descriptionId}>{description}</p> : null}
        {children}
        <div className="confirm-actions">
          {cancelLabel ? (
            <button type="button" className="secondary" onClick={onCancel} disabled={cancelDisabled}>
              {cancelLabel}
            </button>
          ) : null}
          {neutralLabel && onNeutral ? (
            <button type="button" className="tertiary" onClick={onNeutral} disabled={neutralDisabled}>
              {neutralLabel}
            </button>
          ) : null}
          <button type="button" className="primary" onClick={onConfirm} disabled={confirmDisabled}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )

  if (typeof document === 'undefined') {
    return dialog
  }

  return createPortal(dialog, document.body)
}

export default ConfirmDialog
