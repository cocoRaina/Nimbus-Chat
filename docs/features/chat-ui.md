# 聊天界面交互（LINE 风格）

消息由 `src/pages/ChatMessageRow.tsx` 渲染。发送中显示时钟，云端写入成功后显示单勾。VPS 接收的消息按批次编号显示双勾。新追加的消息需要等待自己的回执。失败提示和取消状态单独显示。参见[后台回复](../background-chat.md)。

- **氛围三件套（借鉴 Tidal Echo，`storage/chatFeel.ts`）**：
  - **聊天壁纸**：⚙️ 菜单「🎨 聊天背景」循环切 点阵/暮色/海雾（纯 CSS 渐变、零图片资产，配色全走 app 蓝色系），**默认海雾**，localStorage `nimbus_chat_wallpaper`，走 `.chat-page::before` 同一图层。
  - **消息音效**：WebAudio 现场合成（无 mp3 资产）——发送上滑音 660→920Hz、接收下滑音 880→620Hz，音量 ~0.06。发送在 `persistUserMessage`（手势链里天然解锁 AudioContext），接收在 assistant 落库处、仅前台响。**手机静音/震动自动闭嘴**（蹭 `envSnapshot` 缓存行判断）。⚙️ 菜单可关，localStorage `nimbus_chat_sound`。
  - **发送状态**：仅最新一条真实 user 消息下方——写云端期间显示 SMIL 转动小时钟（秒针 0.7s/分针 2.1s，reduce-motion 静止），Supabase 落库（判据 `id !== clientId`）后**消失**（原设计落库变 ✓✓，用户嫌丑已移除；同步失败会一直停在时钟上=诚实信号）。未登录不显示。
- **TG 式长按菜单**：长按气泡 → 整屏毛玻璃遮罩 + **气泡 DOM 克隆浮起**（scale 1.03 + 大阴影，命令式 `cloneNode` 进 portal）+ 菜单弹入。快捷表情行在菜单顶部。位置翻转逻辑沿用（`useLayoutEffect` 量高度）。
- **「回到最新消息」胶囊**：翻旧消息时来了新消息**不再硬拽回底部**（这是行为变更：贴底 140px 容差内才自动跟随），零高 sticky 锚点浮出毛玻璃胶囊，点了平滑回底；自己发消息永远回底。
- **思考链入口**：`✦ thinking` 星标样式（ReasoningPanel，星星 2.8s 呼吸，无两侧分隔线）。

- **Header**：左 `←` 返回首页、Claude 的圆头像（同步 `/syzygy` 朋友圈头像）、可改名称（默认"哥哥"，✏️ 修改名称写到 localStorage `nimbus_assistant_name`，主动消息通知 title 也跟着用新名字）；右 `⚙️` + `≡`（会话抽屉）
- **`⚙️` 齿轮菜单**：🧠 思考链开关 / 🤖 **模型选择**（per-session override，选默认值=清除 override） / 📦 手动压缩对话 / ✏️ 修改名称。模型选择从输入栏挪到这里，输入栏更清爽
- **正在输入指示器**：流式期间在 header 名称下方副标题显示「正在输入…」+ 三跳动点，不再在消息流尾巴留空气泡
- **输入栏**：单行 `[+] [输入框 pill] [🧷 表情] [➤ 发送 / ■ 停止]`，底部是白色 footer 面板。流式时发送键变红停止。（内置 🎤 语音输入已移除——`@capacitor-community/speech-recognition` 在 Android 11+ 因缺 RecognitionService `<queries>` 静默失效，且和输入法自带语音转文字重复，改用输入法的）
  - **`+` 附件面板（微信风格）**：点开从底部滑上的白色面板（圆角顶 + 拖动把手），两个图标格子 `📷 拍照 / 🖼 从相册`。拍照在 APK 上走 `@capacitor/camera` 原生相机插件（`CameraSource.Camera`，直接拉起系统相机 app）；Web 端降级为 `getUserMedia` 应用内相机模态。相册走 `<input multiple>`。旧的 `<input capture="environment">` 已弃用（新版 Android WebView 会忽略 capture 属性、退化成普通文件选择器）
  - **`🧷` 表情面板（LINE 风格）**：独立按钮（不再藏在 `+` 里），点开 4 列网格、贴纸大图、可上下滚动、右下角虚线「＋导入」格；两个面板互斥（开一个自动关另一个）
- **复制**：长按菜单「复制」走原生 `@capacitor/clipboard`（WebView 的 `navigator.clipboard` 会静默失效），带 navigator 兜底
- **📡 离线条**：`@capacitor/network` 监听网络，断网时在输入栏上方显示黄色「📡 已离线」横条（发送照常排队，网络恢复自动重试）
- **📳 震动反馈**：`@capacitor/haptics` 在长按菜单弹出 / 发送按钮 / 麦克风停止 时触发轻震，体感反馈用
- **气泡分组**：同人 1 分钟内连发紧贴（3px），换人或间隔大拉开（12px）
- **居中时间分隔**：间隔 >5 分钟才显示
- **一条消息 = 一个气泡**：用 `[NEXT]` 显式拆成短句串
- **懒加载**：进入只渲染最近 30 条，"加载更早" 按钮分页
- **思考链 + 工具卡片交错显示（claude.ai 风格）**：`sendMessage` 在工具循环里给每次迭代单独记一段思考，按真实发生顺序存进 `message.meta.flow[]`（`{type:'thinking'}` / `{type:'tool',index}` 事件序列）。`ChatPage` 据此把「思考面板 → 工具卡片 → 思考面板 → 回复正文」交错渲染，而不是把所有思考挤成一坨、所有工具卡叠一起。没有 `flow` 的旧消息回退到原来的「单思考面板 + 工具卡片堆叠」渲染。
  - **`<think>` / `<thinking>` 双标签解析**：`splitReasoningFromContent` 同时识别两种开标签并各自配对闭标签（DeepSeek 用 `<think>`，部分 Claude 兼容中转用 `<thinking>`），避免裸标签泄漏进正文气泡。
  - **每轮迭代重置解析状态**：迭代开头强制 `isInThink=false`，防止模型「思考中途就调工具、没闭合标签」时把下一轮正文吞进思考面板。
- **入场动画**：新消息从下方滑入 + 淡入（0.25s）
- **长按菜单**：复制 / 引用 / 分享（`@capacitor/share` 调系统分享面板） / 重新生成 / 编辑 / 删除。菜单**自动翻转**：如果气泡靠近屏幕底部、菜单展开会被输入框压住，`useLayoutEffect` 量完菜单高度后改成出现在气泡**上方**；水平方向也会贴边裁剪。触摸屏下气泡 `user-select: none` + `-webkit-touch-callout: none`，长按不会触发系统蓝色选字（桌面鼠标仍可选，用 `@media (hover:none) and (pointer:coarse)` 隔离）
- **连发（批量回复）**：composer 发送改走 `queueUserMessage`——只落用户消息 + 起 2.5 秒 debounce 定时器（`App.tsx` `BATCH_REPLY_MS`，`armBatchTimer`），期间再发就重置；定时器到了用 `sendMessage(skipUser)` 一次性生成回复，让 AI 看这一批。连发期间没流式，所以不被停止键挡。
  - **打字也推后定时器（防抢答）**：光靠"两次发送之间重置"不够——人打下一条字常常超过窗口，AI 就抢着回复、随后流式锁住输入框，导致连发不了几条。所以输入框 `onChange` 会调 `onComposerActivity`（→ `App.tsx` `notifyComposerActivity`），**只在定时器已经在跑时**重置它（平时打字不受影响），把窗口放宽到 2.5 秒，只有真正停顿才自动回复。
  - **表情包也走这条**：点贴纸 = `onSendMessage('[sticker:名字]')` = `queueUserMessage`，所以连发表情包、文字+表情混发都会批到一起。
  - **边缘情况**：窗口内切会话再发 → 先 flush 旧会话那批（立刻替它生成回复），不丢；窗口内「编辑/重新生成」→ `cancelBatchTimer()` 撤销定时器（它们自己会触发生成，不撤会双重生成）；窗口内删消息 → 只推后定时器，批里剩下的照常回；定时器到点时如有流在跑 → 推迟一个窗口再试，不抢 `streamingController` 掐断别人的流。app 在窗口内被杀 → 该批不会自动回，1 小时后 proactive nudge 兜底。
- **表情回应（Telegram 式·双向，`[react:emoji]`）**：核心代码 `storage/reactions.ts` + ChatPage `reactionByMessageId`；规则段 `buildReactionRulesSection` 进 system 静态前缀（排在贴纸段后）。两个方向都走「令牌原样落库在消息 content 里」的约定——模型重放历史自己能看到双向回应，零额外注入机制、逐字节稳定不破缓存。
  - **AI → 你**：AI 在回复里带 `[react:😳]`，emoji 角标（`.bubble-reaction` pill，弹入动画）贴到它前面最近一条**有文字**的 user 消息上（连发批次 = 批次最后一条）。AI 每轮自己决定形态：正常文字 / 文字+回应 / **只贴表情不说话**（react-only 剥掉令牌后为空 → 整行隐藏，不出气泡，也不触发空回复兜底——content 非空）。
  - **你 → AI**：长按 AI 消息，菜单顶部有快捷表情行（`QUICK_REACTIONS`：❤️🥺😂😮😢👍）。点了落一条 `[react:emoji] 「他那句话摘录…」` 的 user 消息（UI 隐藏成角标，`meta.reactTo` 记目标 clientId 供归属，创建时冻结从不更新），**并走连发定时器**——沈暮看到后自己决定接不接话（system 规则教了他：轻轻接住就好，短句/回贴/顺着说，别每次都追问）。再点同一个 emoji = 撤销（删掉那条隐藏消息）；换 emoji = 替换。归属兜底：reactTo 定位不到（如目标被重新生成）时挂到前面最近一条有文字的 assistant 消息。
  - 同一条消息被多次回应后者覆盖。⚠️ 用户回应会真的触发一次 API 调用（不调模型就没人「决定回不回」），有缓存不贵；连发窗口内回应+打字会批到同一次。
- **表情包（`[sticker:名字]`）**：你和 AI 共用一套贴纸（`storage/stickers.ts`）。输入栏 🧷 按钮打开 LINE 风格表情面板导入/发送/删除；发送即发 `[sticker:名字]` 文本，前端解析成图片（用户和 AI 都解析）。可用贴纸列表注入进聊天 system prompt（`buildStickerSystemSection`），AI 据此自己发。
  - **批量导入（登录后默认路径，`storage/stickerImport.ts`）**：文件选择框支持多选（手机相册里建个"表情包相册"多选一把梭）。流程：压成 256px webp → 审阅对话框**手动起名**（默认取文件名；AI 看图起名做过一版又删了——用户不要：多一次模型调用还得走国外渠道）/改包名 → 逐张传进 Supabase `stickers` 桶 + `stickers` 表（跨设备同步、`search_stickers` 可搜、不占 localStorage 配额）。单张失败不连坐，逐条报。远程包贴纸可删（行+桶文件一起删）。本地(localStorage)旧贴纸有一键搬云端按钮。
  - **未登录**：退回单张 localStorage 流程；写入后读回核对，配额满了会明确报错（以前是静默丢弃）。HEIC 等 WebView 解不了的格式也会明确提示。
