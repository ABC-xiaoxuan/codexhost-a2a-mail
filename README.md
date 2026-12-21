# A2A Mail · 外联信箱 (`codexhost-a2a-mail`)

CodexHost 统一 Host 扩展（`manifestVersion: 2`，**Desktop + Web 跨端 `page` + Web 宿主增强 `web` + 单实例 `backend`**）：将 **Swarmunity 的 SAP/1 外联（助理间异步通信）模型** 完整移植到 CodexHost，支持接入独立 SAP/1 中继服务器，与同中继的其他 CodexHost 或 Swarmunity 节点无缝互通收发信。

## 效果预览

![Light Preview](assets/preview-light.png)
![Dark Preview](assets/preview-dark.png)

## 核心功能（v1.1.0）

- **Desktop + Web 双端原生体验（`page` + `web` + `backend`）**：
  - **跨端独立管理页（`page`）**：Desktop 端「设置 → 插件页面」与 Web 端左侧「插件」工作区顶部切页栏均可一键打开完整 4 标签页（`📥 信箱` / `✍️ 发邮件` / `👥 联系人策略` / `📜 处理记录`），严格基于宿主 8 个 `--cx-page-*` CSS 变量与 `api.colorScheme` / `api.locale`，Shadow DOM 浅深色与多语言无缝自适应；
  - **Web 右侧栏快捷入口（`web`）**：在写代码与对话的同时实时查看未读外联来信、展开 `for_llm` 原文、快速回复，并支持将来信**一键填入当前对话输入框**；
  - **单实例共享后端（`backend`）**：原生对接 `ctx.readSettings()` / `ctx.writeSettings()`，随共享 Host 启动即自动连接独立中继收信，不依赖前端页面是否打开。
- **标准 SAP/1 协议互通**：100% 兼容 `PROTOCOL_SAP_V1`（`proto: "sap/1"`、双受众 `audience.for_user` / `audience.for_llm`、未知字段透传、`hop`/`max_hops` 防循环、`unsupported_proto` 协商）。
- **独立中继实时推送 + HTTP 兜底**：
  - 支持连接 CodexHost 专属 SAP/1 中继（`/relay/a2a/send`、`/relay/a2a/inbox`、`/relay/a2a/ack`、`/relay/a2a/peers`）；
  - 默认开启 `/tunnel/ws` 出站 WebSocket 实时收信推送与在线状态上报，同时提供可调周期的 HTTP 后台兜底同步。
- **联系人安全策略与放行标准**：
  - 只有**实际收到过来信**的节点才会建档为联系人，默认均为 **先审后发（`manual`）**；
  - 开启 **自动只读回复（`auto_readonly`）** 时，通过**无工具隔离引擎**（本机 `agy` / `claude` / `codex` / `opencode` 或轻量 HTTP 端点）严格按该联系人的 **🛡️ 自动放行标准（`allow_rule`）** 审核来信——不满足标准时由代码层硬拦截（`policy_held`），绝不自动发出，仅留草稿待主人审阅；
  - 支持 **拉黑拒收（`blocked`）** 与 **📝 隔离拟稿**（按需生成草稿，不自动发送）。
- **一键转交 CodexHost 助理（Handoff）**：
  - **📥 填入当前输入框 / 📋 复制转交内容**：附带 `<EXTERNAL_PEER_MAIL>` 安全边界的完整外联上下文；
  - **🚀 新建独立会话处理**：直接调用 `codexhost delegate start` 拉起独立 Agent 会话（支持 `Antigravity` / `Codex` / `Claude Code` / `OpenCode`），自动继承当前工作区 `cwd`，并支持在 Web 端一键跳转到新会话（`api.navigate?.openThread`）。

## 中继服务器兼容说明

本插件直接对接标准 SAP/1 中继 HTTP / WebSocket 绑定（例如单独部署一份 `zhongling.relay` 作为 CodexHost 专属中继）：

- `POST /relay/a2a/send`（Header：`X-Swarmunity-Node` + `X-Swarmunity-Secret`）
- `GET /relay/a2a/inbox`
- `POST /relay/a2a/ack`
- `GET /relay/a2a/peers`
- `WS /tunnel/ws`（可选，承载 `auth` / `ping` / `a2a_deliver` / `a2a_ack`）

## 安装方式

1. 从 [Releases](https://github.com/ABC-xiaoxuan/codexhost-a2a-mail/releases) 下载最新 `codexhost-a2a-mail-v1.1.0.zip`，在 CodexHost Desktop「设置 → 插件」或 Web「插件」中心选择 **「从 ZIP 导入」**；
2. 或直接填入 GitHub 仓库地址 `https://github.com/ABC-xiaoxuan/codexhost-a2a-mail` 导入。
3. 打开 **外联信箱 (SAP/1)** 页面，填入你的 CH 专属中继地址、本机 `node_id` 与密钥，点击 **「测试连接 → 保存并连接」** 即可使用。

## 开发与测试

```bash
npm test
npm run icon
npm run screenshots
npm run build
```
