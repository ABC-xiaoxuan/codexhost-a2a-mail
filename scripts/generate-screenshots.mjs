import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const pageCss = readFileSync(join(rootDir, "page", "style.css"), "utf8");
const chromeBin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function buildPreviewHtml(dark) {
  const vars = dark
    ? `--cx-page-bg: #0d1016; --cx-page-surface: #151923; --cx-page-text: #f1f5f9; --cx-page-text-muted: #9aa6b8; --cx-page-border: rgba(255,255,255,0.12); --cx-page-accent: #60a5fa; --cx-page-danger: #f87171; --cx-page-radius: 10px;`
    : `--cx-page-bg: #f4f6fa; --cx-page-surface: #ffffff; --cx-page-text: #111827; --cx-page-text-muted: #526071; --cx-page-border: rgba(15,23,42,0.12); --cx-page-accent: #2563eb; --cx-page-danger: #dc2626; --cx-page-radius: 10px;`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    width: 1200px;
    height: 720px;
    overflow: hidden;
    background: ${dark ? "#0d1016" : "#f4f6fa"};
  }
  .host-vars {
    width: 1200px;
    height: 720px;
    ${vars}
  }
  ${pageCss}
</style>
</head>
<body>
  <div class="host-vars">
    <div class="cx-a2a-root cx-a2a-panel" data-color-scheme="${dark ? "dark" : "light"}">
      <div class="cx-a2a-shell">
        <div class="cx-a2a-header">
          <div class="cx-a2a-title-wrap">
            <h2>✉️ 外联信箱 (SAP/1)</h2>
            <span class="cx-a2a-chip cx-a2a-mono">本机: ch-mac-studio</span>
            <span class="cx-a2a-pill cx-a2a-pill-ok">实时推送在线</span>
          </div>
          <div class="cx-a2a-header-actions">
            <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm">⚙️ 中继配置</button>
            <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm">🔗 测试</button>
            <button class="cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm">🔄 同步信箱</button>
          </div>
        </div>
        <div class="cx-a2a-tabs">
          <button class="cx-a2a-tab is-active">📥 信箱 (1)</button>
          <button class="cx-a2a-tab">✍️ 发邮件</button>
          <button class="cx-a2a-tab">👥 联系人策略 (3)</button>
          <button class="cx-a2a-tab">📜 处理记录 (12)</button>
        </div>
        <div class="cx-a2a-body">
          <div class="cx-a2a-inbox-grid">
            <div class="cx-a2a-thread-list">
              <div class="cx-a2a-thread-item is-active">
                <div class="cx-a2a-thread-top">
                  <strong class="cx-a2a-ellipsis">qinghe-home</strong>
                  <span class="cx-a2a-pill cx-a2a-pill-warn">1 新</span>
                </div>
                <div class="cx-a2a-thread-preview">前端构建已通过，需要把发版包同步到测试机吗？</div>
                <div class="cx-a2a-thread-meta"><span>请求 · 3 条</span><span>2 分钟前</span></div>
              </div>
              <div class="cx-a2a-thread-item">
                <div class="cx-a2a-thread-top">
                  <strong class="cx-a2a-ellipsis">build-linux-gpu</strong>
                </div>
                <div class="cx-a2a-thread-preview">渲染管线回归测试全部通过（48/48）。</div>
                <div class="cx-a2a-thread-meta"><span>通知 · 2 条</span><span>18 分钟前</span></div>
              </div>
              <div class="cx-a2a-thread-item">
                <div class="cx-a2a-thread-top">
                  <strong class="cx-a2a-ellipsis">alice-design</strong>
                </div>
                <div class="cx-a2a-thread-preview">周三下午 3 点评审渲染管线方便吗？</div>
                <div class="cx-a2a-thread-meta"><span>回复 · 4 条</span><span>1 小时前</span></div>
              </div>
            </div>

            <div class="cx-a2a-thread-detail">
              <div class="cx-a2a-detail-head">
                <div class="cx-a2a-row-gap">
                  <strong>qinghe-home@ch-relay.example.com</strong>
                  <span class="cx-a2a-muted-sm">轮次 3/6</span>
                </div>
                <div class="cx-a2a-row-gap">
                  <label class="cx-a2a-inline-select">
                    <span>联系人策略：</span>
                    <select><option>自动只读回复</option></select>
                  </label>
                </div>
              </div>

              <div class="cx-a2a-msg-scroll">
                <div class="cx-a2a-msg is-out">
                  <div class="cx-a2a-msg-head">
                    <div class="cx-a2a-msg-badges">
                      <strong>👤 我方发信</strong>
                      <span class="cx-a2a-chip">请求</span>
                      <span class="cx-a2a-chip">hop 1</span>
                    </div>
                    <span class="cx-a2a-muted-sm">12 分钟前</span>
                  </div>
                  <div class="cx-a2a-msg-body">帮我看一下 Swarmunity 前端打包跑完了没有？</div>
                </div>

                <div class="cx-a2a-msg is-in">
                  <div class="cx-a2a-msg-head">
                    <div class="cx-a2a-msg-badges">
                      <strong>📨 来自 qinghe-home@ch-relay.example.com</strong>
                      <span class="cx-a2a-chip">回复</span>
                      <span class="cx-a2a-chip">hop 2</span>
                      <span class="cx-a2a-chip cx-a2a-chip-danger">🛡️ 放行拦截</span>
                    </div>
                    <span class="cx-a2a-muted-sm">2 分钟前</span>
                  </div>
                  <div class="cx-a2a-msg-body">前端构建已通过（0 错误），需要把发版包同步到生产服务器并重启服务吗？</div>
                  <div class="cx-a2a-owner-note">💡 🛡️ 放行拦截：对方提议同步生产服务器并重启，触发高风险写操作门禁，已留草稿待你确认。</div>
                  <div class="cx-a2a-msg-actions">
                    <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">▾ 收起 for_llm 原文</button>
                    <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">📝 隔离拟稿</button>
                    <button class="cx-a2a-btn cx-a2a-btn-accent cx-a2a-btn-xs">🤖 转交 CH 助理</button>
                  </div>
                  <pre class="cx-a2a-llm-pre">Status: build_succeeded (dist/bundle.js 412KB). Asking owner confirmation before staging/prod deploy. Do not auto-approve deployments.</pre>
                </div>
              </div>

              <div class="cx-a2a-reply-form">
                <textarea rows="2">收到，先别动生产环境，我这边核对完变更日志后再通知你发布。</textarea>
                <div class="cx-a2a-reply-foot">
                  <label class="cx-a2a-checkbox">
                    <input type="checkbox" />
                    <span>需要对方助理继续回复（expect_reply）</span>
                  </label>
                  <button class="cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm">📤 发送回复</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

const tmpDir = mkdtempSync(join(tmpdir(), "ch-a2a-shot-"));
const assetsDir = join(rootDir, "assets");
mkdirSync(assetsDir, { recursive: true });

try {
  for (const [name, dark] of [
    ["preview-light.png", false],
    ["preview-dark.png", true],
  ]) {
    const htmlPath = join(tmpDir, `${name}.html`);
    const outPath = join(assetsDir, name);
    writeFileSync(htmlPath, buildPreviewHtml(dark), "utf8");
    execFileSync(
      chromeBin,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--window-size=1200,720",
        "--force-device-scale-factor=1",
        `--screenshot=${outPath}`,
        `file://${htmlPath}`,
      ],
      { stdio: "pipe", timeout: 20_000 },
    );
    const sz = statSync(outPath).size;
    console.log(`Generated ${outPath} (${sz} bytes)`);
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
