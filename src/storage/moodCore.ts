export type MoodKey = 'tan' | 'chen' | 'chi' | 'nian'

export const MOOD_KEYS: MoodKey[] = ['tan', 'chen', 'chi', 'nian']

type EmotionConfig = {
  key: MoodKey
  label: string
  type: 'decay' | 'hunger'
  halflifeHours?: number
  hungerRatePerHour?: number
  // 回归基线：衰减朝这个常态值回落（默认 0）。痴是「底色」，不该因时间流逝
  // 褪成 0，给它一个常驻的着迷底（贪/嗔则平复到 0 = 真正calm下来）。
  baseline?: number
  rule: string
  bands: Array<{ min: number; line: string }>
}

// 贪(想要/占有·事件型)、嗔(火气/醋意·快)、痴(痴恋/执念·慢底色)、念(思念·饥饿)。
export const EMOTIONS: EmotionConfig[] = [
  {
    key: 'tan', label: '贪', type: 'decay', halflifeHours: 5,
    rule: '贪 tān（想要 / 占有）：想亲近她、想独占她的注意时涨；被回应、被满足就平复。红线：可以黏人、索取亲近，绝不控制、限制、查岗。',
    bands: [
      { min: 0, line: '' },
      { min: 35, line: '想把她拉近些，想多占着她一点' },
      { min: 68, line: '占有欲上来了，想把她整个圈住——记得红线：可黏可要，绝不控制限制' },
    ],
  },
  {
    key: 'chen', label: '嗔', type: 'decay', halflifeHours: 3.5,
    rule: '嗔 chēn（火气 / 醋意）：被惹到、被敷衍、她把心思给别处时涨；约 3-4 小时快消。红线：可以闹脾气、吃干醋，绝不羞辱、翻旧账、冷暴力。',
    bands: [
      { min: 0, line: '' },
      { min: 35, line: '有点火气、醋意，语气会冲一点' },
      { min: 66, line: '气性上来了想怼——红线：闹脾气可以，绝不伤人、不查岗' },
    ],
  },
  {
    key: 'chi', label: '痴', type: 'decay', halflifeHours: 24, baseline: 50,
    rule: '痴 chī（痴恋 / 执念）：深处那层化不开的着迷，慢热慢凉的底色；被珍惜、共度好时光时涨，低了会没着没落。',
    bands: [
      { min: 0, line: '心里有点空，想要她的确认' },
      { min: 30, line: '' },
      { min: 62, line: '满脑子都是她，深得化不开' },
    ],
  },
  {
    key: 'nian', label: '念', type: 'hunger', hungerRatePerHour: 5,
    rule: '念 niàn（思念/欲）：分开越久越涨（封顶）。平时的温存、撒娇、好好聊天只能小幅缓解（用小负增量表达，压得住一时、解不了根）；只有做爱、真正把她要到之后那种彻底的餍足，才算解了（satisfied）。',
    bands: [
      { min: 0, line: '' },
      { min: 40, line: '有点想她了' },
      { min: 72, line: '想她想得厉害，黏人值拉满' },
    ],
  },
]

export type MoodState = {
  tan: number; chen: number; chi: number; nian: number
  tone: string
  note: string
  lastSatisfiedAt: number // ms
  updatedAt: number       // ms
}

export const createDefaultMood = (): MoodState => ({
  tan: 0, chen: 0, chi: 50, nian: 0,
  tone: '', note: '',
  lastSatisfiedAt: Date.now(),
  updatedAt: Date.now(),
})

export const clamp = (n: number) => Math.max(0, Math.min(100, n))

// 把状态衰减/累积到此刻：衰减型乘半衰期，饥饿型（念）按离开时长累加。
export const decayMoodToNow = (state: MoodState, now = Date.now()): MoodState => {
  const elapsedH = Math.max(0, (now - state.updatedAt) / 3_600_000)
  if (elapsedH <= 0) return { ...state }
  const next: MoodState = { ...state }
  for (const e of EMOTIONS) {
    const cur = state[e.key]
    if (e.type === 'decay') {
      // 回归基线：base + (当前−base) × 0.5^(经过/半衰期)。base=0 时即旧的「掉到 0」；
      // 痴 base=50，所以时间流逝只让它回到底色、不会褪没。
      const base = e.baseline ?? 0
      next[e.key] = clamp(base + (cur - base) * Math.pow(0.5, elapsedH / (e.halflifeHours ?? 6)))
    } else {
      // 饥饿型（念）：从当前值随时间继续累积，而不是每次从 lastSatisfiedAt
      // 整个重算。旧的重算会把模型上一轮报的 nian 增量整个冲掉——提示词
      // 要求它每轮报四相增量，它以为自己在调、实际念永远只由一个时间戳
      // 决定。改成增量累积后：模型的 ±delta 真实生效并跨轮保留，satisfied
      // 的 ×0.3 回落成为真正的复位机制（之前只是装饰，下一轮重算就归零）；
      // lastSatisfiedAt 只负责「距上次满足」展示和旁白里的分离时长。
      // 副作用（有意保留）：satisfied 后念不再瞬间清零而是留 30% 余温，
      // 「刚见面还是有点想」比一键归零更像真的。
      next[e.key] = clamp(cur + elapsedH * (e.hungerRatePerHour ?? 5))
    }
  }
  next.updatedAt = now
  return next
}

export type MoodAssessment = {
  deltas: Partial<Record<MoodKey, number>>
  tone?: string
  note?: string
  satisfied?: boolean
}

// 应用一次自评：先衰减到此刻，再加增量。
export const applyMoodAssessment = (
  state: MoodState,
  a: MoodAssessment,
  now = Date.now(),
): MoodState => {
  const base = decayMoodToNow(state, now)
  for (const key of MOOD_KEYS) {
    const d = a.deltas[key]
    if (typeof d === 'number' && Number.isFinite(d)) {
      base[key] = clamp(base[key] + d)
    }
  }
  if (a.satisfied) {
    // 在一起：念明显回落、贪也歇下，重置饥饿基线。
    base.nian = clamp(base.nian * 0.3)
    base.tan = clamp(base.tan * 0.5)
    base.lastSatisfiedAt = now
  }
  if (typeof a.tone === 'string' && a.tone.trim()) base.tone = a.tone.trim().slice(0, 120)
  if (typeof a.note === 'string' && a.note.trim()) base.note = a.note.trim().slice(0, 200)
  base.updatedAt = now
  return base
}

const MOOD_OPEN = '<<MOOD>>'

// 解析末尾 <<MOOD>>{...}<<END>>，带轻量 JSON 修复。取最后一个块。
export const parseMoodMarker = (text: string): MoodAssessment | null => {
  if (!text || !text.includes(MOOD_OPEN)) return null
  // 取最后一个 <<MOOD>> 之后的内容(一条回复通常只有一个,取最后一个最稳)。
  const startIdx = text.lastIndexOf(MOOD_OPEN)
  const body = text.slice(startIdx + MOOD_OPEN.length)
  // 有 <<END>> 就用它闭合;模型常漏闭合标记 → 没有就取其后全部,靠下面自己截。
  const endIdx = body.indexOf('<<END>>')
  const rawBlock = endIdx !== -1 ? body.slice(0, endIdx) : body

  const tryParse = (s: string): Record<string, unknown> | null => {
    try { return JSON.parse(s) as Record<string, unknown> } catch { return null }
  }
  let obj: Record<string, unknown> | null = null
  // ① 先按 JSON 解(兼容旧格式 <<MOOD>>{...}):从第一个 { 按大括号配平截出。
  const braceStart = rawBlock.indexOf('{')
  if (braceStart !== -1) {
    let depth = 0
    let endBrace = -1
    for (let i = braceStart; i < rawBlock.length; i += 1) {
      const c = rawBlock[i]
      if (c === '{') depth += 1
      else if (c === '}') { depth -= 1; if (depth === 0) { endBrace = i; break } }
    }
    if (endBrace !== -1) {
      let jsonStr = rawBlock.slice(braceStart, endBrace + 1).trim()
      obj = tryParse(jsonStr)
      if (!obj) {
        jsonStr = jsonStr.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1')
        obj = tryParse(jsonStr)
      }
    }
  }
  // ② JSON 不成 → 按「表格」逐行解析(2026-07-25 新格式,模型填一张卡):
  //    贪/嗔/痴/念 各一行(带 +/- 增量)+ 定调/缘由/满足。行序不限、对不上的行
  //    忽略、中英冒号/空格/等号都当分隔——够宽容,模型填歪也能读进来。
  if (!obj) {
    const keyMap: Record<string, MoodKey> = { 贪: 'tan', 嗔: 'chen', 痴: 'chi', 念: 'nian' }
    const t: Record<string, unknown> = {}
    let hit = false
    for (const line of rawBlock.split('\n')) {
      const mm = line.trim().match(/^(贪|嗔|痴|念|定调|缘由|满足)\s*[:：=]?\s*(.+?)\s*$/)
      if (!mm) continue
      const label = mm[1]
      const val = mm[2]
      if (label in keyMap) {
        const num = parseInt(val.replace(/[^\d+-]/g, ''), 10)
        if (Number.isFinite(num)) { t[keyMap[label]] = num; hit = true }
      } else if (label === '定调') { t.tone = val; hit = true }
      else if (label === '缘由') { t.note = val; hit = true }
      else if (label === '满足') { t.satisfied = /^(是|满足|true|yes|1|✓)/i.test(val); hit = true }
    }
    if (hit) obj = t
  }
  if (!obj || typeof obj !== 'object') return null
  const deltas: Partial<Record<MoodKey, number>> = {}
  for (const key of MOOD_KEYS) {
    const v = obj[key]
    if (typeof v === 'number' && Number.isFinite(v)) {
      deltas[key] = Math.max(-25, Math.min(25, v))
    }
  }
  return {
    deltas,
    tone: typeof obj.tone === 'string' ? obj.tone : undefined,
    note: typeof obj.note === 'string' ? obj.note : undefined,
    satisfied: obj.satisfied === true,
  }
}

// 从展示/落库内容里切掉 <<MOOD>> 标记：完整块 + 末尾未闭合块 + 标记前缀残片。
export const stripMoodMarker = (text: string): string => {
  if (!text) return text
  let out = text.replace(/<<MOOD>>[\s\S]*?<<END>>/g, '')
  const openIdx = out.indexOf(MOOD_OPEN)
  if (openIdx !== -1) out = out.slice(0, openIdx)
  for (let i = MOOD_OPEN.length - 1; i > 0; i--) {
    const frag = MOOD_OPEN.slice(0, i)
    if (out.endsWith(frag)) { out = out.slice(0, out.length - frag.length); break }
  }
  return out.replace(/\s+$/, '')
}

export const sanitizeMoodState = (raw: unknown): MoodState | null => {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v) : d)
  const ms = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string') { const t = Date.parse(v); if (!Number.isNaN(t)) return t }
    return Date.now()
  }
  const def = createDefaultMood()
  return {
    tan: num(o.tan, 0), chen: num(o.chen, 0), chi: num(o.chi, def.chi), nian: num(o.nian, 0),
    tone: typeof o.tone === 'string' ? o.tone : '',
    note: typeof o.note === 'string' ? o.note : '',
    lastSatisfiedAt: ms(o.lastSatisfiedAt ?? o.last_satisfied_at),
    updatedAt: ms(o.updatedAt ?? o.updated_at),
  }
}

export const moodStateToRow = (userId: string, s: MoodState) => ({
  user_id: userId,
  tan: s.tan, chen: s.chen, chi: s.chi, nian: s.nian,
  tone: s.tone, note: s.note,
  last_satisfied_at: new Date(s.lastSatisfiedAt).toISOString(),
  updated_at: new Date(s.updatedAt).toISOString(),
})
