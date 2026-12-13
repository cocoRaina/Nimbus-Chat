# Nimbus 记忆库

## 页面入口

从 **Life → 记忆库** 进入 Memory。默认打开概览，可在右上角菜单切换栏目。

| 页面 | 能看到什么 |
|---|---|
| **概览** | 已收录和核心记忆数量、待审核数量、主题和近期记忆，也有已归档和自动提取设置的入口。 |
| **全部记忆** | 搜正文或标签、按主题筛选、编辑、设为核心或归档。在主题页可以选 2–20 条，整理成一条带来源的总结，也可以撤销这条总结。 |
| **待审核** | 查看拿不准的修订和周整理提案，可收录、修正或忽略。 |
| **书签** | 查看你或小机收藏的聊天摘录，跳回原会话。 |
| **摘要** | 在「每日摘要」和「会话压缩」之间切换，也可以打开摘要设置。 |
| **召回** | 查看聊天里已保存的自动召回内容，回到对应消息。 |

Memo 的待办入口在 **Life → 日常 → Memo**。

## 记忆在聊天中怎么用

| 层 | 存什么 | 怎么进入对话 | 冗余防护 |
|---|---|---|---|
| **短期** | 当前对话 | 最近消息原文 + 超量后 LLM 分层压缩摘要 | — |
| **常驻** | 🔒 锁定记忆（核心事实） | 拼进 system prompt 缓存前缀，每轮都在 | 检索层排除它（见下） |
| **被动召回** | 未锁定记忆/日记/交接信/时间轴/朋友圈 | 相关时带至多 3 条 → `[相关记忆]` 行 | 按压缩后实际发送的上下文去重 |
| **主动深挖** | 同上全量 | AI 调 `search_memory`（带过滤器，含锁定） | 工具描述提醒"先看 [相关记忆]" |
| **逐字原文** | `messages` 表聊天原件 | AI 调 `search_chat_history`（关键词） | 排除最近 10 分钟（已在上下文里） |
| **会话摘要** | `session_digests`（每日每会话 2-4 句） | 混合检索第 7 源 `session_digest`，召回/搜索都命中 | 每会话每天唯一行，今天的不生成 |
| **身体状态** | health_data / period_tracking | 每条消息 `[TA 今日状态]`（30min 缓存） | 自动召回 `lean` 不再重复带 |
| **入库** | 提取后写入清晰事实，含糊修订进入待审核 | 每 12 轮自动提取 + 手动 | 近期近似比较与全库精确去重 |
| **矛盾修订** | 提取候选 vs 已有记忆相似度中间带 [0.18,0.85) → LLM 裁决 | 有明确原话的长期变化自动修订，拿不准时进入待审核 | 原文、依据和更新在同一事务中保存，保护已锁定记忆 |
| **睡眠巩固** | 近 14 天 `session_digests` → 蒸馏模式级记忆 | `weekly_consolidate` 每周一 5:00 北京 cron，0-3 条进 pending | 至少有两个不同日期支持，查重后再进入待审核 |
| **保洁** | access_count / garden / 归档 | AI 调管理工具 | ⚠️ access_count 2026-07-17 前恒为 0（`void rpc` 懒执行坑，见 changelog），休眠判断以修复日之后的数据为准 |

## 记忆系统（长期记忆的几张表）

- `memories` — 偏好/习惯/关系细节，向量检索
- `diaries` — 日记，向量检索
- `handoff_letters` — 交接信（上一个窗口的 Claude 写给下一个窗口）
- `timeline` — 重大里程碑事件
- `user_posts` / `user_replies` — 朋友圈帖子和回复也进入语义搜索

附带结构化数据自动一起返回：
- `period_tracking` — 经期记录（最近 10 条）
- `health_data` — 健康指标（步数 / 睡眠 / 心率 / 静息心率 / 血氧，按日期 upsert，最近 7 天给 Claude）

**检索实现**使用 BGE-M3。自动召回优先用语义，最低相似度初始值为 0.50。主动搜索会把语义和关键词的排名融合，语义权重高于关键词。只有接近最相关结果的条目才获得少量日期加分。`search_handoff` 仍提供交接信入口，并和 `search_memory` 共享向量请求和响应校验。

**每次搜索命中的 `memories` 条目会 fire-and-forget 更新 `access_count + last_accessed_at`**（`bump_memory_access` RPC），用于衰减追踪。

## 每轮自动召回（2026-07-02 起）

有需要时，前端用当前问题调用 `search_memory`，取最多 3 条语义相关的记忆，拼进这轮用户消息的 `[相关记忆]` 前缀。

- **不碰 system prompt 缓存前缀**——走消息前缀（和天气/心情旁白同款），结果冻结进 `meta.memoryRecall`，重放逐字节稳定
- **按实际上下文去重**。候选结果可提前检索，压缩之后再挑选。如果同一内容已出现在原文、已注入记忆或摘要中，就跳过。它离开当前上下文后，后续追问可以再次召回。
- 寒暄跳过，简短指代结合当前会话的前文。检索失败或超过 3.5 秒时照常聊天。
- **`exclude_locked: true`**：锁定记忆已常驻 system prompt，召回时 RPC 直接排除（迁移 `20260702120000`），不白占 3 个名额
- **`lean: true`**：Edge Function 跳过 period/health 附带查询（健康数据已每条消息注入，召回路径再带纯属浪费）
- 每次实际触发自动召回时调用一次 BGE-M3 向量接口和一次检索 RPC。最多注入 3 条，每条截取 80 字。
- 锁定记忆照旧常驻 system prompt；`search_memory` 工具照旧保留（AI 要深挖时自己调）

## 会话摘要层（2026-07-02 起）

「那天我们聊了什么」这个层次以前是空的（原文太碎、提取记忆太干）。现在：

- **`session_digests` 表**：每会话每天一行（UNIQUE 约束），content 为 2-4 句第一人称摘要 + BGE-M3 embedding
- **生成**：Edge Function `session_digest`，cron 每天北京时间 04:30 跑。扫最近 3 天（今天除外），每个「当日消息 ≥ 6 条且没有摘要行」的会话：当天对话（每条截 200 字、总长超 1 万字取头 7000 + 尾 3000）→ LLM 写摘要 → 保存正文。向量另行生成，失败时下次仅重试缺失的向量
- **摘要模型链**：优先**沿用自动记忆提取的模型**（`user_settings.memory_extract_model`，走服务端 `OPENROUTER_API_KEY`）；OpenRouter 失败/没配时降级 SiliconFlow `Qwen/Qwen2.5-14B-Instruct`（7B 实测掉字，弃用）。**嵌入始终是 SiliconFlow BGE-M3，不能换**——全库向量空间必须一致
- **回填**：手动 POST `{"days": N}`（1-30）可补历史
- **检索**：混合检索 RPC 第 7 个源 `session_digest`（类别显示「对话摘要」，时间用 digest_date 参与时间近度加分）；`search_memory` 的 `table` 参数可传 `session_digest` 限定只搜摘要

## 每条消息的健康注入（原"每日状态"）

`[TA 今日状态]` 从"每天第一条"改为**每条用户消息都带**：30 分钟 TTL 模块缓存（`healthSnapCache`），过期才真正打 Supabase + 触发 Health Connect 同步；**库里没数据时明确注入「暂无数据」**而不是静默消失。`fetchHealthSnapshot` 会跳过当天的空壳行、用最新有数据的一行（旧日期标注 `（YYYY-MM-DD 记录）`）。

## 核心记忆生命周期：锁定 → 常驻 → 自管理 → 归档

记忆库会越攒越杂（旧的 / 导入的 / 没用的），所以**不是全部喂给 AI**，而是分层：

- **🔒 锁定 = 常驻注入**：在记忆库给一条记忆加锁，它就被拼进 system prompt 的**缓存前缀**（`buildMemorySystemSection`，按 id 排序保证逐字节稳定 → 进 Anthropic 缓存；只在锁/解锁/改时下一条冷写一次）。**只有锁定的常驻**，AI 每次都"知道"；未锁定的不注入，留作可搜索归档。
- **Claude 自管理**：四个工具让 AI 按需整理（见 [tools.md](tools.md)）——`manage_memory`（lock / unlock / update / archive）+ `list_memories`（只读通览）+ `garden_memories`（扫近重复对）+ `check_memory_health`（查休眠记忆）。
- **软删除可找回**：archive 不真删，把记忆原子地移进 `memories_archive` 表（AI 不读/不搜/不注入）。锁定的记忆**不会被归档**。用户可在 Supabase 后台看/恢复：RPC `archive_memory(id)` / `restore_memory(archive_id)`。

## 自动记忆提取（参考 Hamster-Nest）

从聊天对话中自动提取长期记忆，无需手动录入。

**自动提取**（轮次触发）：
- 每 **12 轮用户发言**触发一次（按对话分开计数）+ **10 分钟冷却**
- 待确认记忆 **≥ 50 条**时暂停，等用户处理后恢复
- 取当前对话最近 **24 条消息**送给 LLM 分析

**手动提取**（记忆库 → 立即提取）：优先当前对话消息；没打开聊天页时 fallback 从 DB 拉最近 24 条。

**收录流程**

- 明确的长期信息通过去重后可直接收录。已有记忆中的稳定偏好明确变了，系统凭用户原话修订并保留旧内容。
- 拿不准的修订进入「待审核」。周整理提案至少要有两个不同日期的摘要作为依据，也在这里审核。
- 正文先保存。向量生成失败时，后台继续补算。

**设置**（设置页 → ✨ 自动记忆提取）：总开关 / 提取提供商（可和聊天分开走）/ 提取模型（推荐便宜小模型）。

**来源标记**：记忆列表右侧 ✨ 区分自动 vs 手动；来源筛选 chips：全部 / 手动 / ✨自动。锁定的记忆显示 🔒。

## 去重：提取时跨两张表检查

`memory-extract` 在插入前会同时比对：
1. `memory_entries` 中的待确认提案用于避免重复排队。正式内容以当前 `memories` 为准。
2. 近期 `memories` 条目用于近似去重，正式写入前会再查全库的文本重复。

相似度阈值 **0.85 Jaccard**（CJK 用 2-char bigram，Latin 用词级 token）：
- 与 `memory_entries` 重复 → 直接跳过
- 与 `memories` 重复 → **强化原条目**（fire-and-forget `bump_memory_access`），不新建副本

## 访问追踪 + 记忆健康

`memories` 表有 `access_count`（历史被搜索到的次数）和 `last_accessed_at`（上次搜索命中时间戳）：

- **每次 `search_memory` 命中** → fire-and-forget `bump_memory_access(ids)`
- **提取发现重复** → 也触发 `bump_memory_access`（强化而非新建）
- **`check_memory_health` 工具** → 调用 `get_stale_memories(days_inactive, min_days_old, max_count)` RPC，返回长期未被召回的未锁定记忆。Claude 据此决定归档（过时）或保留（仍有效）。锁定的记忆永远不出现在休眠列表里。



## 记忆函数部署

`auto_embed` 接受数据库触发器的共享密钥，以及已登录用户为可读记忆发起的批量补算。数据库触发器从 Vault 读取 `nimbus_project_url` 和 `nimbus_embed_webhook_secret`。Edge Function 用已有的服务身份在数据库内校验 Vault 中的密钥。每个部署只需在 Vault 中保存一份长随机密钥。

配置后先应用 [召回排序迁移](../../supabase/migrations/20261213061632_tune_memory_recall.sql) 和 [记忆写入与向量迁移](../../supabase/migrations/20261213062040_harden_memory_pipeline.sql)，再部署 Edge Functions 和前端。验证时检查新内容是否生成向量，以及摘要保存后在向量服务恢复时是否补齐。已部署的缺失向量定时补算任务继续使用原来的调度。
