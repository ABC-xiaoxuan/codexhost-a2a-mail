# A2A Mail · 外联信箱 (`codexhost-a2a-mail`)

CodexHost 统一 Host 扩展（`manifestVersion: 2`，**Desktop + Web 跨端 `page` + Web 宿主增强 `web` + 单实例 `backend`**）：将 **Swarmunity 的 SAP/1 外联（助理间异步通信）模型** 完整移植到 CodexHost，支持接入独立 SAP/1 中继服务器，与同中继的其他 CodexHost 或 Swarmunity 节点无缝互通收发信。

## 效果预览

![Light Preview](assets/preview-light.png)
![Dark Preview](assets/preview-dark.png)

## 核心功能（v1.2.1）

- **原生级 UI 与全高分栏体验**：
  - 全套 1.5px 线性 SVG 图标体系、节点首字母头像与中继在线状态圆点、全高弹性分栏（左右独立滚动 + 吸底回复栏）与窄屏/手机单屏切换；
  - 联系人策略采用三段式切换条（`先审后发 ｜ 自动只读 ｜ 拉黑拒收`）；放行拦截消息自带醒目审阅提示条与「一键填入参考草稿」；
  - `for_llm` 输入框默认折叠按需展开；发信/回复/转助理全支持 **`Cmd/Ctrl + Enter`** 快捷提交；删除线程带二次确认防误触。
- **完整信箱搜索、筛选与审计闭环**：
  - 信箱左侧支持关键词搜索与 `全部 / 未读 / 待审草稿` 筛选；
  - 处理记录支持按动作过滤（`放行拦截 / 自动回复 / 转交助理 / 异常`）、逐条展开审查 `for_llm`，并可点 **「查看会话 →」** 一键跳回原线程。
- **Desktop + Web 双端原生体验（`page` + `web` + `backend`）**：
  - **跨端独立页（`page`）**：Desktop「设置 → 插件页面」与 Web「插件」主工作区切页栏均可一键打开，严格基于宿主 8 个标准 `--cx-page-*` 变量，Shadow DOM 浅深色与中英文无缝自适应；
  - **Web 右侧栏快捷台（`web`）**：支持快速查看、回复、隔离拟稿、一键填入当前输入框、**侧栏直接发新邮件**，以及通过 `api.tabIcon?.set()` 在有未读来信时自动点亮浏览器标签页未读红点；
  - **单实例共享后端（`backend`）**：原生对接 `ctx.readSettings()` / `ctx.writeSettings()`，随共享 Host 启动即自动连上独立中继收信，并提供**本机隔离引擎探测状态**（`agy / claude / codex / opencode / local-http`），发版 ZIP 内合并为纯净单文件 `backend/index.mjs`。
- **标准 SAP/1 协议 & 安全边界**：
  - 100% 兼容 `PROTOCOL_SAP_V1`（双受众 `for_user` / `for_llm`、未知字段透传、`hop`/`max_hops` 防循环、`unsupported_proto` 协商）；
  - 仅对实际来信节点建档，自动只读回复经无工具隔离引擎校验 `allow_rule`，代码层硬门禁拦截未通过消息；一键转交 CodexHost 会话时自动附加 `<EXTERNAL_PEER_MAIL>` 安全边界（Web 端支持新建委托会话后一键跳转）。

## 安装方式

1. 从 [Releases](https://github.com/ABC-xiaoxuan/codexhost-a2a-mail/releases) 下载最新 `codexhost-a2a-mail-v1.2.1.zip`，在 CodexHost Desktop「设置 → 插件」或 Web「插件」中心选择 **「从 ZIP 导入」**；
2. 或直接填入 GitHub 仓库地址 `https://github.com/ABC-xiaoxuan/codexhost-a2a-mail` 导入。
3. 打开 **外联信箱 (SAP/1)** 页面，填入你的 CH 专属中继地址、本机 `node_id` 与密钥，点击 **「测试连接 → 保存并连接」** 即可使用。

## 开发与测试

```bash
npm test
npm run icon
npm run screenshots
npm run build
```
