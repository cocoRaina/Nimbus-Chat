import type { StreamingToolCall } from '../chatRequest'
import type { CompanionServices } from '../companionServices'

export async function social(tc: StreamingToolCall, { supabase, user, messagesRef, actualModel, setToolStatus, createSnackReply, createSyzygyPost, createSyzygyReply, fetchSnackPosts, fetchSnackReplies, fetchSyzygyPosts, fetchSyzygyReplies, saveToAlbum, fetchAlbum, listStoredPhotos, chatImagePublicUrl, getImageCaption }: CompanionServices): Promise<string | undefined> {
  if (tc.function.name === 'post_moment' && supabase) {
    // Self-initiated Moments post — the one write tool the
    // model uses at its own discretion (no user instruction
    // needed). Same assistant_posts table the manual
    // "✦ Claude" button on MomentsPage writes to.
    let args: { content?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 post_moment 参数失败', jsonError)
    }
    const momentText = String(args.content ?? '').trim()
    if (!momentText) {
      return JSON.stringify({ error: 'content 为空，帖子没有发出去' })
    } else {
      setToolStatus('🫧 发了一条 Moment…')
      try {
        const created = await createSyzygyPost(momentText, actualModel)
        return JSON.stringify({ ok: true, post_id: created.id, created_at: created.createdAt })
      } catch (postError) {
        return JSON.stringify({
          error: postError instanceof Error ? postError.message : String(postError),
        })
      }
    }
  } else if (tc.function.name === 'browse_moments' && supabase) {
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 browse_moments 参数失败', jsonError)
    }
    const feedLimit = Math.max(1, Math.min(20, Number(args.limit) || 10))
    setToolStatus('🫧 翻看 Moments…')
    try {
      const [uPosts, aPosts] = await Promise.all([fetchSnackPosts(), fetchSyzygyPosts()])
      const merged = [
        ...uPosts.map((post) => ({ kind: 'user' as const, post })),
        ...aPosts.map((post) => ({ kind: 'ai' as const, post })),
      ]
        .sort((x, y) => new Date(y.post.createdAt).getTime() - new Date(x.post.createdAt).getTime())
        .slice(0, feedLimit)
      const uIds = merged.filter((e) => e.kind === 'user').map((e) => e.post.id)
      const aIds = merged.filter((e) => e.kind === 'ai').map((e) => e.post.id)
      const [uReplies, aReplies] = await Promise.all([
        uIds.length ? fetchSnackReplies(uIds) : Promise.resolve([]),
        aIds.length ? fetchSyzygyReplies(aIds) : Promise.resolve([]),
      ])
      const posts = merged.map(({ kind, post }) => ({
        post_id: post.id,
        post_kind: kind,
        author: kind === 'ai' ? '你自己' : '用户',
        time: post.createdAt,
        content: post.content.length > 400 ? `${post.content.slice(0, 400)}…` : post.content,
        replies: (kind === 'user'
          ? uReplies.filter((r) => r.postId === post.id).map((r) => ({
              from: r.role === 'assistant' ? '你' : '用户',
              content: r.content.length > 200 ? `${r.content.slice(0, 200)}…` : r.content,
            }))
          : aReplies.filter((r) => r.postId === post.id).map((r) => ({
              from: r.authorRole === 'ai' ? '你' : '用户',
              content: r.content.length > 200 ? `${r.content.slice(0, 200)}…` : r.content,
            }))),
      }))
      return JSON.stringify({ posts })
    } catch (browseError) {
      return JSON.stringify({
        error: browseError instanceof Error ? browseError.message : String(browseError),
      })
    }
  } else if (tc.function.name === 'reply_moment' && supabase) {
    let args: { post_id?: string; post_kind?: string; content?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 reply_moment 参数失败', jsonError)
    }
    const replyPostId = String(args.post_id ?? '').trim()
    const replyText = String(args.content ?? '').trim()
    const replyKind = args.post_kind === 'ai' ? 'ai' : 'user'
    if (!replyPostId || !replyText) {
      return JSON.stringify({ error: 'post_id 或 content 为空，回复没有发出去' })
    } else {
      setToolStatus('🫧 回复 Moment…')
      try {
        const savedReply = replyKind === 'user'
          ? await createSnackReply(replyPostId, 'assistant', replyText, { model: actualModel })
          : await createSyzygyReply(replyPostId, 'ai', replyText, actualModel)
        return JSON.stringify({ ok: true, reply_id: savedReply.id })
      } catch (replyError) {
        return JSON.stringify({
          error: replyError instanceof Error ? replyError.message : String(replyError),
        })
      }
    }
  } else if (tc.function.name === 'save_to_album' && supabase) {
    // 🖼 小机收藏。默认收藏聊天里最近一张图（模型多模态看图、不知
    // URL，前端从消息流找）；也可传 photo=list_photos 给的 ref 来收藏
    // 指定的那张（这样才能一次存好几张不同的图，而不是都指向最新那张）。
    let args: { note?: string; tags?: string[]; photo?: string; ref?: string; photo_ref?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 save_to_album 参数失败', jsonError)
    }
    const note = String(args.note ?? '').trim()
    const albumTags = Array.isArray(args.tags)
      ? args.tags.map((t) => String(t).trim()).filter(Boolean)
      : []
    // 参数名容错：模型可能写 photo / ref / photo_ref（都指 list_photos 的 ref）
    const photoRef = String(args.photo ?? args.ref ?? args.photo_ref ?? '').trim()
    // 指定了 ref → 按 ref 还原那张图的 URL；否则倒序找最近一条带 image
    // 附件的消息（用户发的、或历史里的）
    let targetImageUrl: string | null = null
    if (photoRef) {
      targetImageUrl = chatImagePublicUrl(photoRef)
    } else {
      for (let i = messagesRef.current.length - 1; i >= 0; i--) {
        const att = messagesRef.current[i].meta?.attachments?.find((a) => a.type === 'image')
        if (att && 'url' in att && att.url) { targetImageUrl = att.url; break }
      }
    }
    if (!note) {
      // 逼它补一句理由——这是它自己的相册，留言才是收藏的意义
      return JSON.stringify({ error: '要写一句为什么想留着这张才收藏得成——这是你自己的相册，那句话是留给以后的你看的。带上 note 再调一次。' })
    } else if (!targetImageUrl) {
      return JSON.stringify({ error: photoRef ? '这个 photo ref 找不到对应的图' : '最近的对话里没有找到图片，没有可收藏的' })
    } else if (!user) {
      return JSON.stringify({ error: '未登录，无法收藏' })
    } else {
      setToolStatus('🖼 收藏进相册…')
      try {
        const res = await saveToAlbum(user.id, targetImageUrl, note, albumTags)
        return 'updated' in res
          ? JSON.stringify({ ok: true, updated_note: true, note: res.updated.note })
          : 'already_saved' in res
            ? JSON.stringify({ already_saved: true, note: res.already_saved.note })
            : JSON.stringify({ ok: true, saved_id: res.saved.id })
      } catch (albumError) {
        return JSON.stringify({
          error: albumError instanceof Error ? albumError.message : String(albumError),
        })
      }
    }
  } else if (tc.function.name === 'list_photos' && supabase) {
    // 📷 列 storage 所有照片给小机"看"（靠 caption 描述，不重喂像素）
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 list_photos 参数失败', jsonError)
    }
    const photoLimit = Math.max(1, Math.min(50, Number(args.limit) || 20))
    setToolStatus('📷 翻看照片…')
    try {
      const [photos, album] = await Promise.all([listStoredPhotos(), fetchAlbum()])
      const albumUrls = new Set(album.map((a) => a.imageUrl))
      const list = photos.slice(0, photoLimit).map((p) => ({
        ref: p.path, // 传给 save_to_album 的 photo 参数即可收藏这张
        description: getImageCaption(p.url) ?? '（还没有描述）',
        time: p.createdAt,
        in_album: albumUrls.has(p.url),
      }))
      return JSON.stringify({ total: photos.length, showing: list.length, photos: list })
    } catch (listError) {
      return JSON.stringify({
        error: listError instanceof Error ? listError.message : String(listError),
      })
    }
  } else if (tc.function.name === 'browse_album' && supabase) {
    let args: { limit?: number } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 browse_album 参数失败', jsonError)
    }
    const albumLimit = Math.max(1, Math.min(40, Number(args.limit) || 15))
    setToolStatus('🖼 翻看相册…')
    try {
      const entries = await fetchAlbum(albumLimit)
      // url 不回传（太长、对模型无意义）——它回看的是自己写的 note
      return JSON.stringify({
        count: entries.length,
        album: entries.map((e) => ({ note: e.note, tags: e.tags, time: e.createdAt })),
      })
    } catch (browseError) {
      return JSON.stringify({
        error: browseError instanceof Error ? browseError.message : String(browseError),
      })
    }
  }
  return undefined
}
