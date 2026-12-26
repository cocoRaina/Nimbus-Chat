// FNV-1a → short hex. Image urls can be giant base64 data URLs, so we
// never key the map on the raw url.
export const hashUrl = (url: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < url.length; i += 1) {
    h ^= url.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}
