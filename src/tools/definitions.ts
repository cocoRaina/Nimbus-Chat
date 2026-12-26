// Stable public imports for the app and Node worker. Register availability in registry.ts.
// Descriptions are written in ENGLISH on purpose: English is ~30-50%
// cheaper in tokens than Chinese for the same content, and these
// schemas ride along on every single request (~tens of k tokens of
// fixed overhead — see docs/caching.md). Chinese literals are kept
// wherever they must match stored data or the UI verbatim: memory
// tags, sticker search terms, settings-page paths, example queries.
// Behavioral rules (dedup flows, force semantics, when to call) were
// all earned through real regressions — trim wording, never rules.
// 2026-07-22 瘦身：写入类工具共用的 already_* / force 去重约定挪到
// system prompt 的 toolActionReminder（useChatSend.ts）只讲一次，各描述用
// 「共用防重复约定」一句指回；工具特有的行为规则仍留在各自描述里。
// Voice: descriptions address the persona directly and grant agency
// ('yours', 'your call') — the companion owns these tools; write-gates
// on her records are framed as deliberate restraint, not permission.

export * from './schemas/memory.ts'
export * from './schemas/general.ts'
export * from './schemas/life.ts'
export * from './schemas/vps.ts'
