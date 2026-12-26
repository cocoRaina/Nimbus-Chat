# 文字聊天后台回复

保留现有前台和自主唤醒。后台复用自主唤醒的三种模型协议，不需要额外的代理框架。前端和 VPS 需同时更新。

## 部署

使用完整仓库及 Node.js 22.19+ 或 24，在 vps 目录安装原有依赖。仅运行一个 Nimbus API 进程，保持 vps/background-chat 可写且重启后保留。此目录保存待处理聊天上下文、最近 150 个任务的状态和消息编号，限制服务账户访问，不纳入 Git。完成后移除任务正文。请勿把密钥提交到仓库。

在 VPS 服务环境中配置以下变量，重启服务。

- BACKGROUND_CHAT_ENABLED=1
- BACKGROUND_CHAT_OWNER_ID 填 Supabase Auth 的用户 UUID
- NIMBUS_API_KEY、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY 使用现有服务端配置
- SUPABASE_PUBLISHABLE_KEY 或 SUPABASE_ANON_KEY 供用户权限下的工具使用
- OPENROUTER_API_KEY 或 RELAY_BASE_URL 和 RELAY_API_KEY。中转地址要与手机匹配。

反向代理须转发 Authorization 和 x-api-key。App 设置 → 服务，保存 HTTPS 地址和 API Key，勾选文字后台回复。默认关闭。关闭前先等已提交任务结束。关闭服务端开关不会将已排队任务转交手机。

## 验收

1. 连发两条文字。云端保存后各显示单勾。停止输入约五秒后，App 组装上下文，VPS 检查登录、会话和消息，将任务写入队列，回执包含对应消息编号。看到最新一条也亮双勾后退出，重新打开应只有一份回复。
2. 回复中继续发一条。这一条单独等待上一轮完成，收到自己的双勾前需留在前台。双勾表示接收成功，模型超时等后续错误仍会显示。历史回执仅在服务保留期内可查。
3. 确认前断网，恢复后按同一任务编号查收或重试。确认后断网，VPS 独立执行。服务重启会继续排队任务，执行中的任务只核对回复是否已保存，避免重放有副作用的操作。重启后丢失内存中的短期用户令牌，部分工具不可用。
4. 图片、语音、通话、重生成、旧 VPS 无法确认的缓存模式、超大上下文或预检不通过沿用前台。后台按轮返回文字和工具进度，不逐字流式输出。后台工具限于 backgroundChatTools.mjs 中注册的集合，不执行设备控制或 VPS 运维命令。后台思考参数及缓存统计未与前台完全对齐。

## 代码入口

- vps/index.js 组装路由。approvalRoutes.js 管审批，filePolicy.js 管路径，wakeScheduler.js 定时唤醒。后台工具清单见 src/tools/registry.ts，执行入口见 vps/backgroundChatTools.mjs。独立的 *Routes.js 分别管理浏览器、MCP、Curwe、沙箱、唤醒、定时任务、工作日记、代码工具、语音、命令任务和推送通知。鉴权、风险分级和脱敏在 requestPolicy.js。状态文件仍位于原路径。
- backgroundChat.js 负责鉴权、上下文校验与云端写回。backgroundChatQueue.js 负责串行执行、去重和恢复。backgroundChatModel.mjs 复用现有 modelClient.mjs。
- 前端 useBackgroundChat.ts 维护待确认任务。useReplyBatch.ts 控制连发。ChatPage.tsx 按消息编号显示回执。

在仓库根目录运行 node --test tests/backgroundChat.test.cjs tests/backgroundReceipts.test.mjs tests/replyBatch.test.mjs。测试前安装 vps 依赖。Express 测试会在本机模拟中转、手机重连及云端写入。

## 中转缓存与升级

先更新 VPS 上的完整仓库，确保 src/chat、vps 和 supabase/functions/autonomous_wake/modelClient.mjs 来自同一提交，再重启服务和更新客户端。无需新建表或新增缓存密钥。客户端通过 /check 核对缓存能力，旧服务无法确认所选模式时，本轮继续前台直连。

- 仅 Anthropic 格式的中转读取两个专用开关。切换 OpenAI 或 Gemini 格式后，这两个开关不再阻止后台提交。
- 仅打开 CC 请求头时，后台按原设置发送兼容头，并在工具、系统和本轮末尾设置短期缓存标记。打开中转自研缓存后，无论 CC 是否开启均不发送缓存标记。用户标识从服务端验证通过的账户取得。
- 后台与前台的工具集合、历史格式可能不同，首次切换可能需要重建缓存。不能根据双勾判断是否命中缓存。真机验收时在同一渠道、模型和会话连续发两轮，查看中转实际统计。
- 断线后按原任务编号确认。晚到的排队回执不会覆盖已完成或已取消状态。此保护针对同一任务编号，不对手动新发的消息去重。
