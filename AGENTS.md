# Nimbus 修改入口

按任务读对应的一行。界面细节查 [UI 地图](docs/ui-map.md)，聊天链路查 [聊天与 VPS](docs/chat-architecture.md)，部署查 [后台回复](docs/background-chat.md)。

| 要改什么 | 先读哪里 |
|---|---|
| 聊天气泡、回执、时间 | `src/pages/ChatMessageRow.tsx` 画气泡，`ChatPage.tsx` 按 clientId 判断状态 |
| 输入、相机、语音、表情、长按 | `src/pages/chat/` 里同功能的组件、use 开头的交互逻辑和 styles 样式 |
| 模型、生成、压缩、记忆、人设设置 | `src/pages/settings/` 对应的 Settings 组件。表单状态和保存才看 useSettingsForm.ts |
| 发送与后台接单 | `src/chat/useChatComposer.ts`、`useReplyBatch.ts`、`useBackgroundChat.ts`。单勾是已保存，双勾是 VPS 已接单 |
| 模型请求与消息历史 | `src/chat/useChatSend.ts` → `buildChatHistory.ts`、`chatRequest.ts` |
| 记忆与压缩 | `src/chat/turnRecall.ts` 管召回，`src/storage/memorySync.ts` 管读写。压缩策略、缓存、摘要请求分别在 conversationCompression、compressionCache、summarizer |
| 工具 | 在仓库根目录执行 `node scripts/find-tool.mjs 搜索记忆` 或传英文工具名。静态工具在 `src/tools/registry.ts` 登记，前后台顺序独立。动态 MCP 另走 chatRequest |
| VPS | `vps/index.js` 组装。后台回复看 backgroundChat、backgroundChatQueue、backgroundChatTools。自主唤醒看 wakeRoutes、wakeScheduler、autonomousWake。审批看 approvalRoutes，路径规则看 filePolicy |

本地用 Node 24。前端执行 `npm run build`。后台和聊天回归执行 `node --test tests/*.test.*`，依赖分别安装在根目录和 vps。仅检查注册表可运行 `node --test tests/toolRegistry.test.mjs`。

涉及前后台共用代码时，VPS 需要同一版本的仓库源码。Git 分支、线上服务和手机已安装版本分别核对。改入口时同步这张表或对应专题。
