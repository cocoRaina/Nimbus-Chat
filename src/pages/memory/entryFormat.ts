export const PAGE_SIZE = 20

export const todayDate = () => {
  const now = new Date()
  const pad = (v: number) => v.toString().padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
export const COLLAPSE_THRESHOLD = 150
