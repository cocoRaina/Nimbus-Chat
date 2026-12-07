# Studio 接入 Codex App Server

Studio 使用 Nimbus VPS 的 `/api/studio/codex`。网页通过 HTTPS 发送已登录用户的 Supabase 会话令牌。VPS 复用现有 JWT 验证，并按 `NIMBUS_CODEX_USER_ID` 限定访问。前端只能发送文本，Codex 原生线程 ID 留在服务器。

VPS 持久化一条 Studio 会话。它按 JSONL 连接常驻 App Server，通过 SSE 返回增量正文，保存最终文本。前端断开后，VPS 仍继续接收完成事件。请求结果未知时会保留阻塞状态，避免重启或刷新后重复发送。

## VPS 配置

1. 准备独立的 Codex 运行身份与专用工作目录。启动器应在隔离账户或容器中执行 Codex，仅暴露预期工作目录与持久的 Codex 认证目录。现有 Nimbus VPS 的 .env、应用密钥和私有服务目录要留在运行身份无法读取的路径。
2. 在这个运行身份下安装并固定 Codex CLI 版本，使用 `codex login --device-auth` 完成登录，然后检查 `codex login status`。VPS 网关接收启动器绝对路径，调用参数为 `app-server --listen stdio://`，启动器需原样转发并将终止信号传给 Codex（例如用 `exec` 启动进程）。适配字段对照过 Codex CLI `0.172.0-alpha.2` 生成的协议 schema。
3. 在 VPS 环境配置 `NIMBUS_CODEX_LAUNCHER`、`NIMBUS_CODEX_HOME`、`NIMBUS_CODEX_WORKSPACE`、`NIMBUS_CODEX_STATE` 和 `NIMBUS_CODEX_USER_ID`。前四项需要本机绝对路径。状态文件与认证目录应持久化，状态文件放在 Codex 工作目录之外。用户 ID 使用 Nimbus 用户在 Supabase Auth 中的 UUID。网关用本仓库已有的 `SUPABASE_JWT_SECRET` 验证会话，如果该项目使用非 HS256 签名，需要先升级现有 VPS 的令牌验证方式。
4. 给浏览器使用的 VPS 地址配置 HTTPS，反代须允许 SSE。应用中填入同一个 VPS 地址，进入 Studio。未配置上述 VPS 变量时接口保持关闭。

第一版只支持单用户、读取受控工作区和收发文本。不支持执行审批、文件写入、三方会话、引擎切换和共享记忆。若发生一次结果未知的发送，先检查对应 Codex 原生线程，再处理状态文件，保留原会话记录。升级 CLI 时用新版本执行 `codex app-server generate-json-schema --out <目录>` 并复测。

参考 [App Server 网关适配指南](https://github.com/KKarsyline/codex-app-server-gateway-guide) 和 [官方 App Server 文档](https://developers.openai.com/codex/app-server)。
