import { Capacitor, registerPlugin } from '@capacitor/core'
import type { ChatFile } from '../types'

const ChatFileSave = registerPlugin<{
  save(options: { name: string; content: string }): Promise<void>
}>('ChatFileSave')

export async function saveChatFile(file: ChatFile): Promise<void> {
  if (Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('ChatFileSave')) {
    await ChatFileSave.save({ name: file.name, content: file.content })
    return
  }

  const url = URL.createObjectURL(new Blob([file.content], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
