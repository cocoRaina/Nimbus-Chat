import { createClientId } from '../chat/messageState'
import { supabase } from '../supabase/client'

export type ChecklistItem = {
  id: string
  text: string
  done: boolean
}

export const checklistMaxLength = 160
const changed = 'nimbus:checklist-changed'
const storageKey = (userId?: string) => `nimbus.checklist.v1:${userId ?? 'local'}`
const itemColumns = 'id,text,done'
const pageSize = 250
const imports = new Map<string, Promise<void>>()

function parseLocal(raw: string | null): ChecklistItem[] {
  if (!raw) return []
  const items: unknown = JSON.parse(raw)
  if (!Array.isArray(items)) throw new Error('备忘录读取失败。')
  return items
}

function notifyChecklist() {
  window.dispatchEvent(new Event(changed))
}

function writeLocal(userId: string | undefined, items: ChecklistItem[]) {
  localStorage.setItem(storageKey(userId), JSON.stringify(items))
  notifyChecklist()
}

async function importLocalChecklist(userId: string) {
  if (!supabase) return
  const key = storageKey(userId)
  const raw = localStorage.getItem(key)
  const items = parseLocal(raw)
  if (!items.length) return

  const now = Date.now()
  for (let start = 0; start < items.length; start += pageSize) {
    const rows = items.slice(start, start + pageSize).map((item, index) => ({
      ...item,
      user_id: userId,
      created_at: new Date(now - start - index).toISOString(),
    }))
    const { error } = await supabase.from('memo_items').upsert(rows, {
      onConflict: 'user_id,id',
      ignoreDuplicates: true,
    })
    if (error) throw new Error('本地备忘录还没同步成功，请稍后重试。', { cause: error })
  }
  // Keep the local copy until every batch is acknowledged. If an older tab
  // wrote a newer snapshot in the meantime, leave it for the next import.
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
}

async function getCloudChecklist(userId?: string) {
  if (!supabase || !userId) return null
  let pending = imports.get(userId)
  if (!pending) {
    pending = importLocalChecklist(userId).finally(() => imports.delete(userId))
    imports.set(userId, pending)
  }
  await pending
  return { client: supabase, userId }
}

export async function readChecklist(userId?: string): Promise<ChecklistItem[]> {
  const cloud = await getCloudChecklist(userId)
  if (!cloud) return parseLocal(localStorage.getItem(storageKey(userId)))

  const items: ChecklistItem[] = []
  for (let offset = 0;; offset += pageSize) {
    const { data, error } = await cloud.client.from('memo_items').select(itemColumns)
      .eq('user_id', cloud.userId)
      .order('created_at', { ascending: false }).order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('暂时无法读取云端备忘录。', { cause: error })
    items.push(...data)
    if (data.length < pageSize) return items
  }
}

export function subscribeChecklist(userId: string | undefined, listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === storageKey(userId)) listener()
  }
  const onVisibility = () => {
    if (!document.hidden) listener()
  }
  window.addEventListener(changed, listener)
  window.addEventListener('storage', onStorage)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    window.removeEventListener(changed, listener)
    window.removeEventListener('storage', onStorage)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

export async function addChecklistItem(userId: string | undefined, input: string): Promise<ChecklistItem> {
  const text = input.trim()
  if (!text || text.length > checklistMaxLength) throw new Error(`请填写 1–${checklistMaxLength} 字的事项。`)
  const cloud = await getCloudChecklist(userId)
  if (cloud) {
    const { data: existing, error: lookupError } = await cloud.client.from('memo_items').select(itemColumns)
      .eq('user_id', cloud.userId).eq('text', text).eq('done', false).limit(1).maybeSingle()
    if (lookupError) throw new Error('暂时无法检查云端备忘录。', { cause: lookupError })
    if (existing) return existing
    const { data, error } = await cloud.client.from('memo_items')
      .insert({ user_id: cloud.userId, text }).select(itemColumns).single()
    if (error) throw new Error('云端备忘录保存失败，请重试。', { cause: error })
    notifyChecklist()
    return data
  }

  const items = parseLocal(localStorage.getItem(storageKey(userId)))
  const existing = items.find((item) => item.text === text && !item.done)
  if (existing) return existing
  const item = { id: createClientId(), text, done: false }
  writeLocal(userId, [item, ...items])
  return item
}

export async function setChecklistItemDone(userId: string | undefined, id: string, done: boolean): Promise<ChecklistItem> {
  const cloud = await getCloudChecklist(userId)
  if (cloud) {
    const { data, error } = await cloud.client.from('memo_items').update({ done })
      .eq('user_id', cloud.userId).eq('id', id).select(itemColumns).maybeSingle()
    if (error) throw new Error('云端备忘录更新失败，请重试。', { cause: error })
    if (!data) throw new Error('没有找到这个事项，请先查看备忘录。')
    notifyChecklist()
    return data
  }

  const items = parseLocal(localStorage.getItem(storageKey(userId)))
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) throw new Error('没有找到这个事项，请先查看备忘录。')
  const item = { ...items[index], done }
  if (item.done !== items[index].done) {
    items[index] = item
    writeLocal(userId, items)
  }
  return item
}

export async function removeChecklistItem(userId: string | undefined, id: string) {
  const cloud = await getCloudChecklist(userId)
  if (cloud) {
    const { error } = await cloud.client.from('memo_items').delete()
      .eq('user_id', cloud.userId).eq('id', id)
    if (error) throw new Error('云端备忘录删除失败，请重试。', { cause: error })
    notifyChecklist()
    return
  }
  writeLocal(userId, parseLocal(localStorage.getItem(storageKey(userId))).filter((item) => item.id !== id))
}
