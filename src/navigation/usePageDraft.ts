import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

export function usePageDraft(key: string): [string, Dispatch<SetStateAction<string>>] {
  const storageKey = 'nimbus.draft.' + key
  const [draft, setDraft] = useState(() => readDraft(storageKey))
  const [activeKey, setActiveKey] = useState(storageKey)
  if (activeKey !== storageKey) {
    setActiveKey(storageKey)
    setDraft(readDraft(storageKey))
  }
  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(storageKey, draft)
      else sessionStorage.removeItem(storageKey)
    } catch {
      // Keep the current draft in React when storage is unavailable.
    }
  }, [draft, storageKey])
  return [draft, setDraft]
}

function readDraft(key: string) {
  try {
    return sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}
