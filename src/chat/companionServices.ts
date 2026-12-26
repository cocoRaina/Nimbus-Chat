import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from '../types'
import type { listMemoryBookmarks, saveMemoryBookmark } from '../storage/memoryBookmarks'
import type { writeEssay, searchEssays, setEssayLockCode } from '../storage/essays'
import type {
  createSnackReply,
  createSyzygyPost,
  createSyzygyReply,
  fetchSnackPosts,
  fetchSnackReplies,
  fetchSyzygyPosts,
  fetchSyzygyReplies,
  updateMemory,
} from '../storage/supabaseSync'
import type { saveToAlbum, fetchAlbum } from '../storage/album'
import type { listStoredPhotos, chatImagePublicUrl } from '../storage/imageUpload'
import type { getImageCaption } from '../storage/imageCaptions'

export type CompanionServices = {
  supabase: SupabaseClient | null
  user: { id: string } | null
  sessionId: string
  messagesRef: { current: ChatMessage[] }
  actualModel: string
  setToolStatus: (status: string) => void
  onPeriodChange: () => void
  listMemoryBookmarks: typeof listMemoryBookmarks
  saveMemoryBookmark: typeof saveMemoryBookmark
  writeEssay: typeof writeEssay
  searchEssays: typeof searchEssays
  setEssayLockCode: typeof setEssayLockCode
  createSnackReply: typeof createSnackReply
  createSyzygyPost: typeof createSyzygyPost
  createSyzygyReply: typeof createSyzygyReply
  fetchSnackPosts: typeof fetchSnackPosts
  fetchSnackReplies: typeof fetchSnackReplies
  fetchSyzygyPosts: typeof fetchSyzygyPosts
  fetchSyzygyReplies: typeof fetchSyzygyReplies
  updateMemory: typeof updateMemory
  saveToAlbum: typeof saveToAlbum
  fetchAlbum: typeof fetchAlbum
  listStoredPhotos: typeof listStoredPhotos
  chatImagePublicUrl: typeof chatImagePublicUrl
  getImageCaption: typeof getImageCaption
}
