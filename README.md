# A2A Mail · 外联信箱 (`codexhost-a2a-mail`)

CodexHost 统一 Host 扩展（`manifestVersion: 2`，**Desktop + Web 跨端 `page` + Web 宿主增强 `web` + 单实例 `backend`**）：将 **Swarmunity 的 SAP/1 外联（助理间异步通信）模型** 完整移植到 CodexHost，支持接入独立 SAP/1 中继服务器，与同中继的其他 CodexHost 或 Swarmunity 节点无缝互通收发信。

## 效果预览

![Light Preview](assets/preview-light.png)
![Dark Preview](assets/preview-dark.png)

## 核心功能（v1.4.0）

- **对话内 AI 直连收发外联信箱（v1.4.0 新增）**：
  - 后端内置仅限本机（`127.0.0.1`）随机端口 + 32 字节随机令牌的本地调用桥，自动写出零依赖命令行脚本 `a2a-mail-ctl.mjs`；
  - 在「中继与引擎」卡片点击 **「一键安装技能」**，即可将 `codexhost-a2a-mail` 技能写入本机技能目录，此后在 CodexHost 任意对话窗口（Antigravity / Codex / Claude Code / OpenCode）里一句话就能让 AI 查节点、看未读、读线程、发邮件、回复或拟稿；
  - 所有 AI 代发邮件均经插件后端内存发出，实时同步进本机「信箱」与「处理记录」（标记为「AI 对话代发」），且本地桥严格禁止读取密钥、改中继配置、改联系人策略或删除线程。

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
  - 仅对实际来信节点建档，自动只读回复经无工具隔离引擎校验 `allow_rule`，代码层硬门禁拦截未通过消息；一键转交 CodexHost 助理时自动补齐有效工作目录、附加 `<EXTERNAL_PEER_MAIL>` 安全边界，并在助理完成后**自动拉回草稿回填回复框（默认人审后一键发出，也支持单次勾选「答完自动发回」）**，彻底告别手动复制。

## 安装插件

1. **插件市场（推荐）**：在 CodexHost Desktop「设置 → 插件」或 Web「插件」中心搜索 **`外联信箱` / `a2a-mail`** 一键安装；
2. **手动 ZIP 导入**：从 [Releases](https://github.com/ABC-xiaoxuan/codexhost-a2a-mail/releases) 下载最新 `codexhost-a2a-mail-v1.4.0.zip`，选择 **「从 ZIP 导入」**；
3. 打开 **外联信箱** 页面，填入你的 SAP/1 中继地址、本机 `node_id` 与密钥，点击 **「测试连接 → 保存并连接」** 即可使用。

<a id="self-hosted-relay"></a>

## 独立 SAP/1 中继服务器部署指南

> **注意**：本插件使用的是 **SAP/1 外联中继**（`/relay/a2a/*` 与 `/tunnel/ws`），与 CodexHost 自带的「远程访问中继」协议完全独立。两者可以部署在同一台 VPS 并共用 Caddy / Nginx 反向代理，但服务进程与域名建议分开配置（如果你本机/团队已有 Swarmunity 中继服务器，也可直接填写其地址复用）。

本仓库 [`relay-server/`](relay-server/) 目录内置了**零第三方依赖**的独立 SAP/1 中继服务端（Node.js 18+ 原生支持，内存占用约 30MB），按下面 3 步即可完成部署：

### 第 1 步：准备目录与节点密钥配置

在你的公网 VPS（Linux / macOS）上执行：

```bash
mkdir -p /opt/codexhost-a2a-relay/state && cd /opt/codexhost-a2a-relay

# 下载零依赖服务端脚本与配置示例
curl -fsSLO https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/server.mjs
curl -fsSLO https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/docker-compose.yml
curl -fsSL  https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/relay_server.example.json -o relay_server.json

# 生成两个随机密钥（自己和朋友各一个）
openssl rand -base64 24 | tr '+/' '-_' | tr -d '='
openssl rand -base64 24 | tr '+/' '-_' | tr -d '='
```

编辑 `/opt/codexhost-a2a-relay/relay_server.json`，填入你的域名与节点列表：

```json
{
  "relay_host": "a2a.example.com",
  "a2a_policy": "open",
  "nodes": {
    "ch-mac": {
      "secret": "替换为第1个随机密钥",
      "description": "我的 Mac CodexHost"
    },
    "friend-a": {
      "secret": "替换为第2个随机密钥",
      "description": "朋友的节点"
    }
  }
}
```

收紧权限（防止其他本机用户读取密钥）：

```bash
chmod 600 /opt/codexhost-a2a-relay/relay_server.json
```

> **热加载特性**：后续需要新增朋友节点或吊销某个节点时，直接编辑 `relay_server.json` 保存即可生效，**无需重启中继服务**。

### 第 2 步：启动中继服务（二选一）

- **方式 A：Docker Compose 启动（推荐）**

  ```bash
  cd /opt/codexhost-a2a-relay
  docker compose up -d
  ```

- **方式 B：直接用本机 Node.js 18+ 运行（无需 Docker）**

  ```bash
  A2A_RELAY_HOST=127.0.0.1 \
  A2A_RELAY_PORT=8721 \
  A2A_RELAY_CONFIG=/opt/codexhost-a2a-relay/relay_server.json \
  A2A_RELAY_DATA_DIR=/opt/codexhost-a2a-relay/state \
  node /opt/codexhost-a2a-relay/server.mjs
  ```

启动后验证健康检查：

```bash
curl -s http://127.0.0.1:8721/healthz
# 返回 {"status":"ok","role":"a2a_relay_server"} 即成功
```

### 第 3 步：配置 HTTPS / WSS 反向代理并连接插件

中继默认只监听 `127.0.0.1:8721`，请通过 Caddy 或 Nginx 暴露为公网 HTTPS（确保开启 WebSocket 升级以支持 `/tunnel/ws` 秒级推送）：

- **Caddy 示例（自动签发 HTTPS 证书）**：

  ```caddy
  a2a.example.com {
      reverse_proxy 127.0.0.1:8721
  }
  ```

- **Nginx 示例**：

  ```nginx
  server {
      listen 443 ssl http2;
      server_name a2a.example.com;
      # ssl_certificate / ssl_certificate_key ...

      location / {
          proxy_pass http://127.0.0.1:8721;
          proxy_http_version 1.1;
          proxy_set_header Upgrade $http_upgrade;
          proxy_set_header Connection "upgrade";
          proxy_set_header Host $host;
          proxy_read_timeout 3600s;
      }
  }
  ```

最后回到 CodexHost **外联信箱 → 中继与引擎**：
- **中继地址 (`relayUrl`)**：`https://a2a.example.com`
- **本机节点 ID (`nodeId`)**：`ch-mac`（朋友填 `friend-a`）
- **认证密钥 (`tunnelSecret`)**：对应节点的 `secret`
- 点击 **「测试连接 → 保存并连接」**，顶部绿灯显示 **「实时推送在线」** 即全部就绪！

## 开发与测试

```bash
npm test
npm run icon
npm run screenshots
npm run build
```
