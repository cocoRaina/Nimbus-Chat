import { useEffect, useRef, useState } from 'react'
import { usePageDraft } from '../../navigation/usePageDraft'
import { fileOnlyMessage } from '../../chat/chatFiles'
import type { ChatMessage } from '../../types'
import type { ChatPageProps } from '../ChatPage'
import type { useAttachments } from './useAttachments'

type ComposerProps = Pick<
  ChatPageProps,
  'user' | 'session' | 'shareDraft' | 'onConsumeShare' | 'onSendMessage' | 'onEditUserMessage'
>

export function useComposer(
  { user, session, shareDraft, onConsumeShare, onSendMessage, onEditUserMessage }: ComposerProps,
  { pendingAttachments, setPendingAttachments, uploading, setFileError }: ReturnType<typeof useAttachments>
) {
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [composerDraft, setComposerDraft] = usePageDraft(`chat.${user?.id ?? 'local'}.${session.id}`)
  const [editDraft, setEditDraft] = useState('')
  const draft = editingMessageId ? editDraft : composerDraft
  const setDraft = editingMessageId ? setEditDraft : setComposerDraft
  const [quoted, setQuoted] = useState<{ role: ChatMessage['role']; content: string } | null>(null)
  // When another app shares text to Nimbus, pre-fill the composer.
  useEffect(() => {
    if (shareDraft) {
      setComposerDraft(shareDraft)
      onConsumeShare?.()
    }
    // Only fire when shareDraft actually changes to a new value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareDraft])
  const editingSubmitRef = useRef(false)

  const submitDraft = async (onSubmit: () => void) => {
    const trimmed = draft.trim()
    if (uploading || (!trimmed && pendingAttachments.length === 0)) {
      return
    }
    onSubmit()
    let payload = trimmed
    if (quoted) {
      const quoteBlock = quoted.content
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
      payload = payload ? `${quoteBlock}\n\n${payload}` : quoteBlock
    }
    if (editingMessageId) {
      if (editingSubmitRef.current || !payload.trim()) return
      editingSubmitRef.current = true
      try {
        if (await onEditUserMessage(editingMessageId, payload)) {
          setEditingMessageId(null)
          setEditDraft('')
          setQuoted(null)
          setPendingAttachments([])
        }
      } finally {
        editingSubmitRef.current = false
      }
      return
    }
    setQuoted(null)
    setPendingAttachments([])
    setDraft('')
    setFileError('')
    const fallback = pendingAttachments.some((attachment) => attachment.type === 'file')
      ? fileOnlyMessage
      : '（已附图）'
    try {
      await onSendMessage(
        payload || fallback,
        pendingAttachments.length > 0 ? { attachments: pendingAttachments } : undefined
      )
    } catch {
      setDraft((current) => current || draft)
      setPendingAttachments((current) => (current.length ? current : pendingAttachments))
      setQuoted((current) => current ?? quoted)
    }
  }

  const handleEdit = (message: ChatMessage) => {
    setEditDraft(message.content)
    setEditingMessageId(message.id)
    setQuoted(null)
  }

  const cancelEdit = () => {
    setEditingMessageId(null)
    setEditDraft('')
  }

  return { draft, setDraft, quoted, setQuoted, editingMessageId, handleEdit, cancelEdit, submit: submitDraft }
}
