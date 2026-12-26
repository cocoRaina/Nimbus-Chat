# Nimbus 聊天与 VPS 代码导读

从发生问题的那一步开始查。普通聊天由手机组装上下文，VPS 可以接手文字回复。自主唤醒单独调度。后台文字回复默认关闭，[配置和验收](background-chat.md)列出了运行条件和限制。

## 消息从发送到保存

| 现象或改动 | 先读 | 核对内容 |
|---|---|---|
| 点 Chat、切会话、返回 | [ChatRoutes.tsx](../src/ChatRoutes.tsx)、[App.tsx](../src/App.tsx) | 路由选择、历史合并、当前会话 |
| 输入、长按、附件、滚动 | [ChatPage.tsx](../src/pages/ChatPage.tsx) | 按 [UI 地图](ui-map.md) 定位 chat/ 下的组件和交互 |
| 气泡、时间、文件卡片、勾 | [ChatMessageRow.tsx](../src/pages/ChatMessageRow.tsx) | 按 clientId 匹配任务的 batchMessageIds，不能只看会话是否忙 |
| 连发、用户消息写入 | [useChatComposer.ts](../src/chat/useChatComposer.ts)、[replyBatch.ts](../src/chat/replyBatch.ts) | 区分本地预览、服务端消息行、连发等待和后台确认 |
| 回复发起 | [useChatSend.ts](../src/chat/useChatSend.ts) | 组织召回、快照、压缩和历史。后台确认不明时保留任务编号，避免重复直连 |
| 召回缺失 | [turnRecall.ts](../src/chat/turnRecall.ts)、[useChatSend.ts](../src/chat/useChatSend.ts) | 批量发送时取最后一次助手回复后的用户消息。压缩后再去重，并把结果写入目标消息 |
| 简报、健康和独处状态 | [chatContextSnapshots.ts](../src/chat/chatContextSnapshots.ts) | 查逻辑日和缓存时限，以及用户行的 meta |
| 上下文、图片与缓存 | [buildChatHistory.ts](../src/chat/buildChatHistory.ts)、[chatRequest.ts](../src/chat/chatRequest.ts) | 保持历史时间、附件、摘要、工具摘要和提醒的顺序。对比两轮公共前缀，见[缓存说明](caching.md) |
| 前台流式文字缺失 | [replyParser.ts](../src/chat/replyParser.ts)、[readChatEvents.ts](../src/chat/readChatEvents.ts) | 每一轮模型调用创建独立解析器。检查拆包、工具边界和结束标记 |
| 工具调用 | [executeChatTool.ts](../src/chat/executeChatTool.ts)、[executeCompanionTool.ts](../src/chat/executeCompanionTool.ts)、[toolDigest.ts](../src/chat/toolDigest.ts) | 工具分发、共享陪伴逻辑和保存后回放的摘要分别维护 |
| 回复保存 | [saveAssistantReply.ts](../src/chat/saveAssistantReply.ts)、[supabaseSync.ts](../src/storage/supabaseSync.ts) | 前台先写本地，后台直接写云端。会话时间更新失败不能触发用户消息重复插入 |

## 工具和存储

- [工具定位](features/tools.md) 支持中英文查询。前台运维调用在 [executeVpsTool.ts](../src/chat/executeVpsTool.ts)，后台可用范围以 [registry.ts](../src/tools/registry.ts) 为准。
- supabaseSync.ts 保留原导入路径。会话、记忆、日记与时间轴、动态、健康数据分别在 chatSync、memorySync、journalSync、momentSync、wellnessSync。
- conversationCompression.ts 选择压缩窗口，compressionCache.ts 读写摘要缓存，summarizer.ts 请求摘要模型。

## VPS 按职责查找

- [index.js](../vps/index.js) 加载配置、组装路由，保留文件、数据库和服务重启。[approvalRoutes.js](../vps/approvalRoutes.js) 管审批队列及获批操作，[filePolicy.js](../vps/filePolicy.js) 管路径。环境变量加载后再加载 [requestPolicy.js](../vps/requestPolicy.js)。
- [execRoutes.js](../vps/execRoutes.js) 管理同步、异步及独立进程任务。清理审批记录可能替换数组，使用 getPendingOps 读取最新队列。
- [notificationRoutes.js](../vps/notificationRoutes.js) 管理通知、订阅和 Curwe 完成事件。推送和后台计算分别运行，推送失败不代表回复失败。
- [wakeRoutes.js](../vps/wakeRoutes.js) 提供状态和手动唤醒接口，[wakeScheduler.js](../vps/wakeScheduler.js) 负责定时触发。[schedulesRoutes.js](../vps/schedulesRoutes.js) 管理动态计划。其他入口按 browser、mcp、curwe、sandbox、journal、code、voice 对应同目录的 Routes.js 文件。
- [useBackgroundChat.ts](../src/chat/useBackgroundChat.ts) 管理手机端待确认任务。[backgroundChat.js](../vps/backgroundChat.js) 校验身份、确认用户消息并保存回复。[backgroundChatQueue.js](../vps/backgroundChatQueue.js) 串行执行、去重和恢复。[backgroundChatModel.mjs](../vps/backgroundChatModel.mjs) 复用唤醒协议适配，工具范围以 [backgroundChatTools.mjs](../vps/backgroundChatTools.mjs) 为准。

## 验证

在仓库根目录使用 Node.js 24。安装前端和 vps 依赖后执行以下命令。

```sh
node --test tests/replyParser.test.mjs tests/replyBatch.test.mjs tests/backgroundChat.test.cjs tests/backgroundReceipts.test.mjs tests/vpsRoutes.test.cjs
npm run build
```

路由测试使用模拟依赖，不连接真实服务。上线前还需用实际中转和手机验证切后台、重开、取消、连发、前台回退以及旧会话缓存。修改原生包内的前端后需要重新打包。

## 共用逻辑与差异

后台文字回复和自主唤醒共用 [modelClient.mjs](../supabase/functions/autonomous_wake/modelClient.mjs)，由同一处处理历史角色、模型参数和工具结果回放。唤醒仍使用原来的参数默认值。前台保留流式请求和缓存适配。前后台共用工具记录和历史摘要，后台在执行前校验本轮工具调用编号。手机在确认接收后只缓存任务回执，不把草稿和运行中的工具详情放进回执缓存。尚未确认的任务仍需暂存请求正文用于重试。

[backgroundReceipts.ts](../src/chat/backgroundReceipts.ts) 负责合并乱序回执、选择中转缓存模式。VPS 预检仅接受约定模式，前后台共用 [relayIdentity.ts](../src/chat/relayIdentity.ts) 中的兼容版本。具体配置见[后台部署说明](background-chat.md)。

## 任务刷新与唤醒状态

后台任务在启动、回到前台和网络恢复时同步。有待确认或执行中的任务时才定期请求任务列表。当前会话等待后台回复时，其他会话已到发送时间的消息可以先提交。前台流式生成仍共用同一个发送通道。

聊天页可见时通过 `GET /api/wake-status` 读取自主唤醒状态。数据库不可用时接口返回 503，页面不展示忙碌提示。它与消息是否收到双勾无关。
