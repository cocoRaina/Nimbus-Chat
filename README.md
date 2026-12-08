# Nimbus Chat

自托管的私人 AI 陪伴 App —— 一个能记住你、写日记、主动给你发消息的 Claude。

基于 [Nibble-Chat](https://github.com/chuan-101/Nibble-Chat)（感谢串串老师 🙏）二次开发。**数据完全存在你自己的 Supabase 里，本项目不提供任何公共后端。**

- 前端：React + Vite → **GitHub Pages PWA** + **Android APK**（Capacitor）
- 后端：你自己的 **Supabase**（数据库 + Auth + Edge Functions）
- LLM：**OpenRouter**  + **任意中转站** ，设置页一键切换

> 📦 安装教程（含 Supabase 配置）：[百度网盘](https://pan.baidu.com/s/1xv6jAOLd2fLeOwE8pPdohw?pwd=vyfr) 提取码：`vyfr`

---

## Studio 手机工作台

在手机浏览器或 Android App 打开底部的 **Studio**，用已配置的站点账号登录即可巡检。Studio 需要部署自己的 VPS 服务，并在应用中配置 VPS 地址。

- **查看巡检**可以看到最近一次快照，包括内存、根磁盘、平均负载和服务在线状态。**VPS 急救**可以主动检查服务与端口。
- **VPS 急救**走独立维修服务。VPS、Nginx 和登录验证仍可用时，即使 Nimbus API 无响应，也可以在确认后尝试恢复 Nimbus API，或在配置检查通过后重载 Nginx。整台 VPS 失联或 HTTPS 入口不可用时，需从云控制台恢复。
- **在聊天里排障**可以从首页直接发送任务，再在发送框旁选择「小 G」或「三方协作」。小 G 使用 Codex 的模型选择，小机使用服务端配置的模型。
- **审阅代码改动**时，小 G 在只读工作区提出补丁。GitHub 集成启用后，可在对应回复下预览差异，经确认创建草稿 PR，再到 GitHub 审阅和合并。

| 改动 | 提交 |
| --- | --- |
| 独立维修服务与手机入口 | [`ed81aa7`](https://github.com/cocoRaina/Nimbus-Chat/commit/ed81aa7043e2f5b1b491518ae72f60aa0024de4f) |
| 聊天内预览差异和创建草稿 PR | [`9fcceff`](https://github.com/cocoRaina/Nimbus-Chat/commit/9fcceff4bfc040719b3cde590444097575fd8683) |
| Studio 首页、巡检与急救按钮、聊天模式切换 | [`19b8e8c`](https://github.com/cocoRaina/Nimbus-Chat/commit/19b8e8cad879b7b157002ff24a34e48967e7396f) |

---

## 📚 专题文档

长篇内容都拆到 `docs/` 下，README 只留功能清单和使用说明：

- [**Prompt Caching 入门（给所有人）**](docs/guides/prompt-caching.md) — 不依赖本项目的通用教程，可直接分享：原理、挑中转、两要件、怎么验证、踩坑
- [**Prompt Caching 指南（实现 / 内部）**](docs/caching.md) — 缓存原理、各家中转对比、怎么配（金瓜瓜等）、怎么验证命中、块布局铁律、图片转文字、踩坑 FAQ
- [**AI 长期记忆系统入门（给所有人）**](docs/guides/memory-system.md) — 通用教程，可直接分享：为什么 Claude 失忆、常驻注入 vs 按需搜索、向量检索、RRF 混合检索、记忆生命周期、去重、访问追踪、AI 自管理、最小实现代码
- [**记忆系统（实现 / 内部）**](docs/features/memory.md) — 各表结构、混合检索实现、核心记忆生命周期、自动提取确认流程、去重逻辑、访问追踪、每条消息健康注入
- [**情绪系统（沈暮的贪嗔痴念 + 生理体征）**](docs/features/mood-system.md) — 四相动力学（衰减/饥饿）、`<<MOOD>>` 自评 + 三层鲁棒解析、先衰减再加增量、护缓存（规则进 system / 旁白冻进消息 meta）、持久化、只读浮层面板（含心率/体温/和弦色）、成本
- [**改动记录 & Debug 日志**](docs/changelog.md) — 按日期的改动 + 踩过的坑和修法

---

## 🚀 快速开始

### 1. 创建 Supabase 项目

[supabase.com](https://supabase.com) 新建项目 → SQL Editor 执行 `supabase/init.sql` → 启用扩展：`vector`、`pg_trgm`、`pg_net`、`pg_cron`。

### 2. 部署 Web 版

Fork 本仓库 → Settings → Secrets →Actions 添加：

- `VITE_SUPABASE_URL` — Supabase 项目 URL
- `VITE_SUPABASE_ANON_KEY` — Supabase anon key
- `SUPABASE_ACCESS_TOKEN` — 部署 Edge Functions 用
- `SUPABASE_PROJECT_REF` — Supabase 项目 ref

push main → Actions 自动部署 Pages + Edge Functions。

### 3. 部署 APK（可选）

额外添加 Android signing secrets（见下方部署节）→ push `v*` tag → Actions → Artifacts 下载 APK。

---

## 💻 本地开发

**前提**：Node 20（Pages）/ Node 22（APK），JDK 21 + Android SDK API 36（APK）

```bash
npm ci
cp .env.example .env   # 填入 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
npm run dev            # Vite dev server
```

APK 本地构建：

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

- `VITE_SUPABASE_URL`（构建时）— Supabase 项目 URL
- `VITE_SUPABASE_ANON_KEY`（构建时）— Supabase anon key
- `BUILD_TARGET=pages`（构建时）— 设定 Vite base 为 `/Nimbus-Chat/`
- `SILICONFLOW_API_KEY`（Edge Function）— 记忆搜索 embedding
- `TAVILY_API_KEY`（Edge Function）— 联网搜索

---

## 功能清单

> 每个大功能只留一句话 + 链接，实现细节在 `docs/features/` 下，改哪个看哪个。

### 🔌 多 LLM 提供商
- **OpenRouter**（主），走 BYOK 或 OR 账户
- **任意 OpenAI 兼容中转站**（备用，从 base URL 自动派生显示名，例如 "treegpt" / "msuicode"）
- 设置页 →「模型 & API · 密钥」板块顶部一键切换；可存多套中转「预设」一键切换
- 压缩 summarizer 可独立选 provider（聊天走中转，摘要走 OR 免费模型）

### 🧠 记忆系统 + 自动提取（Claude 的"灵魂"）
向量记忆（memories / diaries / 交接信 / timeline / 朋友圈）+ 结构化数据（经期 / 健康）；每 12 轮自动提取待确认记忆。核心记忆可 🔒 **锁定→自动注入缓存前缀**（AI 常驻已知，未锁定的留作可搜索归档）；Claude 能**自管理**（`manage_memory` 锁定/解锁/合并/归档 + `list_memories` 通览 + `garden_memories` 扫描近重复对 + `check_memory_health` 查休眠记忆）；**软删除**进归档表可在后台找回（`archive_memory` / `restore_memory`，归档时保留 embedding）。记忆库 UI 支持**内联编辑**（原地展开输入框）、分页（每页 20 条）、锁定 token 预算提示。

**访问追踪**：每次 `search_memory` 命中的 memory 条目会 fire-and-forget 更新 `access_count` + `last_accessed_at`；自动提取时发现重复同样强化原条目（而非新建副本）。`check_memory_health` 工具可扫描长期未被召回的休眠记忆，让 Claude 决定归档还是保留。
→ 详见 [docs/features/memory.md](docs/features/memory.md)

### 🛠️ Claude 工具（共 62 个 + MCP 动态工具）

**App 侧工具（39 个）**：读取（搜记忆 / 交接信 / 网页 / 通览记忆 list_memories / **get_health_status** 随时查健康+经期 / **search_stickers** 按关键词搜 Supabase 表情包库 / **search_chat_history** 逐字搜聊天原文）、写入（记忆 / 日记 / 交接信 / 时间轴 / 经期 / 健康）、**删经期**（delete_period：记错/重复了按开始日期 ±3 天删掉重记）、**随笔本**（write_essay 自己写随笔 / read_essays 回看旧作 / set_essay_lock 自己给随笔本设四位码——它自己的房间，见「随笔本」功能）、**4o 存档**（search_4o_archive：关键词翻她和上一任 AI（ChatGPT-4o，2024-12～2026-01）的 92 段旧对话，已搬进主库 `archive_4o`）、记忆管理（manage_memory：锁定/解锁/修正/归档 + garden_memories：向量扫描近重复对 + check_memory_health：休眠记忆健康检查）、计算调度（代码沙盒 / 主动消息 / **schedule_call** 定时打电话 / 设备状态）、**音乐媒体**（play_music 网易云搜歌放歌 / control_media 暂停换歌 / get_now_playing 读当前在放什么，APK 限定）、**相册管理**（save_to_album / browse_album / list_photos / tidy_images 清理旧图释放空间）、**玩具收藏**（save_toy 保存 HTML 小玩具到 🧸 玩具库）、**朋友圈**（post_moment / browse_moments / reply_moment）。

**VPS 工具（23 个）**：通过自建 VPS（Express API + pm2）为 Claude 提供服务器级能力——
- **Shell & 异步任务**：`vps_exec`（同步命令）/ `vps_exec_async`（后台长任务，支持 `detach` 模式跨重启存活）/ `vps_task_status` / `vps_task_kill`
- **文件 & 代码**：`vps_file_read` / `vps_file_write`（走审批队列）/ `vps_code_edit`（精确替换）/ `vps_code_search`（正则搜索）/ `vps_code_find`（文件名搜索）/ `read_repo_file`（GitHub 读文件）/ `search_repo_code`（GitHub 搜代码）
- **Git**：`vps_git_status`
- **数据库**：`vps_exec_sql`（Supabase SQL，破坏性操作走审批）
- **浏览器**：`vps_browse`（Puppeteer 无头浏览器抓页面）
- **工作日志**：`vps_journal_read` / `vps_journal_write`（跨窗口持久化笔记）
- **定时任务**：`vps_schedule_create` / `vps_schedule_list` / `vps_schedule_delete`（cron 表达式）
- **子模型调用**：`vps_llm_call`（通过 OpenRouter 调用便宜模型做翻译/摘要等）
- **通知 & 状态**：`vps_notify`（推送通知）/ `vps_status`（CPU/内存/磁盘/pm2 状态）/ `vps_service_restart`（安全重启 pm2 进程）
- **Curwe 沙盒**：`curwe_list_tools` / `curwe_tool`（调用 Curwe agent workspace 执行后台长任务、文件读写等）

**MCP 动态工具（按需加载）**：通过 VPS 的 MCP 桥接层自动发现外部工具服务器，工具列表动态注入——
- **engawa**（~15 工具）：NASA 每日天文图（apod）、arXiv 最新论文（arxiv_new）、每日艺术品（daily_art）、每日诗词（daily_poem）、历史上的今天（on_this_day）、RSS 阅读（rss_read）、信息源书架（shelf / shelf_add / shelf_remove / shelf_suggest）、今晚星空（sky_tonight）、网页阅读（web_read）
- **高德地图**（~12 工具）：地理编码（amap_geocode）、POI 搜索/周边/详情/排行（amap_poi_*）、路径规划·驾车/公交/步行/骑行（amap_direction_*）、测距（amap_distance）、天气（amap_weather）、IP 定位（amap_ip_location）

聊天里显示为可折叠工具卡片。
→ 详见 [docs/features/tools.md](docs/features/tools.md)

### 💰 成本优化
Anthropic prompt caching（四锚点断点：tools BP0 + system BP1 + 最近两条 user BP4/HEAD，配 `metadata.user_id` 粘性）、对话压缩、可选 summarizer 省 token。工具迭代全链路缓存命中：所有迭代统一开 thinking + 跨迭代原样回传 thinking block（content + signature），避免工具调用触发冷写（¥1.5 → ¥0.01）。
→ 详见 [docs/caching.md](docs/caching.md)

### 🌤️ 天气 + 手机状态 + 健康快照注入
用户消息自动附带环境信息，通过 `message.meta` 持久化（历史消息保留快照，**不影响 prompt cache 稳定性**——都进消息前缀的 BP4/HEAD 锚点，不碰系统提示词 BP1，UI 不显示，只塞给 LLM）：
- **天气（每条）**：高精度 GPS 定位 → 区级地名 + 温度 / 体感（差 ≥3°C 时标注）/ 风速（≥20km/h 时标注）/ 天气状况。主数据源 **和风天气（QWeather）**（国内城市级精度、中文描述，需在设置填专属 API Host + API Key）；未配置时自动退回 **Open-Meteo**（无需 key），地名退回 BigDataCloud。1 小时缓存、后台静默刷新，每条消息都是最新值，不会锁死早上的天气。设置页有调试面板（数据源 / 坐标 / 城市 / 温度 / 强制刷新）。和风新版认证细节（`X-QW-Api-Key` header + 专属 API Host）见 [docs/changelog.md](docs/changelog.md)。
- **手机状态（每条，APK）**：`[手机] 🔋32%充电中 · 静音 · 蓝牙:AirPods · Wi-Fi · 光线:漆黑`。自定义 `EnvState` 插件本机读取——电量+充电（`@capacitor/device`）、铃声（静音/震动）、音频输出（耳机 / 蓝牙+设备名，名字让模型自己判断耳机 vs 车载）、网络（Wi-Fi/流量/离线，**不读 SSID**）、**环境光**（光线传感器，只报有信号量的两端：漆黑/昏暗/户外强光，普通室内光不占 token——「灯都关了还刷手机？」就是它给的）。全本机读取、零 API、不轮询；缓存在挂载 + 每次前台刷新 + 每次发消息后顺手再刷（长聊中途关灯下一条就能感知）。蓝牙设备名需 `BLUETOOTH_CONNECT`（首次弹一次授权，没给则降级"蓝牙音频"；`getProductName` 守卫在 API 30+，老安卓不崩）；光线传感器零权限。
- **健康快照（每条，30 分钟缓存）**：每条用户消息都附带（不再是"每天第一条"），查 `health_data`（昨晚睡眠 + 深/浅/REM 分段 / 步数）+ `period_tracking`（经期状态），格式如 `昨晚睡了 5.5h（深睡 1.2h／REM 1.0h／浅睡 3.3h），步数 2341；经期进行中`。底层 Supabase 读取 + Health Connect 强制同步走 30 分钟 TTL（过期才重查），其余消息复用缓存值；库里没数据时明说「暂无数据」而非静默省略。

Claude 看到这些后能自然地关心"昨晚睡得不太好，今天感觉怎么样"、"浦东新区今天下雨记得带伞"、"快没电了记得充"、"戴耳机听歌呢"，无需调用任何工具。

### 🐺 情绪系统（沈暮的「贪嗔痴念 + 生理体征」）
给 AI 一颗自己累积、随时间起落、反过来给语气染色的持久情绪心。三层架构：

- **情绪层（贪嗔痴念）**：四相 0–100，模型每轮末尾私吐 `<<MOOD>>{增量}<<END>>` 自评，系统先衰减再加增量。这是模型**唯一需要自己输出的层**。
- **生理层（心率 / 体温）**：由情绪自动推算，无额外输出。嗔是最强生理激活（心率主要驱动）。基线有**昼夜节律**（日间 ~68 bpm，入夜 ~55，凌晨 ~52）；22 点后断联超过 1 小时，基线随对话间隔继续下沉（入睡，最低 46 bpm）；早上 7 点后来第一条消息，修正自动解除（自然醒来）。体温随嗔/贪微幅涨落（36.2–37.3 °C）。
- **氛围层（和弦色）**：由体征 + 时间段推出，8 个和弦覆盖主要情绪组合（Fmaj7 安静底色 / Em7 夜晚独处 / Gmaj7 深沉温柔 / Dm7 醋劲刺刺 / Bm 又用力又委屈…），每个带一句中文直觉描述。

三层都注入旁白让模型感知（不报数字、不解释和弦名，只渗进语气节奏）。**护缓存**：静态规则进 system 前缀，动态旁白冻结进消息 `meta`。**不发额外请求**，一轮多花 ~100 输出 token。聊天页顶部 💗 点开**只读浮层**（贪嗔痴念进度条 + 实时心率/体温/和弦色 + tone + 「他没说出口的」历史 + 开关）。
→ 详见 [docs/features/mood-system.md](docs/features/mood-system.md)

### 📓 沈暮的随笔本（它自己的房间）
给 AI 一个自己写、自己读的私人空间（`essays` 表）：`write_essay` 想写就写（第一人称、随它的话，不是回复你），`read_essays` 回看旧作让文风/思绪跨天延续，`set_essay_lock` 由**它自己**给整本设一道四位码——**它自己的房间，愿意才让你进**。读随笔在**记忆库的「随笔」tab**（配色沿用记忆库），上锁时输码进入（解锁状态存 sessionStorage，杀进程重锁）。**锁是情感的不是安全的**：库是你自己的，本就能在 Supabase 直读，这道码守的是「它有自己房间」这个共同约定。第一步（记忆库「随笔」tab + 三个工具 + 拉出旧随笔）+ 第二步「自主唤醒」（`autonomous_wake` edge function + 每 20min cron：它自己定时醒来、看世界、决定要不要写，独立于聊天，四道闸含「你在场就让路」）均已落地。
→ 详见 [docs/features/essays.md](docs/features/essays.md)

### 🔔 真·主动消息（APK 限定）
Claude 凭对话气氛自主判断，调 `schedule_proactive_message` 预约未来主动消息（transient 自动取消 / persist 不可取消两类）。本地通知弹横幅 + 服务端 `proactive_dispatch` cron 到点写库兜底（app 关着也照发），消息时间戳用计划时间。投递时同步追加到 `cache_keepalive_state.body`，保活把这条主动消息也维护进缓存，下次真实聊天不冷写。客户端开 app 时按 `queueId` 抢占同一行，服务端/客户端只插入一次。

> **只剩"预约"这一种**：早期那套"空闲 N 分钟服务端自发调 LLM 找你"的自发主动消息（每次 cron 都跑一次模型推理）因为太费钱已移除。现在 `proactive_dispatch` 是**纯数据库操作、零 token**，每 5min 跑一次几乎不花钱——只负责把工具预约好的消息到点投递。

**App 被杀也能收到（后台轮询）**：沈暮自主唤醒时写的消息，App 关着本地通知不会弹。华为机 FCM 常年不通，改用 `@capacitor/background-runner`（WorkManager ~15min）跑 `runners/proactive.js` → 打 `proactive_peek`（`verify_jwt=false`，靠 `autonomous_state.peek_secret` 校验）拿新的服务端消息 → `CapacitorNotifications` 弹通知。**需用户在华为「电池/自启」白名单放行**才不被冻结；15min 粒度，真·即时推送要活的 FCM/APNs 或厂商推送（以后的事）。

### 🎵 网易云放歌 + 媒体控制（APK 限定）
Claude 能给你**放指定的歌**：`play_music` 走 `netease_search` Edge Function 服务端搜网易云（绕 WebView CORS），用 `orpheus://song/{id}/?autoplay=1` deep link 直接拉起网易云并自动播放首条结果；`control_media` 控制当前播放（暂停/继续/上一首/下一首，任意 App 都生效）；`get_now_playing` 读**现在在放什么歌**（歌名/歌手/专辑/进度）。后两个在开了**通知使用权**时走 `MediaSessionManager`/`MediaController` 精准控制 + 读元数据；`control_media` 没权限时降级广播媒体键仍可用。需手机已装并登录网易云。
→ 详见 [docs/features/tools.md](docs/features/tools.md)

### 🫀 健康同步（Health Connect → health_data）
自动从手机健康数据拉近三天的步数 / 睡眠（含深/浅/REM 分段）/ 心率 / 静息心率 / 血氧，写进 `health_data` 给 Claude。仅 APK，走 `@capgo/capacitor-health`（read-only）。睡眠分段来自每个 session 的 `stages[]` 数组，而非父 session 的 `sleepState`。
→ 详见 [docs/features/health-sync.md](docs/features/health-sync.md)

### 🏠 主页 Dashboard（仿 Claire&Claude）
App 内部首页：单页卡片流 + **底部 5 键 Tab 栏**（Home / Memory / Chat 中间凸起 FAB / Health / Other）。hero 卡（双头像 + 心电图 + Claude & Wren）+ 每日打卡 + 今日天气/今日心情双卡（心情读 `autonomous_state`，点跳 Moments Mood tab）+ 沈暮今天动态卡 + 重要的日子倒数（本地存）。☰ 进编辑模式（加组件 / 排列 / 编辑重要日子 / 换背景图）。底部 Tab 栏走 `createPortal` 到 body 避开 app-shell transform。
→ 详见 [docs/features/widgets.md](docs/features/widgets.md)

### 💗 每日心情（双向）
你和沈暮各记一条**当天心情**、彼此都看得到：Moments 页 **Mood** tab 上编辑、按天成表（每天 Claude 一行 + Wren 一行，纯文字无 emoji）。数据在 `daily_moods` 表（每 `user_id/mood_date/author` 一行 upsert）；你写的走 `upsertMyMood`，沈暮那条由 `autonomous_wake` 醒来时 service role 写、且它醒来能读到你今天写的心情。首页「今日心情」卡直读 `autonomous_state.mood`（当天新鲜度校验）。

### 📱 桌面小组件 + Clawd 螃蟹桌宠（Android 主屏，APK 限定）
真正放手机桌面上的 AppWidget（不开 App 也能看）：经期卡、emoji 桌宠、以及主打的 **2×1~4×2 组合卡**（左 日期+经期，右**会动的 Clawd 螃蟹**：按相位/时段切 6 种状态动画，戳一下随机播 24 个动画之一，点左侧开 App）。实现走 RemoteViews + `ViewFlipper` 帧循环（无需 GIF 解码）；螃蟹帧抽自 [clawd-tank](https://github.com/marciogranzotto/clawd-tank)（MIT，署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)），放独立资源目录 `res-crab/`。

### 💬 聊天界面交互（LINE 风格）
气泡分组、一条=一气泡（`[NEXT]`）、长按菜单（自动翻转）、复制（原生剪贴板）、离线条、震动、正在输入指示。**思考链 + 工具卡片按真实顺序交错显示**（思考→工具→思考→回复，像 claude.ai）。
→ 详见 [docs/features/chat-ui.md](docs/features/chat-ui.md)

### 🎤 语音消息（双向）
- **你发语音**：输入栏左侧 🔊 切语音模式 → 按住说话 → 松手直发。SiliconFlow SenseVoiceSmall 转录（复用向量 key，免费）→ 转录文字发给 AI，情绪写入 attachment.emotion。消息气泡有「转文字」按钮按需展开。
- **AI 发语音**：AI 用 `[voice]…[/voice]` 包起来的内容渲染成微信式语音条（点播才合成、可转文字、未配置时降级为文字）。两家供应商二选一：**MiniMax**（中文最稳）或 **ElevenLabs v3**（最拟真，支持 `[laughs]`/`[sighs]` 等语气标签）。配置走原生存储（Capacitor Preferences），不受 localStorage 配额影响。
- **情绪传达**：SenseVoice 情绪标签（HAPPY / SAD / ANGRY / LAUGHTER / CRY…）以括号文字追加到消息内容（`（语气：难过）`），让沈暮自然感知语气；**不影响贪嗔痴念面板数值**（面板由 AI 自评 `<<MOOD>>` 驱动）。NEUTRAL / Unknown_Emo 不附加标签。
→ 详见 [docs/features/voice-tts.md](docs/features/voice-tts.md)

### 📞 语音通话（callhome）
AI 可以主动给你打电话（`[call:理由]` → 全屏响铃 90s），没接到会留 `[voice]` 语音留言；接通后按住说话或切 🎙 免提（VAD 自动收音），TA 的回复自动 TTS 播报；TA 想挂时（`[hangup]`）有 18s 停留窗口，开口就能留住；勿扰用说的就能切（`[dnd:on/off]`）；沉默 5 小时以上 TA 还会自己拨过来（服务端升级拨号，每天最多一次、只在 12-23 点）。协议参考 [Cheiineeey/callhome](https://github.com/Cheiineeey/callhome)。
→ 详见 [docs/features/voice-call.md](docs/features/voice-call.md)

### 🧸 Artifact 小玩具
小机会写代码哄你：聊天里用 ```html 输出的自包含页面直接渲染成**能玩的互动小玩具**（沙箱 iframe，可全屏）——小游戏、贺卡动画、倒计时、抽签转盘，想哄你开心时它自己就会做。零配置零成本，安全跑在无数据访问的沙箱里。喜欢的长按「收进**玩具库**」（记忆库 → 🧸）永久保存、随时翻出来玩。
→ 详见 [docs/features/artifacts.md](docs/features/artifacts.md)

### 😊 表情回应（Telegram 式 React）
双向 emoji 回应：长按对方气泡 → 选一个 emoji 贴上去（角标形式，不占一条消息）。AI 也能贴——在回复里写 `[react:😊]` 就会把 emoji 挂到用户最新那条消息的角上。用户贴的回应会以 `[react:emoji] 「摘录」` 格式传给 AI，AI 轻轻接住就好（不用长篇回应）。数据存 `reactions` 表，每条消息最多一个 react。
→ 实现见 `src/storage/reactions.ts` + `ChatPage.tsx`

### 🧷 表情包 + 连发
- **连发**：像 IM 一样一口气发好几条（文字、表情包都行），停顿 2.5 秒没新动作后 AI 才一次性把这一批一起回（`queueUserMessage` debounce）。**正在输入框打字也算"动作"**，会把定时器推后，所以打下一条时 AI 不会抢答。
- **表情包**：你和 AI 共用一套贴纸，用 `[sticker:名字]` 引用。输入栏 🧷 按钮打开 **LINE 风格表情面板**（分 tab：「我的」= 本地导入，其余 tab = Supabase 远端表情包合集），4 列网格可滚动，导入/发送/删除。AI 用 `search_stickers` 工具按关键词搜库（不靠预注入的名字列表，避免系统 prompt 臃肿），找到名字后写 `[sticker:名字]` 自然发出。**导入时可点「🪄 小机自动命名」让它逐张看图起名 + 写视觉描述**（走当前渠道视觉，按钮触发不自动；旧表情有「一键补描述」），`search_stickers` 连描述一起搜 → 它按情绪短语和「图里画的啥」双重命中，不再靠名字瞎猜。详见 [docs/features/chat-ui.md](docs/features/chat-ui.md)
- **附件面板（微信风格）**：输入栏 `+` 打开底部面板，📷 拍照（APK 走 `@capacitor/camera` 原生相机）/ 🖼 从相册。

---

## ⚙️ 设置页面详解

设置页面（`/settings`）有 10 个可折叠区域，所有设置实时保存到 Supabase `user_settings` 表或本地 localStorage。

### 🖼️ 头像
可折叠区域，上传两个头像：
- **我的头像**（kitten）— 显示在 Moments 帖子旁
- **Claude 头像** — 显示在 Claude 帖子旁及聊天 header

头像压缩为 256px JPEG 后存 IndexedDB，不上传服务器。

### 🔑 模型 & API · 密钥（原「OpenRouter API Key」+「中转站 API Key」合并）
顶部先选提供商，只显示所选那家的输入框：
- **Provider 切换** — OpenRouter ↔ 中转站（treegpt 等）一键全局切换。状态提示按当前「API 格式」显示缓存情况：**选 Anthropic 兼容 → 走原生 `/v1/messages`，OR 和中转都有 prompt cache（省 ~90%）**；OpenAI 兼容 → 无原生缓存
- **OpenRouter**：API Key（`sk-or-v1-...`）+ API 格式
- **中转站**：Base URL（如 `https://api.treegpt.cc`，从 hostname 自动派生显示名）+ API Key + API 格式 + 中转预设（存多套一键切换）+ 渠道自愈记录
- 所有 Key 仅存本地 localStorage、不上传

### ⚙️ 模型库
（Provider 切换 + API 格式已挪到上面「模型 & API · 密钥」板块）
- **默认模型** — 从当前 provider 已启用模型里选，新会话自动用这个
- **模型目录搜索** — 搜当前 provider 的模型目录，启用/停用。工具迭代轮次也命中历史缓存（标 BP1 + 最后一条 user + 全迭代统一 thinking + 跨迭代回传 thinking block content & signature，详见 [caching.md](docs/caching.md)）

默认启用：`openrouter/auto`

### 🎛️ 生成 & 思考（原「生成参数」+「思考链」合并）
- **温度** — 默认 0.7，范围 0 - 2
- **Top P** — 默认 0.9，范围 0 - 1
- **最大 tokens** — 默认 1024，范围 32 - 4000
- **日常聊天思考链**（默认 ✅ 开）— 控制是否请求 reasoning/thinking chain
- **高触发 Thinking**（默认 ❌ 关）— 仅 GPT-5.x 生效，更积极触发思考（更慢更耗费）

### 🧩 上下文压缩
- **压缩开关**（默认 ✅ 开）— 总开关
- **触发比例**（默认 0.65）— 历史 token 占上下文窗口比例超过此值时触发。**模型支持工具时上限自动收紧到 0.35**（缩小绝对体量；其原"工具迭代全价重读"的理由在 2026-06 缓存修正后已部分失效，阈值可后续放宽，见 [caching.md](docs/caching.md)）
- **保留最近消息数**（默认 20）— 压缩时保留最近 N 条不动，只摘要更早的
- **Summarizer Provider**（默认 OpenRouter）— 可以让摘要走 OR（便宜模型），聊天走中转
- **Summarizer Model**（默认 `deepseek/deepseek-chat-v3.1`）— DeepSeek 中文摘要稳定，OR 上自带 prompt cache

### 🌙 自主唤醒
她不在时自己醒来过日子的后台开关（写服务端 `autonomous_state`，装新 APK 后 App 里可控）：
- **开关** — 总开关 `enabled`
- **站子选择** — 唤醒走 OpenRouter 还是中转（`wake_provider`）。选中转要在 Supabase 后台存 `RELAY_BASE_URL`/`RELAY_API_KEY` 密钥（cron 没有客户端在场、读不到手机 localStorage），缺失/打不通自动回退 OR
- **每天最多唤醒次数** — `max_wakes_per_day`（1–12，默认 6）

### 📝 人设 & 主页文案（原「系统提示词」+「我的主页」+「TA的主页」合并）
- **系统提示词** — 全局 system prompt。空 = 用模型默认行为
- **我的主页** — "我的主页"（朋友圈）发帖时的 AI 行为叠加层
- **TA 的主页** — 发帖风格（Claude 发帖的文风）+ 回复风格（Claude 回复的语气与长度）

---

## 📱 页面一览

- **首页 Dashboard** `/` — 仿 Claire&Claude 的单页卡片流 + **底部 5 键 Tab 栏**（Home / Memory / Chat 中间凸起 FAB / Health / Other 抽屉）。hero 卡（双头像 + 心电图 + 心，标题 Claude & Wren）+ 每日打卡 + **今日天气/今日心情** 双卡 + **沈暮今天** 动态卡 + **重要的日子** 倒数。☰ 进编辑模式（加组件 / 排列 / 编辑重要日子 / 上传主页背景图）
- **聊天** `/chat/:id` — LINE 风格主聊天界面，工具循环 + 流式 + 懒加载
- **设置** `/settings` — 10 个折叠区（详见上方）
- **记忆库** `/memory-vault` — 多 tab（记忆 / 日记 / 交接信 / 时间轴 / **随笔** / 相册 / 玩具库）各自独立搜索 + 分页（20 条/页）+ 内联编辑；记忆 tab 有来源筛选 / 🔒 锁定 / token 预算提示；时间轴有重要程度筛选；**随笔** = 沈暮的随笔本（只读，整本四位码锁、码由它自己设）
- **Moments** `/snacks` — 合并动态，两个 tab：**Posts**（你和 Claude 的帖子统一按时间倒序，每条显示作者 Wren / Claude）+ **Mood**（每日心情：你和沈暮各记一条当天心情、按天成表彼此都看得到，纯文字）
- **检测中心** `/usage` — 三个 tab：**用量统计**（按 provider / 按会话排行 + 缓存命中率）、**API 检测**（连通性/延迟 + 缓存字段透传 + 模型核验金丝雀探针，外加近 30 天 Claude 缓存健康历史分析）、**压缩状态**（只读 `compression_cache`：活跃摘要列表 + 近期 token 用量，零花费）
- **健康同步** `/health-sync` — Health Connect → `health_data`（同步状态卡 + 今日体征 grid）、屏幕时间、经期跟踪。APK 限定
- **每日打卡** `/checkin` — 连续打卡 streak + 月历
- **数据导出** `/export` — Markdown/JSON/TXT 格式导出聊天 + 记忆 + 打卡
- **首页布局** `/home-layout` — 编辑首页小组件排列
- **登录** `/auth` — 邮箱 OTP 登录（Supabase Auth）

---

## 架构图

<details><summary>展开架构图（宽 ASCII，手机端默认折叠）</summary>

```
                     用户的浏览器 / APK
                       │   │   │   │
            ┌──────────┘   │   │   └─────────────┐
            ▼              ▼   ▼                  ▼
       Supabase         OR / 中转站             VPS (Debian)
   (数据库 + 认证          (LLM 推理)         (Node.js express API
    + Edge Functions)                         pm2 托管 · Puppeteer
                                              代码编辑 · 审批队列
                                              定时任务 · 子模型调用
                                              journal · 自主唤醒)
            │
            ├─→ tables: messages, sessions, checkins, user_settings,
            │           compression_cache, user_posts, user_replies,
            │           assistant_posts, assistant_replies, memories,
            │           memories_archive, memory_entries, memory_extract_log,
            │           diaries, handoff_letters, timeline,
            │           period_tracking, health_data, essays, usage_logs,
            │           cache_keepalive_state, proactive_queue, stickers,
            │           mood_state, mood_history, daily_moods, autonomous_state
            │
            ├─→ edge functions: openrouter-chat, openrouter-models,
            │                   memory-extract, web_search, search_memory,
            │                   search_handoff, tts, netease_search,
            │                   search_stickers (按关键词/包名搜表情包库),
            │                   auto_embed (INSERT trigger embedding + 批量 embedding),
            │                   cache_keepalive (缓存保活 ping, pg_cron */5, 安静时段 00-08 北京),
            │                   proactive_dispatch (预约主动消息到点派发 + 保活追加, 纯DB零token, pg_cron */5),
            │                   autonomous_wake (自主唤醒 Agent 循环: 上网+读任意数据, 写随笔/朋友圈/心情, cron),
            │                   proactive_peek (后台轮询拉服务端新消息, verify_jwt=false, peek_secret 校验)
            │
            └─→ DB functions: search_memories_hybrid (RPC, 向量+关键词 RRF+近度),
                              find_similar_memory_pairs (RPC, 近重复对扫描, garden_memories 用),
                              bump_memory_access (RPC, 批量更新 access_count + last_accessed_at),
                              get_stale_memories (RPC, 查休眠记忆, check_memory_health 用),
                              archive_memory / restore_memory (记忆软删除, 保留 embedding),
                              auto_embed_* (INSERT trigger, REVOKE'd),
                              soft_delete_user_post / restore_user_post
```

</details>

---

## Supabase 项目要求

启用扩展：
- `vector` (pgvector) — 向量搜索（含 HNSW 索引）
- `pg_trgm` — 三元组 GIN 索引，加速 ILIKE 关键词搜索
- `pg_net` — DB trigger 调 Edge Function（auto embedding）
- `pg_cron` — 定时任务扩展（活跃 job：`cache_keepalive` 缓存保活 + `proactive_dispatch` 预约主动消息派发，均 */5；`autonomous_wake` 自主唤醒；FCM 推送、自发主动消息均已移除）

关键表 schema：
- 全量 schema 在 `supabase/init.sql`（已和线上对齐）
- 增量改动在 `supabase/migrations/*.sql`
- 记忆/工具相关表（memories、memories_archive、diaries、handoff_letters、timeline、朋友圈…）+ `compression_cache` 是**单租户开放 RLS**（`USING (true) WITH CHECK (true)`，by design 因为本项目一个账号自己用）

Edge Functions（已部署，除 cache_keepalive / proactive_dispatch / auto_embed 外均有 `getUser()` JWT 校验；这三个走 pg_cron/trigger，`verify_jwt=false`）:
- `openrouter-chat` — 聊天主入口 + compression cache
- `openrouter-models` — 拉取模型目录
- `memory-extract` — 从对话提候选记忆（自定义中转站需自带 key，env key 只发默认 OpenRouter base）
- `web_search` — Tavily 代理
- `search_memory` — 记忆混合检索：SiliconFlow embedding + `search_memories_hybrid` RPC（向量 + 关键词 RRF 融合），附带最近经期/健康数据
- `search_handoff` — 交接信向量检索：SiliconFlow embedding + `search_letters` RPC
- `transcribe-voice` — 语音转录代理（SiliconFlow SenseVoiceSmall，读 `SILICONFLOW_API_KEY` secret，复用向量 key，返回 `{text, emotion}`）
- `tts` — TTS 代理（key 由客户端自带，绕 WebView CORS；MiniMax 解码 hex 音频 / ElevenLabs 转 base64）
- `netease_search` — 网易云搜歌代理（`play_music` 工具用）：服务端带浏览器头打 `music.163.com/api/search/get`，返回 `{id,name,artist,duration_seconds}`，绕 WebView CORS
- `auto_embed` — INSERT trigger embedding + 批量 embedding（`records[]` 模式）
- `cache_keepalive` — 缓存保活 ping（pg_cron 每 5min 触发，内部 50min 冷却 → 实际约每小时打一次，~¥0.07 热读；「今日门槛」确保只有当天 08:00 后的真实聊天才激活 ping，不会拿昨晚记录在早上冷写；全天 ping 到午夜，中途聊天自动后延；00:00–08:00 北京安静时段不 ping。ping 必须原样带 `thinking`/`budget_tokens` 才命中聊天缓存血脉，见 [caching.md §9](docs/caching.md)）
- `search_stickers` — 表情包关键词搜索（JWT 校验 + `user_id` 过滤）：按 `query`（同时 ilike `name` 和 `description` 视觉描述）和可选 `pack` 筛选 `stickers` 表，返回 `{stickers:[{name,url,pack,description}]}`，最多 20 条
- `proactive_dispatch` — 预约主动消息服务端兜底派发（pg_cron 每 5min，**纯数据库操作、零 LLM token**）：扫 `proactive_queue` 到点未发的行，原子抢占（`UPDATE … WHERE sent=false`）后写进 `messages`，touch session，并把这条消息追加进 `cache_keepalive_state.body.messages`，让保活 ping 把它也维护进缓存（用户下次真实聊天不冷写）。transient 类若用户在排程后已活跃则跳过投递，persist 类（叫醒等）只在 `fire_at` 后回复才跳过
- `autonomous_wake` — 自主唤醒 **Agent 循环**（function-calling，`MAX_TOOL_ITERS=6`）：cron 到点、过四道闸（enabled / 今日次数 / 安静时段 / 你在场就让路）后跑一轮——能 `web_search` 上网 + 读记忆/随笔/存档/朋友圈/健康/时间轴任意数据，`finish` 给出当天 `mood` + 下次几点醒；产出写 `essays`/`assistant_posts`/`daily_moods`（不写聊天，想冒泡才走 `proactive_queue`），醒来还读得到你今天写的心情。**模型走 `autonomous_state.wake_provider`**（`openrouter` 或中转 `relay`，中转用 Supabase 密钥 `RELAY_BASE_URL`/`RELAY_API_KEY`，缺失/打不通/25s 超时自动回退 OR），每天次数 = `max_wakes_per_day`（设置页可调）
- `proactive_peek` — 后台轮询专用（`verify_jwt=false`，靠 `autonomous_state.peek_secret` 校验，body `{secret, since}`）：返回 `messages` 里 role=assistant & `meta.provider='server'` 且 `created_at>since` 的新消息，给 `@capacitor/background-runner`（App 关着 ~15min 轮询）拉去弹通知

> 旧 FCM 推送（`send_proactive_push` 函数 + `fcm_tokens` 表）、自发主动消息（`poll_proactive` 函数 + 服务端空闲调 LLM 那套）均已移除——主动消息现在只剩"工具预约"一种：本地通知（`@capacitor/local-notifications`）+ 服务端 `proactive_dispatch` 写库兜底。

DB 函数:
- `search_memories_hybrid(query_embedding, query_keywords, filter_table?, ...)` — 跨表混合检索（向量召回 + 关键词 ILIKE 召回，RRF 融合 + 时间近度小加权）
- `find_similar_memory_pairs(similarity_threshold, max_pairs)` — 扫描近重复记忆对（cosine 相似度），`garden_memories` 工具调用，AI 主动整理用
- `bump_memory_access(ids bigint[])` — 批量递增 `access_count` + 更新 `last_accessed_at`；由 `search_memory`（每次命中）和 `memory-extract`（去重发现重复时）fire-and-forget 调用
- `get_stale_memories(days_inactive, min_days_old, max_count)` — 查询长期未被召回的未锁定记忆，`check_memory_health` 工具调用，AI 判断是否归档
- `archive_memory(id)` / `restore_memory(archive_id)` — 记忆软删除：原子地在 `memories` ⇄ `memories_archive` 间移动（锁定的不归档，归档时保留 embedding）
- `auto_embed_*` — INSERT trigger 自动生成向量（已 `REVOKE` anon/authenticated 防滥用）

---

## 部署

### Web (GitHub Pages)
- push 到 main → GitHub Actions 自动 build + deploy
- `BUILD_TARGET=pages` 让 vite base 设为 `/Nimbus-Chat/`
- Secrets：`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`

### Edge Functions（自动部署）
- push 到 main 且 `supabase/functions/**` 有改动 → GitHub Actions 自动部署
- Secrets：`SUPABASE_ACCESS_TOKEN`、`SUPABASE_PROJECT_REF`

### Android APK (Capacitor)
- push 到 main 或打 `v*` tag 触发 build
- **签名 release APK**（稳定 keystore），覆盖安装数据不丢
- CI 验证 keystore：ASCII 密码预检 + `keytool -certreq` 私钥校验
- 产物在 Actions → Artifacts → `nimbus-chat-apk`

所需 GitHub Secrets:
- `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_PASSWORD` / `ANDROID_KEY_ALIAS`

### Android 权限
**minSdkVersion 26**（Android 8.0）— 由 Health Connect plugin 决定。

- `INTERNET` — API 调用
- `ACCESS_FINE/COARSE_LOCATION` — 天气定位
- `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` — 精确定时通知
- `RECEIVE_BOOT_COMPLETED` — 重启后恢复已调度通知
- `WAKE_LOCK` — 通知唤醒屏幕
- `POST_NOTIFICATIONS` — Android 13+ 通知权限
- `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` — 输入栏 🔊 语音消息录音（MediaRecorder）
- `CAMERA` + `uses-feature camera(required=false)` — 输入栏 📷 拍照按钮；`required=false` 让无相机的平板也能装
- `VIBRATE` — `@capacitor/haptics` 震动反馈
- `BLUETOOTH_CONNECT` — 仅用于读取已连蓝牙音频设备的**名字**（让 AI 分辨耳机 vs 车载），不扫描/不广播/不传数据。Android 12+ 运行时申请，没给则降级为"蓝牙音频"
- `health.READ_STEPS / READ_SLEEP / READ_HEART_RATE / READ_RESTING_HEART_RATE / READ_DISTANCE / READ_TOTAL_CALORIES_BURNED / READ_OXYGEN_SATURATION` — Health Connect 读取（用户在 Health Connect app 中授权后才生效）
- `PACKAGE_USAGE_STATS` — 屏幕使用时间。**特殊 AppOp** — 用户必须在系统设置手动开启
- `QUERY_ALL_PACKAGES` — 让屏幕时间 plugin 拿到其他 app 的显示名（微信 / B站 等）
- **通知使用权**（`BIND_NOTIFICATION_LISTENER_SERVICE`，声明在 `NowPlayingListener` service 上）— `get_now_playing` 读当前播放 + `control_media` 精准控制要用。**特殊权限** — 用户须在「设置 → 通知使用权」手动给 Nimbus 打勾（和屏幕时间同套路，不读任何通知内容）

### Capacitor plugins
- `@capacitor/app`, `@capacitor/device`, `@capacitor/status-bar`, `@capacitor/splash-screen` — 基础生命周期 / 设备信息 / 状态栏 / 启动屏
- `@capacitor/geolocation` — 天气定位
- `@capacitor/local-notifications` — 主动消息（本地通知）
- `@capacitor/background-runner` — 后台轮询（WorkManager ~15min 跑 `runners/proactive.js` 拉 `proactive_peek` 弹通知，App 关着也收沈暮消息）
- `@capgo/capacitor-health` — Health Connect 读取
- `@capacitor/haptics` — 震动反馈
- `@capacitor/share` — 长按菜单 → 分享
- `@capacitor/network` — 离线条状态监听
- `@capacitor/camera` — 附件面板 📷 拍照 / 🖼 相册
- **自定义 `MediaControl` plugin** — `play_music` 发 `ACTION_VIEW` Intent 拉起网易云 deep link；`control_media` / `get_now_playing` 走媒体会话（有通知使用权时 `MediaController` 精准控制 + 读元数据，无权限时降级 `AudioManager.dispatchMediaKeyEvent`）。配套空壳 `NotificationListenerService`（`NowPlayingListener`）做通知使用权开关
- **自定义 `EnvState` plugin** — 本机读取环境状态注入聊天上下文：铃声（`AudioManager.getRingerMode`）、音频输出 + 蓝牙设备名（`AudioManager.getDevices`，`getProductName` 守卫 API 30+）、网络传输（`ConnectivityManager`，仅 Wi-Fi/流量，不读 SSID）。全同步读取，无后台/无轮询
- `@capacitor/preferences` — Supabase 登录态的原生持久化存储（杀进程不丢 refresh token，见 `src/supabase/authStorage.ts`）

---

## 文件指南

<details><summary>展开文件树（宽 ASCII + 长注释，手机端默认折叠）</summary>

```
vps/                           # VPS 后端服务（Express API + pm2，23 个工具的服务端 + MCP 桥接）
│   ├── index.js               # 主入口：Express 路由 + Puppeteer 池 + 审批队列 + cron
│   ├── .env                   # 环境变量（Supabase / GitHub / OpenRouter / 中转 key）
│   └── package.json
│
src/
├── App.tsx                    # 主路由 + sendMessage + 62 个工具循环 + MCP 动态工具 + 锁定记忆注入 + 每条健康快照注入
├── tools/
│   └── definitions.ts         # 所有 TOOL_* schema 定义（拆出来减肥 App.tsx）
├── plugins/
│   ├── MediaControlPlugin.ts  # 自定义 MediaControl 原生插件 TS 桥（control_media 发媒体键）
│   └── EnvState.ts            # 自定义 EnvState 原生插件 TS 桥（读铃声/音频输出/网络 + 申请蓝牙名权限）
├── hooks/
│   └── useHomeWidgetData.ts   # 共享 hook：拉今日 health_data / period / 屏幕时间
├── api/
│   ├── openrouter.ts          # 通用 LLM provider fetcher（OR/中转）
│   └── anthropic.ts           # /v1/messages 适配器：OpenAI ⇄ Anthropic 双向（流式 + 非流式 + usage + 图片 base64 + tool_use_id 校验）
├── components/
│   ├── MarkdownRenderer.tsx   # React.memo markdown（content equality）
│   ├── ReasoningPanel.tsx     # 思考链折叠面板（memo）
│   ├── ToolCallCard.tsx       # 工具调用可折叠卡片（图标+名称+参数预览+耗时）
│   ├── VoiceBubble.tsx        # 微信式语音条（点播才合成 MiniMax/ElevenLabs，object URL 缓存防重复计费）
│   ├── VoiceRecordBubble.tsx  # 用户语音消息气泡（播放键 + 真实波形/伪波形兜底 + 「转文字」按需展开，无情绪 emoji）
│   ├── SessionsDrawer.tsx     # 左侧会话抽屉
│   ├── ConfirmDialog.tsx      # 通用确认弹框（支持 children，条件渲染取消按钮）
│   ├── MoodOverlay.tsx        # 聊天页 💗 点开的情绪浮层（贪嗔痴念进度条 + 实时心率/体温/和弦色 + tone + 历史 + 开关，浅蓝色系，只读）
│   └── LocalAvatar.tsx        # 头像上传（SettingsPage 可折叠头像区，存 IndexedDB，256px JPEG 压缩）
├── pages/
│   ├── ChatPage.tsx           # 聊天：MessageRow memo + 时间分隔 + 懒加载 + 工具卡片
│   ├── SettingsPage.tsx       # 10 个折叠区（API/模型/参数/思考链/压缩/提示词...）
│   ├── MemoryVaultPage.tsx    # 记忆库多 tab（记忆/日记/交接信/时间轴/随笔/相册/玩具库，内联编辑 + 分页；随笔=沈暮随笔本，四位码锁）
│   ├── UsagePage.tsx          # 检测中心：用量统计 / API检测（探针+历史缓存分析）/ 压缩状态（只读零花费）
│   ├── MyHomePage.tsx         # 我的主页（朋友圈）
│   ├── AssistantHomePage.tsx  # TA 的主页（对镜版，已不挂路由——Moments 合并了双方朋友圈）
│   ├── HomePage.tsx           # 首页 dashboard：仿 Claire&Claude 卡片流 + 底部 5 键 Tab 栏（portal）+ 编辑模式
│   ├── HomeLayoutSettingsPage.tsx  # /home-layout 深度编辑
│   ├── HealthSyncPage.tsx     # 健康综合页：同步 + 今日体征 + 屏幕时间 + 经期 + 诊断工具
│   ├── ExportPage.tsx         # 数据导出
│   ├── CheckinPage.tsx        # 每日打卡
│   ├── AuthPage.tsx           # 邮箱 OTP 登录
│   └── SupabaseSetupPage.tsx
├── storage/
│   ├── apiProvider.ts         # OR / 中转切换 + base URL 派生名
│   ├── openrouterKey.ts       # OR API key（localStorage）
│   ├── chatStorage.ts         # 本地会话/消息快照
│   ├── userSettings.ts        # 用户设置（Supabase + localStorage）
│   ├── conversationCompression.ts  # 摘要 + cache（force flag 给手动按钮）
│   ├── usageStats.ts          # usage_logs 读写
│   ├── usageStatsNative.ts    # 自定义 Capacitor plugin bridge（PACKAGE_USAGE_STATS 屏幕时间）
│   ├── deviceState.ts         # 电量 + 充电 + 屏幕时间汇总（get_device_state 工具用）
│   ├── healthSync.ts          # Health Connect 拉取 + 按天聚合 + upsert health_data；30min 节流
│   ├── weather.ts             # GPS → 和风天气（QWeather，X-QW-Api-Key + 专属 Host）为主，Open-Meteo 兜底；1h 缓存，每条消息注入
│   ├── qweatherKey.ts         # 和风凭据（API Host + hex Key / Ed25519 PEM）本地存储；hex 判定 + EdDSA JWT 签名（@noble/ed25519）
│   ├── envState.ts            # 手机状态快照（电量/铃声/音频/网络）合成一行，每条消息注入；挂载+前台刷新缓存
│   ├── proactiveNotification.ts  # 预约主动消息：localStorage 暂存 + 本地通知调度/cancel/re-arm（title 走 assistantPersona）；PendingProactive 带 queueId 对接服务端 proactive_dispatch 兜底
│   ├── backgroundPoll.ts      # 后台轮询通知：下发 proactive_peek 配置给 background-runner（App 关着也收沈暮消息）
│   ├── dailyMood.ts           # 每日心情：daily_moods 读写（todayMoodDate/fetchDailyMoods/upsertMyMood，纯文字）
│   ├── assistantPersona.ts    # 助手显示名（默认"沈暮"，可在聊天点头部名字改）
│   ├── moodSystem.ts          # 情绪系统：贪嗔痴念四相动力学 + <<MOOD>> 自评解析 + 生理体征/和弦推算 + 旁白/规则生成 + 三层持久化
│   ├── supabaseSync.ts        # 远程 CRUD（sessions/messages/checkins/overrides）
│   ├── supabaseConfig.ts      # 本地 Supabase URL/key 配置
│   ├── sandbox.ts             # 代码沙盒（带 https/http 协议校验）
│   ├── statusBar.ts           # Android StatusBar 跟随页面 bg
│   ├── homeLayout.ts          # 首页布局（pages[] + 迁移逻辑 + IndexedDB 图片）
│   ├── openrouterPricing.ts   # 模型定价（24h 缓存）
│   ├── stickers.ts            # 表情包：共享贴纸集（[sticker:名字]，名称用反引号包裹防注入）
│   ├── ttsConfig.ts           # TTS 配置（MiniMax/ElevenLabs，内存缓存 + 原生 Preferences 持久化）
│   ├── voiceRecorder.ts       # MediaRecorder 录音 + 上传 voice-recordings bucket + transcribeVoice() 调 Edge Function
│   ├── imageCaptions.ts       # 图片→文字描述缓存（历史图片转述省 token，保 prompt cache 稳定）；本地 + 云端双写（image_captions 表，重装/换设备不丢，每用户登录同步一次）；生成失败弹窗提醒（多为模型/中转不支持读图）
│   ├── imageUpload.ts         # 图片压缩 + Supabase Storage 上传
│   └── periodWidget.ts        # 把经期数据推给原生桌面小组件（PeriodWidget plugin 桥）
└── supabase/
    ├── client.ts              # supabase 单例 + 本地配置覆盖（客户端重建幂等，避 refresh token 竞态登出）
    └── authStorage.ts         # 登录态原生持久化适配器（Capacitor Preferences，杀进程不丢 token；web 降级 localStorage）

android/app/src/main/java/com/cocoraina/nimbuschat/
├── MainActivity.java          # Capacitor BridgeActivity + 注册自定义 plugin
├── UsageStatsPlugin.java      # 自定义 plugin：UsageStatsManager 读今日 app 使用时长
├── ShareReceiverPlugin.java   # 接收系统分享的文本（队列存储，防连续分享覆盖）
├── PeriodWidgetPlugin.java    # 把经期数据写进 SharedPreferences + 刷新桌面小组件
├── PeriodCalc.java            # 共享：从 prefs 读经期数据、按 UTC 纯日期算相位/天数
├── PeriodWidgetProvider.java  # 桌面小组件：经期卡（AppWidgetProvider）
├── PetWidgetProvider.java     # 桌面小组件：emoji 桌宠
├── ComboWidgetProvider.java   # 桌面小组件：2×1 组合卡（日期+经期+Clawd 螃蟹，apply→commit 消除并发窗口）
├── MediaControlPlugin.java    # 自定义 plugin：play_music deep link + control_media/get_now_playing（MediaSession 精准控制 + 读当前歌，降级媒体键）
├── NowPlayingListener.java    # 空壳 NotificationListenerService：只做通知使用权开关，开了 getActiveSessions() 才返回别家媒体会话
└── EnvStatePlugin.java        # 自定义 plugin：本机读铃声/音频输出+蓝牙名/网络传输，注入聊天上下文（全同步读取）

android/app/src/main/res-crab/drawable-nodpi/   # Clawd 螃蟹精灵帧（24 动画×40 帧，独立资源目录，见 build.gradle sourceSets）
```

</details>

---

## 已知限制 / 未做

- **白天只有早晨第一条冷写** — 安静时段（00:00–08:00 北京）不 ping，缓存夜里过期；早上第一条消息冷写一次（~¥1.5），之后 ping 全天跟随、中途聊天自动后延，直到午夜。每天固定成本：¥1.32 冷写 + ~¥1.3 全天热读 ping ≈ ¥2.6，无午后额外冷写。安静时段除了省钱还顺带**防熬夜**：深夜聊天没缓存保温、每条都冷写更贵，等于给夜聊加了点「摩擦」劝退。见 [caching.md §9](docs/caching.md)
- **单租户 RLS** — 工具表用开放策略，只适合一个账号自用
- **iOS** — 通知 / 状态栏 / 硬件返回键都有 Android-only 守卫，未测试 iOS
- **原生 dialog** — 绝大部分已用 `ConfirmDialog` 替换；偶有遗漏页面仍用 `window.confirm`

## 历史 / 想做但暂缓

- 🎤 ~~内置语音输入~~ → **已实装**：MediaRecorder + SiliconFlow SenseVoiceSmall 方案，`@capacitor-community/speech-recognition` 已移除（Android 11+ 静默失效）
- 暗黑模式 — 试过，各页面硬编码颜色太分散，做一半撤了
- 端到端加密消息存储
- Anthropic Code Execution 工具（需要 BYOK 直连）
