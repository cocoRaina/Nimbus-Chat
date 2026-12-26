# Nimbus Chat

> **来源说明与致谢**
>
> Nimbus Chat 是个人维护的二次开发项目，基于串串老师的 Nibble-Chat 修改和扩展。记忆书签、召回记录与可撤销的主题总结参考了琥珀之心（Amber Heart）的功能设计。感谢原作者公开分享项目与实现思路。上游代码及第三方素材的许可依各自项目的条款。 [Nibble-Chat](https://github.com/chuan-101/Nibble-Chat) · [琥珀之心](https://github.com/lixiaomeng-eng/amber-heart-memory) · [第三方素材说明](THIRD_PARTY_NOTICES.md)
>
> 首页天气使用 Bas Milius 的 Meteocons 线稿 SVG（MIT）。选用的图标随 Nimbus 打包，天气数据继续由和风天气或 Open-Meteo 提供。 [Meteocons](https://github.com/basmilius/meteocons) · [许可证](THIRD_PARTY_NOTICES.md#meteocons-weather-icons)

自托管的私人 AI 陪伴 App —— 一个能记住你、写日记、主动给你发消息的 Claude。

**聊天和记忆等云端数据保存在你自己的 Supabase，部分设备配置和个性化资源保存在本地。项目需要自建后端。**

- 前端：React + Vite → **GitHub Pages PWA** + **Android APK**（Capacitor）
- 后端：你自己的 **Supabase**（数据库 + Auth + Edge Functions）
- LLM：**OpenRouter**  + **任意中转站** ，设置页一键切换

> 📦 安装教程（含 Supabase 配置）：[百度网盘](https://pan.baidu.com/s/1xv6jAOLd2fLeOwE8pPdohw?pwd=vyfr) 提取码：`vyfr`

---

## Blue Hour 界面

- **Home** 提供四列小组件桌面，支持自定义布局、壁纸、头像和纪念日。天气卡按天气代码区分晴夜、阴天、阵雨、雷雨、雾和雪等，开启减少动态效果时使用静态图标。
- **Chat** 打开最近会话，支持流式回复、折叠思考、工具卡片和可保存的文件附件。
- **Life** 从日常、收藏、回忆三个分组进入 Memo、打卡、健康、朋友圈、相册、玩具库、随笔、记忆库、日记、交接信和时间轴。右上角齿轮打开设置。
- **开屏动画** 在 Android APK 和独立窗口运行的 PWA 中，从默认首页冷启动时播放。画面随屏幕适配，约 1.8 秒后淡入实际页面。

**VPS 维护**在 **Life → 设置 → 服务与诊断**。配置 HTTPS 地址后可检查服务与端口。如果 VPS 的 HTTPS 入口仍可访问，可在确认后尝试恢复 Nimbus API 或在配置检查通过后重载 Nginx。

---

## 📚 专题文档

[按任务找代码](AGENTS.md) · [UI 地图](docs/ui-map.md) · [聊天与 VPS 代码导读](docs/chat-architecture.md) · [后台文字回复配置与验收](docs/background-chat.md)。默认前台回复，开启后台后，等最新消息显示双勾再退出。

长篇内容都拆到 `docs/` 下，README 只留功能清单和使用说明：

- [**Prompt Caching 入门（给所有人）**](docs/guides/prompt-caching.md) — 不依赖本项目的通用教程，可直接分享：原理、挑中转、两要件、怎么验证、踩坑
- [**Prompt Caching 指南（实现 / 内部）**](docs/caching.md) — 缓存原理、各家中转对比、怎么配（金瓜瓜等）、怎么验证命中、块布局铁律、图片转文字、踩坑 FAQ
- [**AI 长期记忆系统入门（给所有人）**](docs/guides/memory-system.md) — 通用教程，可直接分享：为什么 Claude 失忆、常驻注入 vs 按需搜索、向量检索、RRF 混合检索、记忆生命周期、去重、访问追踪、AI 自管理、最小实现代码
- [**记忆系统（实现 / 内部）**](docs/features/memory.md) — 页面入口、语义召回、自动收录与待审核、日周摘要和部署
- [**情绪系统（沈暮的贪嗔痴念 + 生理体征）**](docs/features/mood-system.md) — 四相动力学（衰减/饥饿）、`<<MOOD>>` 自评 + 三层鲁棒解析、先衰减再加增量、护缓存（规则进 system / 旁白冻进消息 meta）、持久化、只读浮层面板（含心率/体温/和弦色）、成本
- [**改动记录 & Debug 日志**](docs/changelog.md) — 按日期的改动 + 踩过的坑和修法

---

## 🚀 快速开始

### 1. 创建 Supabase 项目

[supabase.com](https://supabase.com) 新建项目 → SQL Editor 执行 `supabase/init.sql` → 检查扩展 `vector`、`pg_trgm`、`pg_net`、`pg_cron`。根据已有数据库版本应用尚未执行的增量迁移。书签表和主题总结由 [记忆库迁移](supabase/migrations/20261211120000_memory_workspace.sql) 创建。跨设备使用 Memo 前需要应用 [Memo 迁移](supabase/migrations/20261212154458_memo_items.sql)。新版记忆函数的数据库迁移和 Vault 配置见 [记忆函数部署](docs/features/memory.md#记忆函数部署)。

**按个人单账号部署。** 建立自己的账号后，在 Supabase Auth 关闭新用户注册和匿名登录。记忆、日记、交接信和时间轴的现有策略允许已认证账号访问全表。开放给其他账号之前，应先完成数据隔离和权限检查。详见下文 [Supabase 项目要求](#supabase-项目要求)。

### 2. 部署 Web 版与 Edge Functions

Fork 后，在 GitHub 的 **Settings → Pages** 选择 **GitHub Actions**，然后添加 Actions secrets：

| 用途 | Secrets |
| --- | --- |
| Web 与 APK 构建 | `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY` |
| Edge Functions 部署 | `SUPABASE_ACCESS_TOKEN`、`SUPABASE_PROJECT_REF` |

推送 `main` 会触发 Pages 构建。Edge Functions 工作流按变更部署函数，首次部署需确认项目所需函数已发布。数据库迁移需要单独应用。详见下方 [部署](#部署)。

### 3. 构建 APK（可选）

配置签名 secrets 后，推送 `main` 更新滚动预发行版，推送 `v*` 标签生成版本发行版。使用 Android 客户端可从 [滚动发行页](https://github.com/cocoRaina/Nimbus-Chat/releases/tag/latest) 下载 `nimbus-chat-latest.apk`。使用相同应用 ID 和签名的正式包可直接覆盖安装。

## 💻 本地开发

**前提**：Node 20（Pages）/ Node 22（APK），JDK 21 + Android SDK API 36（APK）

在项目根目录创建 `.env.local`，填写 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`。

```bash
npm ci
npm run dev            # Vite dev server
npm run build          # TypeScript 检查与 Vite 生产构建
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
- **自定义中转站**支持 OpenAI、Anthropic 和 Gemini 三种 API 格式。中转站需支持选定的协议和模型。
- 设置 → 聊天 → 模型与 API 切换；可存多套中转「预设」一键切换
- 压缩 summarizer 可独立选 provider（聊天走中转，摘要走 OR 免费模型）

### 🧠 记忆策略

| 机制 | 在聊天中怎么用 |
| --- | --- |
| 核心记忆 | 在记忆库点「设为核心」。锁定条目进入系统提示词的缓存前缀，适合长期偏好、重要约定和稳定的关系信息。 |
| 普通记忆 | 自动召回优先看语义，按压缩后实际发送的上下文去重，最多带 3 条。小机主动搜索时还可以用关键词、日期和标签。 |
| 自动提取 | 开启后通常每 12 次用户发言尝试提取，间隔至少 10 分钟。明确的长期信息直接收录，需要核对的修订和周整理提案进入「待审核」。 |
| 每日摘要与会话压缩 | 每日摘要按日期记录会话内容。会话压缩把较旧的对话浓缩后带入上下文，近期消息继续保留原文。 |

从 **Life → 记忆库** 可以查看和编辑条目、恢复归档、查看摘要及每轮召回。长按聊天消息选「留个记忆书签」，就能保存原话入口。模型支持工具调用时，小机也能用 `memory_bookmark` 收藏当前会话最近一条有正文的用户消息，或查看近期书签。按主题整理时，可以选多条记忆写成主题总结，保留来源并支持撤销。

记忆库的**书签、召回记录和可撤销的主题总结**参考了 [琥珀之心（Amber Heart）](https://github.com/lixiaomeng-eng/amber-heart-memory) 的功能设计。页面和现行规则见 [记忆系统说明](docs/features/memory.md)。界面改版记录见 [Nimbus 记忆库改版提交](https://github.com/cocoRaina/Nimbus-Chat/commit/7ade7f5)。

### 🛠️ 工具调用

**App 侧工具**：读取（搜记忆 / 交接信 / 网页 / 通览记忆 list_memories / **get_health_status** 随时查健康+经期 / **search_stickers** 按关键词搜 Supabase 表情包库 / **search_chat_history** 逐字搜聊天原文）、写入（记忆 / 日记 / 交接信 / 时间轴 / 经期 / 健康）、**删经期**（delete_period：记错/重复了按开始日期 ±3 天删掉重记）、**随笔本**（write_essay 自己写随笔 / read_essays 回看旧作 / set_essay_lock 自己给随笔本设四位码——它自己的房间，见「随笔本」功能）、**4o 存档**（search_4o_archive：关键词翻她和上一任 AI（ChatGPT-4o，2024-12～2026-01）的 92 段旧对话，已搬进主库 `archive_4o`）、记忆管理（manage_memory：锁定/解锁/修正/归档 + garden_memories：向量扫描近重复对 + check_memory_health：休眠记忆健康检查）、计算调度（代码沙盒 / 主动消息 / **schedule_call** 定时打电话 / 设备状态）、**音乐媒体**（play_music 网易云搜歌放歌 / control_media 暂停换歌 / get_now_playing 读当前在放什么，APK 限定）、**相册管理**（save_to_album / browse_album / list_photos / tidy_images 清理旧图释放空间）、**玩具收藏**（save_toy 保存 HTML 小玩具到 🧸 玩具库）、**朋友圈**（post_moment / browse_moments / reply_moment）。

**VPS 工具**：通过自建 VPS（Express API + pm2）为 Claude 提供服务器级能力——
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

聊天里显示为可折叠工具卡片。小机可以用 `manage_checklist` 读写 Memo，用 `write_chat_file` 生成可保存的文本文件。
→ 详见 [docs/features/tools.md](docs/features/tools.md)

### 💰 Prompt Caching 与会话压缩

- **Anthropic Prompt Caching**：在 Anthropic 兼容的 Claude 请求中，Nimbus 给工具定义、固定系统提示词和可复用的历史消息设置 `cache_control`。通过返回的 `cache_creation_input_tokens` 和 `cache_read_input_tokens` 判断写入与命中。体验受模型、上游和中转透传影响。
- **中转兼容**：聊天设置里的「模拟 Claude Code 请求头」默认关闭，用于支持该行为的 Anthropic 中转，在 Android APK 的原生请求路径生效。中转是否命中仍以返回的用量为准。
- **会话压缩**：把较旧的对话整理进摘要，近期消息保留原文，可独立配置摘要模型。入口在 **Life → 记忆库 → 摘要 → 会话压缩**。

[缓存入门](docs/guides/prompt-caching.md) · [缓存实现](docs/caching.md)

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

### 🔔 主动消息与通知

小机可以用 `schedule_proactive_message` 预约消息，也可以在配置了自主唤醒后，由服务端生成主动消息。预约消息由 `proactive_dispatch` 到点写入聊天记录。

- **Android APK**：使用本地通知，后台可通过 WorkManager 轮询 `proactive_peek` 检查服务端新消息。配置间隔为 15 分钟，实际执行由系统调度。锁屏、后台限制、强制停止和安卓兼容容器都会影响到达时间。
- **Web / PWA**：支持 Web Push 的浏览器可在 **设置 → 服务与诊断** 配置 VPS 后订阅通知。能否送达取决于浏览器权限、推送服务和 VPS 配置。

### 🎵 网易云放歌 + 媒体控制（APK 限定）
Claude 能给你**放指定的歌**：`play_music` 走 `netease_search` Edge Function 服务端搜网易云（绕 WebView CORS），用 `orpheus://song/{id}/?autoplay=1` deep link 直接拉起网易云并自动播放首条结果；`control_media` 控制当前播放（暂停/继续/上一首/下一首，任意 App 都生效）；`get_now_playing` 读**现在在放什么歌**（歌名/歌手/专辑/进度）。后两个在开了**通知使用权**时走 `MediaSessionManager`/`MediaController` 精准控制 + 读元数据；`control_media` 没权限时降级广播媒体键仍可用。需手机已装并登录网易云。
→ 详见 [docs/features/tools.md](docs/features/tools.md)

### 🫀 健康同步（Health Connect → health_data）
自动从手机健康数据拉近三天的步数 / 睡眠（含深/浅/REM 分段）/ 心率 / 静息心率 / 血氧，写进 `health_data` 给 Claude。仅 APK，走 `@capgo/capacitor-health`（read-only）。睡眠分段来自每个 session 的 `stages[]` 数组，而非父 session 的 `sleepState`。
→ 详见 [docs/features/health-sync.md](docs/features/health-sync.md)

### 🏠 首页小组件

在 **设置 → 外观** 可换壁纸、编辑首页组件和纪念日。首页支持多页布局和不同大小的小组件。
→ 详见 [docs/features/widgets.md](docs/features/widgets.md)

### 💗 每日心情（双向）
你和沈暮各记一条**当天心情**、彼此都看得到：Moments 页 **Mood** tab 上编辑、按天成表（每天 Claude 一行 + Wren 一行，纯文字无 emoji）。数据在 `daily_moods` 表（每 `user_id/mood_date/author` 一行 upsert）；你写的走 `upsertMyMood`，沈暮那条由 `autonomous_wake` 醒来时 service role 写、且它醒来能读到你今天写的心情。首页「今日心情」卡直读 `autonomous_state.mood`（当天新鲜度校验）。

### 📱 桌面小组件 + Clawd 螃蟹桌宠（Android 主屏，APK 限定）
真正放手机桌面上的 AppWidget（不开 App 也能看）：经期卡、emoji 桌宠、以及主打的 **2×1~4×2 组合卡**（左 日期+经期，右**会动的 Clawd 螃蟹**：按相位/时段切 6 种状态动画，戳一下随机播 24 个动画之一，点左侧开 App）。实现走 RemoteViews + `ViewFlipper` 帧循环（无需 GIF 解码）；螃蟹帧抽自 [clawd-tank](https://github.com/marciogranzotto/clawd-tank)（MIT，署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)），放独立资源目录 `res-crab/`。

### 💬 聊天界面

底部 **Chat** 默认打开最近会话，聊天抽屉可切换到其他会话。支持流式回复、双侧头像、分组时间戳、长按菜单、图片和表情。思考和工具调用按实际顺序显示，可折叠查看。长按文字可以收藏书签，附带召回记录的消息可以查看该轮相关记忆。
→ 详见 [聊天 UI](docs/features/chat-ui.md)

### 聊天文件与 Memo

- 在聊天输入栏选择 **＋ → 文件**，可发送 UTF-8 文本文件，例如 TXT、Markdown、CSV、JSON 和源代码。每条消息最多 3 个，每个最多 24 KB。文件卡片单独成组，和文字气泡分开。也可以让小机生成文本文件，再从卡片上保存。
- **Life → 日常 → Memo** 打开备忘录。待办始终排在已完成事项上方，勾选可完成，取消勾选可重新打开。登录后，你和小机共享 Supabase 上的同一份清单。旧版存在当前设备上的同账号待办会在新版首次使用时导入。

### 🎤 语音消息（双向）
- **你发语音**：输入栏左侧 🔊 切语音模式 → 按住说话 → 松手直发。SiliconFlow SenseVoiceSmall 转录（复用向量 key，免费）→ 转录文字发给 AI，情绪写入 attachment.emotion。消息气泡有「转文字」按钮按需展开。
- **AI 发语音**：AI 用 `[voice]…[/voice]` 包起来的内容渲染成微信式语音条（点播才合成、可转文字、未配置时降级为文字）。两家供应商二选一：**MiniMax**（中文最稳）或 **ElevenLabs v3**（最拟真，支持 `[laughs]`/`[sighs]` 等语气标签）。配置走原生存储（Capacitor Preferences），不受 localStorage 配额影响。
- **情绪传达**：SenseVoice 情绪标签（HAPPY / SAD / ANGRY / LAUGHTER / CRY…）以括号文字追加到消息内容（`（语气：难过）`），让沈暮自然感知语气；**不影响贪嗔痴念面板数值**（面板由 AI 自评 `<<MOOD>>` 驱动）。NEUTRAL / Unknown_Emo 不附加标签。
- **语音模型库**：在 **设置 → 语音与通话** 中刷新 ElevenLabs 模型列表，或手动填模型 ID。MiniMax 可从内置列表选择。
→ 详见 [docs/features/voice-tts.md](docs/features/voice-tts.md)

### 📞 语音通话（callhome）
AI 可以主动给你打电话（`[call:理由]` → 全屏响铃 90s），没接到会留 `[voice]` 语音留言；接通后按住说话或切 🎙 免提（VAD 自动收音），TA 的回复自动 TTS 播报；TA 想挂时（`[hangup]`）有 18s 停留窗口，开口就能留住；勿扰用说的就能切（`[dnd:on/off]`）；沉默 5 小时以上 TA 还会自己拨过来（服务端升级拨号，每天最多一次、只在 12-23 点）。协议参考 [Cheiineeey/callhome](https://github.com/Cheiineeey/callhome)。
→ 详见 [docs/features/voice-call.md](docs/features/voice-call.md)

### 🧸 Artifact 小玩具
小机会写代码哄你：聊天里用 ```html 输出的自包含页面直接渲染成**能玩的互动小玩具**（沙箱 iframe，可全屏）——小游戏、贺卡动画、倒计时、抽签转盘，想哄你开心时它自己就会做。零配置零成本，安全跑在无数据访问的沙箱里。喜欢的长按「收进**玩具库**」（Life → 玩具库）永久保存、随时翻出来玩。
→ 详见 [docs/features/artifacts.md](docs/features/artifacts.md)

### 😊 表情回应（Telegram 式 React）
双向 emoji 回应：长按对方气泡 → 选一个 emoji 贴上去（角标形式，不占一条消息）。AI 也能贴——在回复里写 `[react:😊]` 就会把 emoji 挂到用户最新那条消息的角上。用户贴的回应会以 `[react:emoji] 「摘录」` 格式传给 AI，AI 轻轻接住就好（不用长篇回应）。数据存 `reactions` 表，每条消息最多一个 react。
→ 实现见 `src/storage/reactions.ts` + `ChatPage.tsx`

### 🧷 表情包 + 连发
- **连发**：像 IM 一样一口气发好几条（文字、表情包都行），停顿 2.5 秒没新动作后 AI 才一次性把这一批一起回（`queueUserMessage` debounce）。**正在输入框打字也算"动作"**，会把定时器推后，所以打下一条时 AI 不会抢答。
- **表情包**：你和 AI 共用一套贴纸，用 `[sticker:名字]` 引用。输入栏 🧷 按钮打开 **LINE 风格表情面板**（分 tab：「我的」= 本地导入，其余 tab = Supabase 远端表情包合集），4 列网格可滚动，导入/发送/删除。AI 用 `search_stickers` 工具按关键词搜库（不靠预注入的名字列表，避免系统 prompt 臃肿），找到名字后写 `[sticker:名字]` 自然发出。**导入时可点「🪄 小机自动命名」让它逐张看图起名 + 写视觉描述**（走当前渠道视觉，按钮触发不自动；旧表情有「一键补描述」），`search_stickers` 连描述一起搜 → 它按情绪短语和「图里画的啥」双重命中，不再靠名字瞎猜。详见 [docs/features/chat-ui.md](docs/features/chat-ui.md)
- **附件面板**通过输入栏的 `+` 打开，提供「拍照」「从相册」「文件」三个线稿入口。Android APK 的相机和相册使用原生选择器。

---

## ⚙️ 设置与页面入口

**Life → 设置**打开 Profile。顶部可更换你和沈暮的头像，下面是六类设置。点进分类即可编辑：

| 分类 | 内容 |
| --- | --- |
| 外观 | 首页壁纸、布局、纪念日、天气配置 |
| 聊天 | 供应商与 API、模型库、生成与思考 |
| 语音与通话 | 语音条、供应商、语音模型、通话与勿扰 |
| 小机 | 人设、主页与朋友圈文案、自主唤醒 |
| 数据 | 导出选中的数据模块，支持 Markdown、JSON 和 TXT |
| 服务与诊断 | VPS、通知和服务维护，另有用量与诊断、Console 入口 |

**记忆库**默认打开概览，右上角侧栏切换全部记忆、待审核、书签、摘要和召回。已归档和自动记忆提取从概览进入。**摘要**页可切换每日摘要与会话压缩。会话压缩按会话折叠，齿轮进入压缩配置。**召回**按时间显示相关记忆，可返回原消息。

### 前端代码入口

| 文件 | 用途 |
| --- | --- |
| [src/styles/ui.css](src/styles/ui.css) | Blue Hour 色板、字体、圆角和尺寸变量 |
| [src/styles/blueHour.css](src/styles/blueHour.css) | 共享卡片、列表行和主导航样式 |
| [src/components/DirectoryRow.tsx](src/components/DirectoryRow.tsx) | Life、设置和记忆侧栏通用入口 |
| [src/navigation.tsx](src/navigation.tsx) | 底部导航、返回事件与滚动位置恢复 |
| [src/pages/SettingsPage.tsx](src/pages/SettingsPage.tsx) | 分类设置与旧设置链接 |
| [src/pages/settings/](src/pages/settings/) | 语音、天气、VPS 与通知、自主唤醒的表单和保存逻辑 |
| [src/pages/MemoryReadingViews.tsx](src/pages/MemoryReadingViews.tsx) | 书签、摘要、召回与归档 |
| [src/pages/memory/](src/pages/memory/) | 日记、交接信、时间轴和共用刷新按钮 |

---

## 开发与维护交接

聊天请求、流式回复、工具调用和消息保存集中在 [`src/chat/`](src/chat/)。Chat 标签直接打开最近会话。回到前台时合并页面与原生生命周期的刷新事件，并保留 8 秒流式防空转检查。

这节记录各功能从哪里进入、依赖哪个运行环境，以及提交前怎样复核。当前发布版本以 Git 提交和对应工作流为准。历史决策和问题修复见 [改动记录](docs/changelog.md)。

### 按问题找代码

| 要处理的问题 | 先看这里 | 验证要点 |
| --- | --- | --- |
| 导航、返回、页面层级 | [App 路由](src/App.tsx)、[navigation.tsx](src/navigation.tsx) | 从 Home、Chat、Life 的实际入口进入。检查页面返回、Android 返回键、弹窗和抽屉优先关闭，以及返回后的滚动位置。 |
| 首页小组件与壁纸 | [HomePage](src/pages/HomePage.tsx)、[homeLayout](src/storage/homeLayout.ts) | 检查用户已有布局和旧配置读取。小组件位置与设置走本地存储，图片优先使用 IndexedDB。用带自定义图片的旧配置复查。 |
| 设置样式和表单 | [Profile 与 Life](src/pages/BlueHourPages.tsx)、[SettingsPage](src/pages/SettingsPage.tsx)、[拆出的表单](src/pages/settings/) | 分类页打开即可编辑。检查保存后离开、重进、刷新能否读回。语音、天气、服务、自主唤醒各有自己的表单文件。 |
| 聊天、思考与工具 | [ChatPage](src/pages/ChatPage.tsx)、[发送流程](src/chat/useChatSend.ts)、[气泡与回执](src/pages/ChatMessageRow.tsx)、[工具定义](src/tools/definitions.ts) | 检查已保存历史、流式回复、思考折叠、工具卡片、停止和重试。UI 改动时重点复核请求结构及工具结果回传。 |
| 缓存、模型和 API | [Anthropic 传输](src/api/anthropic.ts)、[供应商配置](src/storage/apiProvider.ts)、[缓存实现](docs/caching.md) | 记录实际渠道、API 格式、模型和请求前缀。用同一前缀的两轮请求检查缓存创建和读取字段。APK 与浏览器的请求头能力不同。 |
| 记忆、摘要与书签 | [记忆库页面](src/pages/MemoryVaultPage.tsx)、[读取视图](src/pages/MemoryReadingViews.tsx)、[自动召回](src/storage/memoryRecall.ts)、[记忆实现](docs/features/memory.md) | 验证明确事实直接入库、含糊修订进入待审核，以及核心记忆注入、书签跳回原消息、每日摘要和会话压缩。涉及表或 RPC 时检查目标项目的迁移状态。 |
| 语音与通话 | [VoiceSettings](src/pages/settings/VoiceSettings.tsx)、[TTS 配置](src/storage/ttsConfig.ts)、[TTS 函数](supabase/functions/tts/index.ts) | 区分模型列表拉取、语音合成、语音识别和通话。检查供应商配置保存与原生端重启后读回。 |
| 通知与 VPS | [服务设置](src/pages/settings/ServiceSettings.tsx)、[维护页](src/pages/ServiceMaintenancePage.tsx)、[VPS 入口](vps/index.js)、[后台轮询配置](capacitor.config.ts) | 先确认消息是否已写入，再查本地通知、Web Push 或 Android 轮询。记录前台、锁屏、清理后台和强制停止各自的结果。 |

### 数据与配置的边界

- **Supabase** 保存聊天、记忆、书签、摘要、Memo 和用户同步设置。改数据结构时核对基础 schema、增量迁移和目标项目上的 RLS。单账号部署的前提见 [Supabase 项目要求](#supabase-项目要求)。
- **设备本地** 保存供应商凭据、设备偏好、布局和自定义资源。重现问题时记录 Web、PWA 或 APK，别用清空本地数据来替代旧配置兼容性检查。账号登录态和部分原生设置通过 Capacitor Preferences 持久化。 [登录态存储](src/supabase/authStorage.ts) · [语音设置存储](src/storage/ttsConfig.ts)
- **发布目标** 各自独立。Pages 产物、Android APK、Edge Functions、数据库迁移和 VPS 服务可能处于不同版本。排查时逐项确认，不把 Git 已推送当作所有环境都已更新。 [发布流程](#部署)

### 验证与交接记录

代码变更先跑下面两项。UI 变更再用模拟数据检查 360、390、430 px，重点覆盖入口、返回、表单保存与重新读取、键盘遮挡和列表溢出。Android 权限、锁屏通知、兼容容器和后台恢复需要实机复查。

```bash
npm run build
node --test tests/*.cjs tests/*.mjs
```

交给下一位维护者或 AI 时，记录：

1. **目标与范围**：用户想要的结果、涉及页面，以及哪些交互要保留。
2. **当前状态**：分支、提交、工作区未提交改动、关键文件和对应数据源。
3. **验证结果**：实际执行的命令、环境、通过和失败项，以及只能在实机或线上确认的部分。
4. **发布状态**：已推送的提交和对应的 Actions 结果。若涉及数据库或 VPS，再记录实际应用的迁移或服务版本。
5. **待办与复现**：从哪个入口操作、使用什么条件、预期和实际各是什么。示例用模拟数据，日志省略密钥、私聊正文和个人资料。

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
            │           memory_bookmarks, memory_topic_summaries, memo_items,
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
- 基础 schema 在 `supabase/init.sql`
- 增量改动在 `supabase/migrations/*.sql`
- `memories`、`diaries`、`handoff_letters` 和 `timeline` 的基础行级安全策略（RLS）对 `authenticated` 使用 `USING (true) WITH CHECK (true)`。这些策略只区分是否登录。聊天消息、记忆书签和 Memo 按 `user_id` 限制访问。 [基础策略](supabase/init.sql) · [书签策略](supabase/migrations/20261211120000_memory_workspace.sql) · [Memo 策略](supabase/migrations/20261212154458_memo_items.sql)
- Web 客户端使用 publishable key 或旧版 `anon` key。服务端的 `service_role` 或 secret key 只存放在服务端。部署时检查迁移中历史任务的项目地址和公钥是否属于自己的项目。

主要 Edge Functions 与各自用途见下。部署配置以 [supabase/config.toml](supabase/config.toml) 和函数入口为准。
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
- `autonomous_wake` — 自主唤醒的 Edge Function 入口，和 VPS 定时任务共用模型请求及工具协议。唤醒模型默认跟随最近活跃的未归档会话，也跟随客户端同步的渠道和 API 格式。使用中转时，唤醒从服务端配置读取中转地址和密钥，支持 App 使用不同的反向代理地址。固定模型模式可单独选站，API 格式支持自动、Claude 原生、OpenAI 兼容和中转支持的 Gemini 原生。上线顺序为先应用 [自主唤醒设置迁移](supabase/migrations/20261215120508_autonomous_wake_model_and_format.sql) 和 [渠道同步迁移](supabase/migrations/20261216054748_autonomous_wake_chat_route.sql)，再更新 VPS 和 Edge Function，最后更新客户端。
- `proactive_peek` — 后台轮询专用（`verify_jwt=false`，靠 `autonomous_state.peek_secret` 校验，body `{secret, since}`）：返回 `messages` 里 role=assistant & `meta.provider='server'` 且 `created_at>since` 的新消息，给 `@capacitor/background-runner`按系统调度拉取，设备允许时弹通知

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
- 推送 `main`，且函数代码、配置或相关工作流有改动时触发。共享代码及 Supabase 配置变化会扩大部署范围。
- SQL 迁移单独执行。
- Secrets：`SUPABASE_ACCESS_TOKEN`、`SUPABASE_PROJECT_REF`

### VPS 与独立维护服务

Codex Studio 已从 VPS 网关移除。已部署的 VPS 要拉取新版并重启 `nimbus-api`，线上旧接口才会下线。这个变更只涉及 VPS，Android 客户端和 Web 版可以分别更新。

「服务与诊断」继续使用 `/api/maintenance/`。如果此前安装了独立维护服务，更新 VPS 代码时同步更新已安装的 [`nimbus-studio-maintenance.service`](scripts/nimbus-studio-maintenance.service)，执行 `systemctl daemon-reload` 后重启该服务。新版启动入口是 `vps/serviceMaintenance.js`。维护账号可以配置 `NIMBUS_MAINTENANCE_USER_ID`，旧的账号配置仍可识别。如果安装过 Codex Studio 的源码同步定时器，可以停用 `nimbus-studio-source.timer`。

### Android APK (Capacitor)
- push 到 main 或打 `v*` tag 触发 build
- 使用同一应用 ID 和签名密钥时，可按 Android 的升级规则覆盖安装
- CI 验证 keystore：ASCII 密码预检 + `keytool -certreq` 私钥校验
- 产物见 Actions 的 `nimbus-chat-apk` 或 [GitHub Releases](https://github.com/cocoRaina/Nimbus-Chat/releases)。滚动版文件名是 `nimbus-chat-latest.apk`。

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
- `@capacitor/background-runner` — 后台轮询（WorkManager 按系统调度运行 `runners/proactive.js`）
- `@capgo/capacitor-health` — Health Connect 读取
- `@capacitor/haptics` — 震动反馈
- `@capacitor/share` — 长按菜单 → 分享
- `@capacitor/network` — 离线条状态监听
- `@capacitor/camera` 用于 Android 附件面板的「拍照」和「从相册」。
- **自定义 `MediaControl` plugin** — `play_music` 发 `ACTION_VIEW` Intent 拉起网易云 deep link；`control_media` / `get_now_playing` 走媒体会话（有通知使用权时 `MediaController` 精准控制 + 读元数据，无权限时降级 `AudioManager.dispatchMediaKeyEvent`）。配套空壳 `NotificationListenerService`（`NowPlayingListener`）做通知使用权开关
- **自定义 `EnvState` plugin** — 本机读取环境状态注入聊天上下文：铃声（`AudioManager.getRingerMode`）、音频输出 + 蓝牙设备名（`AudioManager.getDevices`，`getProductName` 守卫 API 30+）、网络传输（`ConnectivityManager`，仅 Wi-Fi/流量，不读 SSID）。全同步读取，无后台/无轮询
- `@capacitor/preferences` — Supabase 登录态的原生持久化存储（杀进程不丢 refresh token，见 `src/supabase/authStorage.ts`）

---

## 文件指南

<details><summary>展开文件树（宽 ASCII + 长注释，手机端默认折叠）</summary>

```
vps/                           # VPS 后端服务（Express API + pm2，工具服务端与 MCP 桥接）
│   ├── index.js               # 启动、挂载路由、文件与服务管理。审批见 approvalRoutes.js
│   ├── requestPolicy.js       # 身份校验、风险分级、输出脱敏
│   ├── *Routes.js             # 按功能组织的 Express 路由
│   ├── backgroundChat.js      # 后台聊天 API 和云端写回
│   ├── backgroundChatQueue.js # 后台任务排队、取消与恢复
│   ├── .env.example           # VPS 环境变量模板
│   └── package.json
│
src/
├── App.tsx                    # 应用状态、会话同步、路由装配
├── ChatRoutes.tsx             # 登录保护、最近会话跳转、聊天页参数
├── chat/                      # 发消息、召回、历史组装、流式解析、工具与后台任务
├── tools/
│   └── definitions.ts         # 汇出 schemas/，工具范围和顺序见 registry.ts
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
│   ├── ChatPage.tsx           # 组装聊天页，面板和交互见 chat/
│   ├── ChatMessageRow.tsx     # 气泡、时间分隔、回执与工具卡片
│   ├── SettingsPage.tsx       # 分类设置、模型与 API、压缩与记忆提取配置
│   ├── MemoryVaultPage.tsx    # 记忆库多 tab（记忆/日记/交接信/时间轴/随笔/相册/玩具库，内联编辑 + 分页；随笔=沈暮随笔本，四位码锁）
│   ├── UsagePage.tsx          # 用量统计、API 检测和记忆诊断
│   ├── MyHomePage.tsx         # 我的主页（朋友圈）
│   ├── AssistantHomePage.tsx  # TA 的主页（对镜版，已不挂路由——Moments 合并了双方朋友圈）
│   ├── HomePage.tsx           # 首页小组件桌面与布局编辑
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
│   ├── supabaseSync.ts        # 汇出 chatSync、memorySync、journalSync、momentSync、wellnessSync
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

- **缓存保活** — 定时保活有安静时段，缓存可能在间隔过长、前缀改变或中转切换时失效。命中率和费用以实测用量为准。 [保活实现](docs/caching.md)
- **单账号部署** — 多账号部署前请核对各表的 RLS，见 [Supabase 项目要求](#supabase-项目要求)。
- **iOS** — 通知 / 状态栏 / 硬件返回键都有 Android-only 守卫，未测试 iOS
- **原生 dialog** — 绝大部分已用 `ConfirmDialog` 替换；偶有遗漏页面仍用 `window.confirm`

## 历史 / 想做但暂缓

- 暗黑模式 — 试过，各页面硬编码颜色太分散，做一半撤了
- 端到端加密消息存储
- Anthropic Code Execution 工具（需要 BYOK 直连）
