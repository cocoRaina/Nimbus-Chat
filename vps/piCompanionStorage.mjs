import { hashUrl } from '../src/storage/imageCaptionKey.ts'

const albumColumns = 'id,image_url,image_path,note,tags,source,created_at'
const essayColumns = 'id,date,title,content,topic,created_at'
const albumEntry = (row) => ({
  id: row.id, imageUrl: row.image_url, imagePath: row.image_path,
  note: row.note, tags: row.tags ?? [], source: row.source, createdAt: row.created_at,
})
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&')
const contents = (row) => ({ ...row, createdAt: row.created_at })
const data = ({ data: value, error }) => {
  if (error) throw new Error('云端暂时无法完成这项操作。')
  return value
}

export function createPiCompanionStorage(client, userId) {
  const storedImages = client.storage.from('chat-images')
  const foundCaptions = new Map()
  const find = (table, columns, limit) => client.from(table).select(columns)
    .order('created_at', { ascending: false }).limit(limit)
  const visiblePosts = (table) => find(table, 'id,content,created_at', 30).eq('is_deleted', false)
  const postReplies = (table, columns, ids) => client.from(table).select(columns)
    .in('post_id', ids).eq('is_deleted', false).order('created_at').limit(100)
  const publicUrl = (ref) =>
    typeof ref === 'string' && ref.length <= 240 && !ref.startsWith('/') &&
    !ref.split('/').some((part) => !part || part === '.' || part === '..') &&
    !/[\\?#\x00-\x1f]/.test(ref) ? storedImages.getPublicUrl(ref).data.publicUrl : null

  return {
    async listMemoryBookmarks() {
      return data(await find('memory_bookmarks', 'title,excerpt,created_at', 12).eq('user_id', userId)) ?? []
    },
    async saveMemoryBookmark(message, title) {
      const excerpt = message.content.trim().slice(0, 800)
      if (!excerpt) throw new Error('没有可收藏的用户消息。')
      data(await client.from('memory_bookmarks').upsert({
        user_id: userId, session_id: message.sessionId, message_id: message.id,
        excerpt, title: (title?.trim() || excerpt.slice(0, 26)).slice(0, 120),
      }, { onConflict: 'user_id,session_id,message_id', ignoreDuplicates: true }))
    },
    async updateMemory(id, patch) {
      const changed = typeof patch.content === 'string'
      data(await client.from('memories').update({
        ...patch, updated_at: new Date().toISOString(), ...(changed ? { embedding: null } : {}),
      }).eq('id', id).select('id').single())
    },
    async writeEssay({ title, content, topic, date }) {
      return data(await client.from('essays').insert({
        title, content, topic: topic?.trim() || null,
        date: date?.trim() || new Date().toISOString().slice(0, 10),
      }).select(essayColumns).single())
    },
    async searchEssays({ limit, topic, query }) {
      const base = () => find('essays', essayColumns, cap)
      const cap = Math.max(1, Math.min(20, Number(limit) || 5))
      const scoped = () => topic?.trim() ? base().ilike('topic', `%${escapeLike(topic.trim())}%`) : base()
      if (!query?.trim()) return data(await scoped()) ?? []
      const pattern = `%${escapeLike(query.trim().slice(0, 180))}%`
      const groups = await Promise.all(['title', 'content'].map(async (column) => data(await scoped().ilike(column, pattern)) ?? []))
      return [...new Map(groups.flat().map((row) => [row.id, row])).values()]
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, cap)
    },
    async setEssayLockCode(_owner, raw) {
      const code = typeof raw === 'string' ? raw.trim() : ''
      if (code && !/^\d{4}$/.test(code)) return { ok: false, error: '密码必须是 4 位数字（或留空清锁）' }
      data(await client.from('user_settings').update({ essay_lock_code: code || null }).eq('user_id', userId).select('user_id').single())
      return { ok: true, locked: Boolean(code) }
    },
    async fetchSnackPosts() { return (data(await visiblePosts('user_posts')) ?? []).map(contents) },
    async fetchSyzygyPosts() { return (data(await visiblePosts('assistant_posts')) ?? []).map(contents) },
    async fetchSnackReplies(ids) {
      return (data(await postReplies('user_replies', 'post_id,role,content', ids)) ?? [])
        .map((row) => ({ ...row, postId: row.post_id }))
    },
    async fetchSyzygyReplies(ids) {
      return (data(await postReplies('assistant_replies', 'post_id,author_role,content', ids)) ?? [])
        .map((row) => ({ ...row, postId: row.post_id, authorRole: row.author_role }))
    },
    async createSyzygyPost(content, model) {
      return contents(data(await client.from('assistant_posts').insert({
        user_id: userId, content, model_id: model,
      }).select('id,created_at').single()))
    },
    async createSnackReply(postId, role, content, meta) {
      data(await client.from('user_posts').select('id').eq('id', postId).eq('is_deleted', false).single())
      return data(await client.from('user_replies').insert({
        user_id: userId, post_id: postId, role, content, meta,
      }).select('id').single())
    },
    async createSyzygyReply(postId, authorRole, content, model) {
      data(await client.from('assistant_posts').select('id').eq('id', postId).eq('is_deleted', false).single())
      return data(await client.from('assistant_replies').insert({
        user_id: userId, post_id: postId, author_role: authorRole, content, model_id: model,
      }).select('id').single())
    },
    async fetchAlbum(limit = 200) {
      return (data(await find('assistant_album', albumColumns, limit).eq('user_id', userId)) ?? []).map(albumEntry)
    },
    async listStoredPhotos() {
      const files = data(await storedImages.list('', { limit: 100, sortBy: { column: 'created_at', order: 'desc' } })) ?? []
      const photos = files.filter((file) => file.id).map((file) => ({
        path: file.name, url: publicUrl(file.name), createdAt: file.created_at ?? null,
      })).filter((file) => file.url)
      if (photos.length) {
        const captions = data(await client.from('image_captions').select('url_hash,caption')
          .eq('user_id', userId).in('url_hash', photos.map((photo) => hashUrl(photo.url)))) ?? []
        for (const row of captions) foundCaptions.set(row.url_hash, row.caption)
      }
      return photos
    },
    chatImagePublicUrl: publicUrl,
    getImageCaption: (url) => foundCaptions.get(hashUrl(url)) ?? null,
    async saveToAlbum(_owner, imageUrl, note, tags) {
      const existing = data(await client.from('assistant_album').select(albumColumns)
        .eq('user_id', userId).eq('image_url', imageUrl).maybeSingle())
      if (existing) {
        if (note && note !== existing.note) {
          const updated = data(await client.from('assistant_album').update({ note, ...(tags.length ? { tags } : {}) })
            .eq('id', existing.id).eq('user_id', userId).select(albumColumns).single())
          return { updated: albumEntry(updated) }
        }
        return { already_saved: albumEntry(existing) }
      }
      const prefix = storedImages.getPublicUrl('').data.publicUrl
      const ref = imageUrl.startsWith(prefix) ? decodeURIComponent(imageUrl.slice(prefix.length)) : null
      if (ref) data(await storedImages.info(ref))
      const saved = data(await client.from('assistant_album').insert({
        user_id: userId, image_url: imageUrl, image_path: ref, note, tags, source: 'chat',
      }).select(albumColumns).single())
      return { saved: albumEntry(saved) }
    },
  }
}
