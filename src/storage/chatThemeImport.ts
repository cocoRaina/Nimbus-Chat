import { unzipSync } from 'fflate'
import type { BubbleTheme, ChatTheme } from './chatThemes'

const MB = 1024 * 1024
const styleFile = /(?:^|\/)(?:kakaotalk(?:theme)?|theme)\.css$/i
const imageReference = /^(?:url\(\s*)?(?:'([^']+)'|"([^"]+)"|([\w.@/-]+))\s*\)?(.*)$/i
const color = (value?: string) => value?.match(/^#[a-f\d]{6}$|^#[a-f\d]{3}$/i)?.[0]

export async function importChatTheme(file: File): Promise<ChatTheme> {
  const extension = /\.(?:ktheme|zip)$/i
  if (!extension.test(file.name)) throw new Error('请选择 .ktheme 或 .zip 主题包')
  if (file.size > 24 * MB) throw new Error('主题文件超过 24 MB')

  const bytes = await file.arrayBuffer().catch(() => {
    throw new Error('手机没能读取这个文件。请先下载到本机，再从「下载」文件夹选择。')
  })
  const archive = new Uint8Array(bytes)
  let cssBytes = 0
  const cssFiles = unzipSync(archive, { filter: (entry) => {
    if (entry.name.startsWith('__MACOSX/') || !styleFile.test(entry.name)) return false
    const size = entry.compression === 0 ? entry.size : entry.originalSize
    cssBytes += size
    if (size > 128 * 1024 || cssBytes > 512 * 1024) throw new Error('主题样式文件太大')
    return true
  } })
  const cssPath = Object.keys(cssFiles).sort((a, b) => a.length - b.length)[0]
  if (!cssPath) throw new Error('这个包里找不到 KakaoTalk 主题样式')

  const css = new TextDecoder().decode(cssFiles[cssPath]).replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks = new Map<string, Map<string, string>>()
  for (const [, selector, body] of css.matchAll(/([\w-]+)\s*\{([^{}]*)\}/g)) {
    const rules = blocks.get(selector.toLowerCase()) ?? new Map<string, string>()
    for (const [, property, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);?/g)) {
      rules.set(property.toLowerCase(), value.trim())
    }
    blocks.set(selector.toLowerCase(), rules)
  }
  const getStyle = (...names: string[]) => new Map(names.flatMap((name) => [...(blocks.get(name) ?? [])]))
  const background = getStyle('backgroundstyle5-v4', 'backgroundstyle-chatroom')
  const composer = getStyle('chatinputbarstyle1-v4', 'inputbarstyle-chat')
  const sendButton = getStyle('chatinputbarsendbuttonnormalstyle1-v4')
  const incoming = getStyle('chatmessagecellstyle2-v4', 'messagecellstyle-receive')
  const outgoing = getStyle('chatmessagecellstyle1-v4', 'messagecellstyle-send')

  const prefix = cssPath.slice(0, cssPath.lastIndexOf('/') + 1)
  const requested = new Set<string>()
  const reference = (value?: string) => {
    const [, single, double, bare, tail] = value?.match(imageReference) ?? []
    const path = single ?? double ?? bare
    const name = path?.match(/^(?:Images\/)?([^/\\]+\.png)$/i)?.[1]?.toLowerCase()
    if (!name) return undefined
    const stem = name.replace(/(?:@[123]x)?\.png$/, '')
    requested.add(stem)
    return { stem, offsets: tail?.match(/^\s*,?\s*(\d+)px\s+(\d+)px\s*$/i) }
  }

  const wallpaper = reference(background.get('-ios-background-image'))
  const composerImage = reference(composer.get('-ios-background-image'))
  const bubbleRules = [incoming, outgoing].flatMap((rules) => [false, true].map((group) => ({
    image: reference(rules.get(group ? '-ios-group-background-image' : '-ios-background-image')),
    padding: rules.get(group ? '-ios-group-title-edgeinsets' : '-ios-title-edgeinsets'),
    text: color(rules.get('-ios-text-color')),
  })))

  let extracted = 0
  const assets = unzipSync(archive, { filter: (entry) => {
    if (!entry.name.startsWith(prefix) || entry.name.startsWith('__MACOSX/')) return false
    const path = entry.name.slice(prefix.length).toLowerCase()
    const match = path.match(/^(?:images\/)?([^/\\]+?)(?:@[123]x)?\.png$/)
    if (!match || !requested.has(match[1])) return false
    const size = entry.compression === 0 ? entry.size : entry.originalSize
    extracted += size
    if (size > 6 * MB || extracted > 20 * MB) throw new Error('主题图片太大')
    return true
  } })

  const images = new Map<string, { url: string; width: number; height: number; scale: number }>()
  for (const [path, data] of Object.entries(assets)) {
    const [, stem, density] = path.slice(prefix.length).toLowerCase().match(/^(?:images\/)?([^/\\]+?)(?:@([123])x)?\.png$/) ?? []
    const scale = Number(density ?? 1)
    if (!stem || (images.get(stem)?.scale ?? 0) >= scale) continue
    if (data.length < 33) continue
    const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
    if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452) continue
    const width = header.getUint32(16)
    const height = header.getUint32(20)
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) continue
    const blob = new Blob([new Uint8Array(data)], { type: 'image/png' })
    try {
      const bitmap = await createImageBitmap(blob)
      bitmap.close()
    } catch {
      continue
    }
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    images.set(stem, { url, width, height, scale })
  }

  const [receive, receiveGroup, send, sendGroup] = bubbleRules.map(({ image, padding, text }): BubbleTheme => {
    const asset = image && images.get(image.stem)
    if (!asset) return { text }
    const { width, height, scale, url } = asset
    // Kakao gives the stretch point in logical pixels. Leave one source pixel
    // in the middle so CSS can stretch the fill without distorting the corners.
    const cap = (offset: string | undefined, size: number) =>
      Math.min(Math.max(0, Math.round(Number(offset ?? size / (scale * 2)) * scale)), Math.max(0, size - 1))
    const x = cap(image.offsets?.[1], width)
    const y = cap(image.offsets?.[2], height)
    const slices = [y, width - x - 1, height - y - 1, x]
    const insets = padding?.match(/^(\d+)px\s+(\d+)px\s+(\d+)px\s+(\d+)px$/i)?.slice(1).map(Number)
    // Kakao orders insets top, left, bottom, right. CSS swaps left and right.
    const cssInsets = insets && [insets[0], insets[3], insets[2], insets[1]]
    return {
      text,
      image: url,
      slice: slices.join(' '),
      edges: slices.map((part) => Math.min(48, part / scale) + 'px').join(' '),
      padding: cssInsets?.map((part) => Math.max(4, Math.min(40, part)) + 'px').join(' '),
    }
  })

  const manifestName = blocks.get('manifeststyle')?.get('-kakaotalk-theme-name')
  const name = (manifestName?.replace(/^url\((.*)\)$/i, '$1').trim().replace(/^['"‘’“”]|['"‘’“”]$/g, '') ||
    file.name.replace(/(?:\.ktheme)?\.zip$|\.ktheme$/i, '')).slice(0, 100)
  const theme: ChatTheme = {
    id: crypto.randomUUID(),
    name,
    wallpaper: wallpaper && images.get(wallpaper.stem)?.url,
    background: color(background.get('background-color')),
    composerImage: composerImage && images.get(composerImage.stem)?.url,
    composer: color(composer.get('background-color')),
    composerText: color(composer.get('-ios-button-text-color')),
    composerIcon: color(composer.get('-ios-button-normal-foreground-color')),
    sendColor: color(composer.get('-ios-send-normal-background-color') ?? sendButton.get('background-color')),
    sendText: color(composer.get('-ios-send-normal-foreground-color') ?? sendButton.get('-ios-text-color')),
    receive, receiveGroup, send, sendGroup,
  }
  if (!theme.wallpaper && !theme.background && !theme.composerImage && !theme.composer &&
      !theme.sendColor && !send.image && !receive.image && !send.text && !receive.text) {
    throw new Error('这个主题包没有可用的聊天样式')
  }
  return theme
}
