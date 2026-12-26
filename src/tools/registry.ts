import * as schema from './definitions.ts'

type Tool = (typeof schema)[keyof typeof schema]
type Entry = {
  schema: Tool
  group: 'basic' | 'standard' | 'cloud' | 'native' | 'vps'
  label?: string
  icon?: string
  background?: 'read' | 'companion' | 'worker'
  handler?: 'records' | 'health' | 'writing' | 'social' | 'memory'
  order?: number
}

// Array order is the frontend prompt order. Background order is independent.
// Worker tools have dedicated storage implementations in backgroundChatTools.mjs.
export const registry: Entry[] = [
  { schema: schema.TOOL_WRITE_CHAT_FILE, group: 'basic', label: '生成文件', background: 'worker', order: 3 },
  { schema: schema.TOOL_MANAGE_CHECKLIST, group: 'basic', label: '备忘录', background: 'worker', order: 0 },
  {
    schema: schema.TOOL_SEARCH_MEMORY,
    group: 'standard',
    label: '搜索记忆',
    icon: '🔍',
    background: 'worker',
    order: 1,
  },
  {
    schema: schema.TOOL_MEMORY_BOOKMARK,
    handler: 'memory',
    group: 'standard',
    label: '记忆书签',
    icon: '🔖',
    background: 'companion',
    order: 5,
  },
  {
    schema: schema.TOOL_SEARCH_CHAT_HISTORY,
    group: 'standard',
    label: '搜聊天原文',
    icon: '🗂',
    background: 'worker',
    order: 2,
  },
  {
    schema: schema.TOOL_SEARCH_HANDOFF,
    group: 'standard',
    label: '搜交接信',
    icon: '📜',
    background: 'read',
    order: 0,
  },
  {
    schema: schema.TOOL_WEB_SEARCH,
    group: 'standard',
    label: '联网搜索',
    icon: '🌐',
    background: 'read',
    order: 1,
  },
  { schema: schema.TOOL_WEB_FETCH, group: 'standard', background: 'read', order: 2 },
  { schema: schema.TOOL_READ_REPO_FILE, group: 'standard' },
  { schema: schema.TOOL_SEARCH_REPO_CODE, group: 'standard' },
  {
    schema: schema.TOOL_ADD_MEMORY,
    handler: 'records',
    group: 'standard',
    label: '记下来',
    icon: '📝',
    background: 'companion',
    order: 0,
  },
  {
    schema: schema.TOOL_MANAGE_MEMORY,
    handler: 'memory',
    group: 'standard',
    background: 'companion',
    order: 1,
  },
  {
    schema: schema.TOOL_LIST_MEMORIES,
    handler: 'memory',
    group: 'standard',
    background: 'companion',
    order: 2,
  },
  {
    schema: schema.TOOL_GARDEN_MEMORIES,
    handler: 'memory',
    group: 'standard',
    background: 'companion',
    order: 3,
  },
  {
    schema: schema.TOOL_CHECK_MEMORY_HEALTH,
    handler: 'memory',
    group: 'standard',
    background: 'companion',
    order: 4,
  },
  {
    schema: schema.TOOL_GET_HEALTH_STATUS,
    handler: 'health',
    group: 'standard',
    background: 'companion',
    order: 10,
  },
  {
    schema: schema.TOOL_WRITE_DIARY,
    handler: 'records',
    group: 'standard',
    label: '写日记',
    icon: '📔',
    background: 'companion',
    order: 7,
  },
  {
    schema: schema.TOOL_WRITE_LETTER,
    handler: 'records',
    group: 'standard',
    label: '写交接信',
    icon: '✉️',
    background: 'companion',
    order: 6,
  },
  {
    schema: schema.TOOL_ADD_TIMELINE,
    handler: 'records',
    group: 'standard',
    label: '加时间轴',
    icon: '📍',
    background: 'companion',
    order: 8,
  },
  {
    schema: schema.TOOL_LOG_PERIOD,
    handler: 'records',
    group: 'standard',
    label: '记录经期',
    icon: '🩸',
    background: 'companion',
    order: 12,
  },
  {
    schema: schema.TOOL_DELETE_PERIOD,
    handler: 'health',
    group: 'standard',
    label: '删经期记录',
    icon: '🗑️',
    background: 'companion',
    order: 13,
  },
  {
    schema: schema.TOOL_LOG_HEALTH,
    handler: 'records',
    group: 'standard',
    label: '记录健康',
    icon: '💗',
    background: 'companion',
    order: 11,
  },
  { schema: schema.TOOL_RUN_CODE, group: 'standard', label: '运行代码', icon: '🧪' },
  { schema: schema.TOOL_SEARCH_STICKERS, group: 'cloud', background: 'read', order: 3 },
  {
    schema: schema.TOOL_POST_MOMENT,
    handler: 'social',
    group: 'cloud',
    label: '发 Moment',
    icon: '🫧',
    background: 'companion',
    order: 14,
  },
  {
    schema: schema.TOOL_BROWSE_MOMENTS,
    handler: 'social',
    group: 'cloud',
    label: '翻 Moments',
    icon: '👀',
    background: 'companion',
    order: 15,
  },
  {
    schema: schema.TOOL_REPLY_MOMENT,
    handler: 'social',
    group: 'cloud',
    label: '回 Moment',
    icon: '💬',
    background: 'companion',
    order: 16,
  },
  {
    schema: schema.TOOL_SAVE_TO_ALBUM,
    handler: 'social',
    group: 'cloud',
    background: 'companion',
    order: 22,
  },
  { schema: schema.TOOL_BROWSE_ALBUM, handler: 'social', group: 'cloud', background: 'companion', order: 20 },
  { schema: schema.TOOL_LIST_PHOTOS, handler: 'social', group: 'cloud', background: 'companion', order: 21 },
  { schema: schema.TOOL_SCHEDULE_CALL, group: 'cloud' },
  { schema: schema.TOOL_TIDY_IMAGES, group: 'cloud' },
  { schema: schema.TOOL_SAVE_TOY, group: 'cloud' },
  {
    schema: schema.TOOL_WRITE_ESSAY,
    handler: 'writing',
    group: 'cloud',
    label: '写随笔',
    icon: '✍️',
    background: 'companion',
    order: 17,
  },
  {
    schema: schema.TOOL_READ_ESSAYS,
    handler: 'writing',
    group: 'cloud',
    label: '翻随笔',
    icon: '📖',
    background: 'companion',
    order: 18,
  },
  {
    schema: schema.TOOL_SET_ESSAY_LOCK,
    handler: 'writing',
    group: 'cloud',
    label: '设随笔锁',
    icon: '🔒',
    background: 'companion',
    order: 19,
  },
  {
    schema: schema.TOOL_SEARCH_4O_ARCHIVE,
    handler: 'writing',
    group: 'cloud',
    label: '翻和4o的旧对话',
    icon: '📼',
    background: 'companion',
    order: 9,
  },
  { schema: schema.TOOL_GET_DEVICE_STATE, group: 'native' },
  {
    schema: schema.TOOL_SCHEDULE_PROACTIVE,
    group: 'native',
    label: '预约主动消息',
    icon: '⏰',
    background: 'worker',
    order: 4,
  },
  { schema: schema.TOOL_PLAY_MUSIC, group: 'native' },
  { schema: schema.TOOL_CONTROL_MEDIA, group: 'native' },
  { schema: schema.TOOL_GET_NOW_PLAYING, group: 'native' },
  { schema: schema.TOOL_VPS_BROWSE, group: 'vps', label: '浏览网页', icon: '🌐' },
  { schema: schema.TOOL_VPS_STATUS, group: 'vps', label: '服务器状态', icon: '🖥' },
  { schema: schema.TOOL_VPS_EXEC_SQL, group: 'vps', label: '数据库查询', icon: '🗄' },
  { schema: schema.TOOL_VPS_FILE_READ, group: 'vps', label: '读文件', icon: '📄' },
  { schema: schema.TOOL_VPS_GIT_STATUS, group: 'vps', label: 'Git 状态', icon: '🔀' },
  { schema: schema.TOOL_VPS_FILE_WRITE, group: 'vps', label: '写文件', icon: '💾' },
  { schema: schema.TOOL_VPS_EXEC, group: 'vps', label: '执行命令', icon: '⚡' },
  { schema: schema.TOOL_VPS_SERVICE_RESTART, group: 'vps', label: '重启服务', icon: '♻️' },
  { schema: schema.TOOL_VPS_EXEC_ASYNC, group: 'vps', label: '后台任务', icon: '🚀' },
  { schema: schema.TOOL_VPS_TASK_STATUS, group: 'vps', label: '任务状态', icon: '📋' },
  { schema: schema.TOOL_VPS_TASK_KILL, group: 'vps', label: '停止任务', icon: '🛑' },
  { schema: schema.TOOL_VPS_LLM_CALL, group: 'vps', label: '子模型调用', icon: '🤖' },
  { schema: schema.TOOL_VPS_SCHEDULE_CREATE, group: 'vps' },
  { schema: schema.TOOL_VPS_SCHEDULE_LIST, group: 'vps' },
  { schema: schema.TOOL_VPS_SCHEDULE_DELETE, group: 'vps' },
  { schema: schema.TOOL_VPS_NOTIFY, group: 'vps' },
  { schema: schema.TOOL_VPS_JOURNAL_WRITE, group: 'vps' },
  { schema: schema.TOOL_VPS_JOURNAL_READ, group: 'vps' },
  { schema: schema.TOOL_VPS_CODE_SEARCH, group: 'vps', label: '搜代码', icon: '🔎' },
  { schema: schema.TOOL_VPS_CODE_FIND, group: 'vps', label: '找文件', icon: '🗂' },
  { schema: schema.TOOL_VPS_CODE_EDIT, group: 'vps', label: '改代码', icon: '✏️' },
  { schema: schema.TOOL_CURWE_LIST_TOOLS, group: 'vps', label: 'curwe 工具列表', icon: '🧰' },
  { schema: schema.TOOL_CURWE_TOOL, group: 'vps', label: 'curwe', icon: '🧰' },
]
export const toolsByName = new Map(registry.map((entry) => [entry.schema.function.name, entry]))

export function foregroundTools(
  enabled: { cloud: boolean; native: boolean; vps: boolean },
  basicOnly = false
) {
  return registry
    .filter(({ group }) => group === 'basic' || (!basicOnly && (group === 'standard' || enabled[group])))
    .map((entry) => entry.schema)
}

export function backgroundTools(kind: NonNullable<Entry['background']>) {
  return registry
    .filter((entry) => entry.background === kind)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((entry) => entry.schema)
}
