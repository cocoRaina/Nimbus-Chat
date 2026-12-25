# Pi 代码检查试验

小机可以把一件完整的代码检查交给 VPS，立即拿到任务编号，之后用编号查进度或报告。Pi 查看 VPS 仓库当前提交的只读快照，报告会标出检查的提交。未提交的改动和未跟踪的配置文件不会进入快照。试验使用独立选定的 OpenRouter 模型。Nimbus 的普通聊天继续使用现有模型配置。

## VPS 配置

准备 Linux 上的 Docker、Git 和 tar，确保 Nimbus VPS 服务账号能运行 Docker。在仓库根目录构建镜像。

```sh
docker build -t nimbus-pi-review:1.11.0 -f vps/pi-review.Dockerfile vps
```

在 VPS 服务的环境配置中设置这三项，然后重启 Nimbus VPS 服务。

```dotenv
PI_REVIEW_IMAGE=nimbus-pi-review:1.11.0
PI_REVIEW_MODEL=你的 OpenRouter 模型 ID
PI_REVIEW_OPENROUTER_KEY=用于这个试验的 OpenRouter 密钥
```

提供给 Pi 的工具只有读文件、搜索和列目录。容器挂载的仓库快照为只读，且只接收这次检查的模型密钥。Pi 为回答任务会把相关的已提交代码发给所选模型。

## 试用

在新版 Nimbus 的「设置 → 服务」保存 VPS 地址和 API Key，勾选「允许小机委托 Pi 检查代码」。可以在聊天里说「让 VPS 上的 Pi 检查这次主题改动，告诉我可能的回归，先把任务编号给我」。之后可以在聊天里用该编号问进度。当前 VPS 配置一次执行一个检查，单次最长约五分钟，最近 40 项记录保存在 VPS 本地。退出 App 后检查会继续。VPS 服务重启时，尚未记录结果的任务会显示为中断，需要重新提交。

试验不向 Pi 开放 shell、改生产配置、推送代码或执行部署。
