import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const pageCss = readFileSync(join(rootDir, "page", "style.css"), "utf8");
const chromeBin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function svg(paths, size = 14) {
  return `<svg class="cx-a2a-ico" viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">${paths
    .map((d) => `<path d="${d}"/>`)
    .join("")}</svg>`;
}

const I = {
  mail: svg(["M2.5 4.25h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1Z", "m2.5 5 5.5 3.75L13.5 5"], 15),
  settings: svg(["M8 10.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5Z", "M12.95 9.65a1.1 1.1 0 0 0 .22 1.2l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.2-.22 1.1 1.1 0 0 0-.67 1.01v.11a1.33 1.33 0 1 1-2.66 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.2.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.2 1.1 1.1 0 0 0-1.01-.67h-.11a1.33 1.33 0 1 1 0-2.66h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.2l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.2.22h.05a1.1 1.1 0 0 0 .67-1.01v-.11a1.33 1.33 0 1 1 2.66 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.2-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.2v.05a1.1 1.1 0 0 0 1.01.67h.11a1.33 1.33 0 1 1 0 2.66h-.06a1.1 1.1 0 0 0-1.01.67Z"], 13),
  link: svg(["M6.75 9.25 9.25 6.75", "M5.5 11.5a2.5 2.5 0 0 1-1.77-4.27l1.5-1.5a2.5 2.5 0 0 1 3.54 0", "M10.5 4.5a2.5 2.5 0 0 1 1.77 4.27l-1.5 1.5a2.5 2.5 0 0 1-3.54 0"], 13),
  refresh: svg(["M13.25 8a5.25 5.25 0 1 1-1.35-3.5", "M13.25 2.75v2.75h-2.75"], 13),
  inbox: svg(["M2.5 9.25 3.8 3.8a1 1 0 0 1 .97-.8h6.46a1 1 0 0 1 .97.8l1.3 5.45", "M2.5 9.25h3.2l1.1 1.75h2.4l1.1-1.75h3.2v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3Z"], 14),
  compose: svg(["M9.75 3.25 12.75 6.25 6 13H3v-3l6.75-6.75Z", "m8.25 4.75 3 3"], 13),
  users: svg(["M6.25 7.75a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z", "M2.25 13.25a4 4 0 0 1 8 0", "M11 3.5a2 2 0 1 1 0 3.75", "M13.75 13.25a3.2 3.2 0 0 0-2.25-3.05"], 14),
  activity: svg(["M2 8.5h2.5l1.75-4.5 2.75 8 1.75-3.5H14"], 14),
  search: svg(["M7.25 12a4.75 4.75 0 1 0 0-9.5 4.75 4.75 0 0 0 0 9.5Z", "M13.25 13.25 10.65 10.65"], 13),
  shield: svg(["M8 2.25 13 4.25v3.6c0 3.1-2.1 5.35-5 6.15-2.9-.8-5-3.05-5-6.15v-3.6L8 2.25Z"], 13),
  sparkle: svg(["M8 2.25 9.35 6.15 13.25 7.5 9.35 8.85 8 12.75 6.65 8.85 2.75 7.5 6.65 6.15 8 2.25Z"], 12),
  bot: svg(["M8 2.25v2", "M3.5 5.25h9a1.25 1.25 0 0 1 1.25 1.25v5a1.25 1.25 0 0 1-1.25 1.25h-9A1.25 1.25 0 0 1 2.25 11.5v-5A1.25 1.25 0 0 1 3.5 5.25Z", "M6 8.75h.01", "M10 8.75h.01", "M6.25 10.75h3.5"], 12),
  send: svg(["M13.75 2.25 7.5 8.5", "M13.75 2.25 9.5 13.75 7.25 8.75 2.25 6.5l11.5-4.25Z"], 13),
  code: svg(["M5.5 4.5 2.25 8 5.5 11.5", "M10.5 4.5 13.75 8l-3.25 3.5"], 12),
  chevDown: svg(["M4.5 6.25 8 9.75l3.5-3.5"], 12),
  plus: svg(["M8 3.5v9", "M3.5 8h9"], 12),
  trash: svg(["M3 4.5h10", "M6 4.5V3.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 .75.75V4.5", "M4.25 4.5 4.9 12.5a1 1 0 0 0 1 .92h4.2a1 1 0 0 0 1-.92l.65-8"], 12),
};

function buildPreviewHtml(dark) {
  const vars = dark
    ? `--cx-page-bg: #0d1016; --cx-page-surface: #151923; --cx-page-text: #f1f5f9; --cx-page-text-muted: #9aa6b8; --cx-page-border: rgba(255,255,255,0.12); --cx-page-accent: #60a5fa; --cx-page-danger: #f87171; --cx-page-radius: 10px;`
    : `--cx-page-bg: #f4f6fa; --cx-page-surface: #ffffff; --cx-page-text: #0f172a; --cx-page-text-muted: #526071; --cx-page-border: rgba(15,23,42,0.11); --cx-page-accent: #2563eb; --cx-page-danger: #dc2626; --cx-page-radius: 10px;`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    width: 1200px;
    height: 740px;
    overflow: hidden;
    background: ${dark ? "#0d1016" : "#f4f6fa"};
  }
  .host-vars {
    width: 1200px;
    height: 740px;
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
            <span class="cx-a2a-brand-icon">${I.mail}</span>
            <h2>外联信箱 (SAP/1)</h2>
            <span class="cx-a2a-chip cx-a2a-mono">本机: ch-mac-studio</span>
            <span class="cx-a2a-pill cx-a2a-pill-ok"><span class="cx-a2a-dot cx-a2a-dot-ok"></span>实时推送在线</span>
          </div>
          <div class="cx-a2a-header-actions">
            <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm">${I.settings}<span>中继与引擎</span></button>
            <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm">${I.link}<span>测试</span></button>
            <button class="cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm">${I.refresh}<span>同步信箱</span></button>
          </div>
        </div>
        <div class="cx-a2a-tabs">
          <button class="cx-a2a-tab is-active">${I.inbox}<span>信箱</span><span class="cx-a2a-tab-count is-alert">1</span></button>
          <button class="cx-a2a-tab">${I.compose}<span>发邮件</span></button>
          <button class="cx-a2a-tab">${I.users}<span>联系人策略</span><span class="cx-a2a-tab-count">3</span></button>
          <button class="cx-a2a-tab">${I.activity}<span>处理记录</span><span class="cx-a2a-tab-count">12</span></button>
        </div>
        <div class="cx-a2a-body is-inbox-split">
          <div class="cx-a2a-inbox-grid">
            <div class="cx-a2a-inbox-rail">
              <div class="cx-a2a-search-wrap">
                ${I.search}
                <input type="text" class="cx-a2a-search-input" placeholder="搜索节点或消息正文…" />
              </div>
              <div class="cx-a2a-filter-bar">
                <button class="cx-a2a-filter-pill is-active">全部 (3)</button>
                <button class="cx-a2a-filter-pill">未读 (1)</button>
                <button class="cx-a2a-filter-pill">待审/草稿 (1)</button>
              </div>
              <div class="cx-a2a-thread-list">
                <div class="cx-a2a-thread-item is-active">
                  <div class="cx-a2a-avatar cx-a2a-avatar-teal">QH<span class="cx-a2a-avatar-status"></span></div>
                  <div class="cx-a2a-thread-content">
                    <div class="cx-a2a-thread-top">
                      <strong class="cx-a2a-ellipsis">qinghe-home</strong>
                      <span class="cx-a2a-pill cx-a2a-pill-warn">1 新</span>
                    </div>
                    <div class="cx-a2a-thread-preview">前端构建已通过，需要把发版包同步到生产机吗？</div>
                    <div class="cx-a2a-thread-meta"><span>回复 · 3 条</span><span>2 分钟前</span></div>
                  </div>
                </div>
                <div class="cx-a2a-thread-item">
                  <div class="cx-a2a-avatar cx-a2a-avatar-blue">BG<span class="cx-a2a-avatar-status"></span></div>
                  <div class="cx-a2a-thread-content">
                    <div class="cx-a2a-thread-top">
                      <strong class="cx-a2a-ellipsis">build-linux-gpu</strong>
                    </div>
                    <div class="cx-a2a-thread-preview">渲染管线回归测试全部通过（48/48）。</div>
                    <div class="cx-a2a-thread-meta"><span>通知 · 2 条</span><span>18 分钟前</span></div>
                  </div>
                </div>
                <div class="cx-a2a-thread-item">
                  <div class="cx-a2a-avatar cx-a2a-avatar-purple">AD</div>
                  <div class="cx-a2a-thread-content">
                    <div class="cx-a2a-thread-top">
                      <strong class="cx-a2a-ellipsis">alice-design</strong>
                    </div>
                    <div class="cx-a2a-thread-preview">周三下午 3 点评审渲染管线方便吗？</div>
                    <div class="cx-a2a-thread-meta"><span>回复 · 4 条</span><span>1 小时前</span></div>
                  </div>
                </div>
              </div>
            </div>

            <div class="cx-a2a-thread-detail">
              <div class="cx-a2a-detail-head">
                <div class="cx-a2a-row-gap">
                  <div class="cx-a2a-avatar cx-a2a-avatar-teal">QH<span class="cx-a2a-avatar-status"></span></div>
                  <div>
                    <strong>qinghe-home@ch-relay.example.com</strong>
                    <div class="cx-a2a-muted-sm">轮次 2/6 · 2 条消息</div>
                  </div>
                </div>
                <div class="cx-a2a-row-gap">
                  <div class="cx-a2a-seg">
                    <button class="cx-a2a-seg-btn">先审后发</button>
                    <button class="cx-a2a-seg-btn is-active is-ok">自动只读</button>
                    <button class="cx-a2a-seg-btn">拉黑拒收</button>
                  </div>
                  <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">${I.trash}</button>
                </div>
              </div>

              <div class="cx-a2a-msg-scroll">
                <div class="cx-a2a-msg is-out">
                  <div class="cx-a2a-msg-head">
                    <div class="cx-a2a-msg-badges">
                      ${I.send}
                      <strong>我方发信</strong>
                      <span class="cx-a2a-chip">请求</span>
                      <span class="cx-a2a-chip cx-a2a-mono">hop 1</span>
                    </div>
                    <span class="cx-a2a-muted-sm">12 分钟前</span>
                  </div>
                  <div class="cx-a2a-msg-body">帮我看一下 Swarmunity 前端打包跑完了没有？</div>
                </div>

                <div class="cx-a2a-msg is-in">
                  <div class="cx-a2a-msg-head">
                    <div class="cx-a2a-msg-badges">
                      ${I.mail}
                      <strong>来自 qinghe-home@ch-relay.example.com</strong>
                      <span class="cx-a2a-chip">回复</span>
                      <span class="cx-a2a-chip cx-a2a-mono">hop 2</span>
                      <span class="cx-a2a-chip cx-a2a-chip-danger">${I.shield}<span>放行拦截</span></span>
                    </div>
                    <span class="cx-a2a-muted-sm">2 分钟前</span>
                  </div>
                  <div class="cx-a2a-msg-body">前端构建已通过（0 错误），需要把发版包同步到生产服务器并重启服务吗？</div>
                  <div class="cx-a2a-policy-callout">
                    <div class="cx-a2a-row-gap">${I.shield}<span>对方提议同步生产服务器并重启，触发高风险写操作门禁，已拦截并保留草稿。</span></div>
                    <button class="cx-a2a-btn cx-a2a-btn-xs">${I.compose}<span>填入参考草稿</span></button>
                  </div>
                  <div class="cx-a2a-msg-actions">
                    <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">${I.chevDown}${I.code}<span>收起 for_llm</span></button>
                    <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">${I.sparkle}<span>隔离拟稿</span></button>
                    <button class="cx-a2a-btn cx-a2a-btn-accent cx-a2a-btn-xs">${I.bot}<span>转交 CH 助理</span></button>
                  </div>
                  <pre class="cx-a2a-llm-pre">Status: build_succeeded (dist/bundle.js 412KB). Asking owner confirmation before staging/prod deploy. Do not auto-approve deployments.</pre>
                </div>
              </div>

              <div class="cx-a2a-reply-form">
                <textarea rows="2">收到，先别动生产环境，我这边核对完变更日志后再通知你发布。</textarea>
                <div class="cx-a2a-reply-foot">
                  <div class="cx-a2a-row-gap">
                    <button class="cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs">${I.plus}<span>附加 for_llm 说明</span></button>
                    <label class="cx-a2a-checkbox">
                      <input type="checkbox" />
                      <span>期待对方继续回复</span>
                    </label>
                  </div>
                  <button class="cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm">${I.send}<span>发送回复</span></button>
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
        "--window-size=1200,740",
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
