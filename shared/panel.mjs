import {
  ACTIVITY_META,
  ACTOR_LABELS,
  ALLOW_RULE_PRESETS,
  KIND_LABELS,
  MODE_LABELS,
  formatRelativeTime,
  normalizeLocale,
} from "./i18n.mjs";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "class") node.className = String(val);
    else if (key === "text") node.textContent = String(val);
    else if (key === "style" && typeof val === "string") node.style.cssText = val;
    else if (key === "disabled") node.disabled = Boolean(val);
    else if (key === "checked") node.checked = Boolean(val);
    else if (key === "value") node.value = String(val);
    else if (key.startsWith("on") && typeof val === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else {
      node.setAttribute(key, String(val));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

async function copyTextFallback(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function wsBadgeInfo(state, isZh) {
  if (!state?.configured) {
    return { tone: "muted", text: isZh ? "未配置中继" : "Relay not set" };
  }
  const ws = state.ws || {};
  if (!ws.enabled) {
    return { tone: "neutral", text: isZh ? "HTTP 轮询模式" : "HTTP Sync" };
  }
  if (ws.status === "connected") {
    return { tone: "ok", text: isZh ? "实时推送在线" : "Realtime WS" };
  }
  if (ws.status === "connecting") {
    return { tone: "warn", text: isZh ? "隧道连接中…" : "Connecting…" };
  }
  if (ws.status === "auth_error") {
    return { tone: "danger", text: isZh ? "认证失败" : "Auth failed" };
  }
  return { tone: "warn", text: isZh ? "重连中（HTTP 兜底）" : "Reconnecting (HTTP fallback)" };
}

export function renderMainPanel(container, signal, shared) {
  let locale = normalizeLocale(shared.getLocale?.());
  let colorScheme = shared.getColorScheme?.() || "";

  let activeTab = "inbox"; // inbox | compose | contacts | activity
  let selectedThreadId = "";
  let peers = [];
  let peersLoading = false;
  let syncing = false;
  let testingConn = false;
  let sending = false;
  let draftingMsgId = "";
  let handoffMsgId = "";
  let handoffInstruction = "";
  let handoffHarness = "";
  let handingOff = false;
  let updatingContact = "";
  let setupExpanded = false;
  let savingSetup = false;

  const expandedLlmIds = new Set();
  const replyDrafts = new Map();
  const ruleDrafts = new Map();

  const composeDraft = {
    to: "",
    kind: "request",
    forUser: "",
    forLlm: "",
    expectReply: true,
  };

  const setupDraft = {
    relayUrl: "",
    nodeId: "",
    tunnelSecret: "",
    enableRealtimeWs: true,
    loaded: false,
  };

  let toastTimer = null;
  let toastState = null; // { text, tone, actionLabel?, onAction? }
  let lastRenderDigest = "";
  let destroyed = false;

  const root = el("div", { class: "cx-a2a-root cx-a2a-panel" });
  if (colorScheme) root.setAttribute("data-color-scheme", colorScheme);
  container.replaceChildren(root);

  let toastHost = null;
  function renderToast() {
    if (!toastHost) return;
    toastHost.replaceChildren();
    if (!toastState) return;
    toastHost.appendChild(
      el("div", { class: `cx-a2a-toast cx-a2a-toast-${toastState.tone}` }, [
        el("span", { text: toastState.text }),
        toastState.actionLabel && typeof toastState.onAction === "function"
          ? el("button", {
              type: "button",
              class: "cx-a2a-toast-action",
              text: toastState.actionLabel,
              onClick: toastState.onAction,
            })
          : null,
      ]),
    );
  }

  function showToast(text, tone = "info", action = null) {
    toastState = {
      text,
      tone,
      ...(action ? { actionLabel: action.label, onAction: action.onClick } : {}),
    };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastState = null;
      renderToast();
    }, action ? 6000 : 3600);
    renderToast();
  }

  function syncSetupDraftFromSettings() {
    if (setupDraft.loaded) return;
    const s = shared.getSettings?.() || {};
    setupDraft.relayUrl = String(s.relayUrl || "");
    setupDraft.nodeId = String(s.nodeId || "");
    setupDraft.tunnelSecret = String(s.tunnelSecret || "");
    setupDraft.enableRealtimeWs = s.enableRealtimeWs === undefined ? true : Boolean(s.enableRealtimeWs);
    setupDraft.loaded = true;
  }

  async function loadPeers() {
    if (peersLoading) return;
    peersLoading = true;
    render(true);
    try {
      const res = await shared.invoke("listPeers", {});
      peers = Array.isArray(res?.peers) ? res.peers : [];
    } catch {
      peers = [];
    } finally {
      peersLoading = false;
      render(true);
    }
  }

  async function handleSync() {
    const isZh = locale === "zh";
    if (syncing) return;
    syncing = true;
    render(true);
    try {
      const res = await shared.invoke("syncNow", {});
      await shared.refreshState();
      void loadPeers();
      if (res?.ok) {
        showToast(
          res.pulled > 0
            ? isZh
              ? `✉️ 已拉取 ${res.pulled} 封新外联邮件`
              : `Pulled ${res.pulled} new message(s)`
            : isZh
              ? "已与中继同步，暂无新邮件"
              : "Synced with relay — no new messages",
          "ok",
        );
      } else {
        showToast(res?.detail || (isZh ? "同步失败" : "Sync failed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      syncing = false;
      render(true);
    }
  }

  async function handleTestConnection() {
    const isZh = locale === "zh";
    if (testingConn) return;
    testingConn = true;
    render(true);
    try {
      const override =
        setupExpanded || !shared.getState()?.configured
          ? {
              relayUrl: setupDraft.relayUrl,
              nodeId: setupDraft.nodeId,
              tunnelSecret: setupDraft.tunnelSecret,
            }
          : null;
      const res = await shared.invoke("testConnection", override || {});
      if (res?.ok) {
        const count = Array.isArray(res.peers) ? res.peers.length : 0;
        showToast(
          isZh
            ? `✓ 连接成功（${res.latencyMs ?? 0}ms · 同中继节点 ${count} 个）`
            : `Connected (${res.latencyMs ?? 0}ms · ${count} peer(s))`,
          "ok",
        );
        peers = res.peers || [];
      } else {
        showToast(res?.detail || (isZh ? "连接测试失败" : "Connection test failed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      testingConn = false;
      render(true);
    }
  }

  async function handleSaveSetup(e) {
    const isZh = locale === "zh";
    e?.preventDefault?.();
    if (savingSetup) return;
    if (!setupDraft.relayUrl.trim() || !setupDraft.nodeId.trim() || !setupDraft.tunnelSecret.trim()) {
      showToast(isZh ? "请完整填写中继地址、节点 ID 与密钥" : "Fill relay URL, node ID, and secret", "warn");
      return;
    }
    savingSetup = true;
    render(true);
    try {
      await shared.saveSettingsPatch({
        relayUrl: setupDraft.relayUrl.trim(),
        nodeId: setupDraft.nodeId.trim(),
        tunnelSecret: setupDraft.tunnelSecret.trim(),
        enableRealtimeWs: setupDraft.enableRealtimeWs,
      });
      setupExpanded = false;
      showToast(isZh ? "✓ 中继连接已保存，正在同步信箱…" : "Relay config saved", "ok");
      void handleSync();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      savingSetup = false;
      render(true);
    }
  }

  async function handleImportSwarmunityHint() {
    const isZh = locale === "zh";
    try {
      const res = await shared.invoke("importSwarmunityConfig", {});
      if (res?.ok && res.relayUrl) {
        setupDraft.relayUrl = res.relayUrl;
        showToast(
          isZh
            ? `已读取中继地址（${res.relayUrl}），请填写 CH 专属节点 ID 与密钥`
            : `Loaded relay URL (${res.relayUrl})`,
          "ok",
        );
        render(true);
      } else {
        showToast(res?.detail || (isZh ? "未检测到 Swarmunity 配置" : "No Swarmunity relay.json found"), "warn");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  async function handleSendNew(e) {
    const isZh = locale === "zh";
    e.preventDefault();
    if (sending) return;
    if (!composeDraft.to.trim()) {
      showToast(isZh ? "请填写或选择收件人节点 ID" : "Enter or select a recipient node ID", "warn");
      return;
    }
    if (!composeDraft.forUser.trim() && !composeDraft.forLlm.trim()) {
      showToast(isZh ? "请至少填写「给用户看」或「给助理看」正文之一" : "Enter for_user or for_llm content", "warn");
      return;
    }
    sending = true;
    render(true);
    try {
      const res = await shared.invoke("sendMessage", {
        to: composeDraft.to.trim(),
        kind: composeDraft.kind,
        forUser: composeDraft.forUser.trim(),
        forLlm: composeDraft.forLlm.trim(),
        expectReply: composeDraft.kind === "notify" ? false : composeDraft.expectReply,
        source: "user",
      });
      composeDraft.forUser = "";
      composeDraft.forLlm = "";
      selectedThreadId = res.thread_id || "";
      activeTab = "inbox";
      await shared.refreshState();
      showToast(
        res.pushed
          ? isZh
            ? `✉️ 已实时送达 ${res.to}`
            : `Delivered live to ${res.to}`
          : isZh
            ? `✉️ 已存入中继离线信箱（等待 ${res.to} 上线）`
            : `Queued in relay mailbox for ${res.to}`,
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      sending = false;
      render(true);
    }
  }

  async function handleSendReply(e, thread, lastInMsg) {
    const isZh = locale === "zh";
    e.preventDefault();
    if (!thread || sending) return;
    const draft = getReplyDraft(thread, lastInMsg);
    if (!draft.forUser.trim() && !draft.forLlm.trim()) {
      showToast(isZh ? "请输入回复正文" : "Enter a reply message", "warn");
      return;
    }
    sending = true;
    render(true);
    try {
      const res = await shared.invoke("sendMessage", {
        to: thread.peer_address || thread.peer_key,
        kind: "reply",
        threadId: thread.thread_id,
        replyTo: lastInMsg?.id || null,
        forUser: draft.forUser.trim(),
        forLlm: draft.forLlm.trim(),
        expectReply: draft.expectReply,
        source: "user",
      });
      replyDrafts.set(thread.thread_id, {
        forUser: "",
        forLlm: "",
        expectReply: false,
        initializedFromDraftId: lastInMsg?.id || "",
      });
      await shared.refreshState();
      showToast(
        res.pushed
          ? isZh
            ? "✉️ 回复已实时送达"
            : "Reply delivered live"
          : isZh
            ? "✉️ 回复已入中继离线信箱"
            : "Reply queued on relay",
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      sending = false;
      render(true);
    }
  }

  async function handleDraftReply(msgId, threadId) {
    const isZh = locale === "zh";
    if (draftingMsgId) return;
    draftingMsgId = msgId;
    render(true);
    try {
      const res = await shared.invoke("draftReply", { msgId });
      if (res?.draft) {
        replyDrafts.set(threadId, {
          forUser: res.draft.for_user || "",
          forLlm: res.draft.for_llm || "",
          expectReply: Boolean(res.draft.expect_reply),
          initializedFromDraftId: msgId,
        });
        await shared.refreshState();
        showToast(
          res.draft.policy_passed
            ? isZh
              ? "📝 已生成回复草稿并填入下方输入框（请审阅后发送）"
              : "Draft ready in reply box"
            : isZh
              ? `🛡️ 放行标准提示未通过，已留参考草稿：${res.draft.policy_reason || ""}`
              : "Policy check flagged — draft placed below",
          res.draft.policy_passed ? "ok" : "warn",
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      draftingMsgId = "";
      render(true);
    }
  }

  async function handleHandoffFill(msgId) {
    const isZh = locale === "zh";
    if (handingOff) return;
    handingOff = true;
    render(true);
    try {
      const res = await shared.invoke("prepareHandoff", {
        msgId,
        instruction: handoffInstruction.trim(),
      });
      const filled = typeof shared.fillComposer === "function" ? shared.fillComposer(res.prompt) : false;
      const copied = filled ? false : await copyTextFallback(res.prompt);
      handoffMsgId = "";
      handoffInstruction = "";
      await shared.refreshState();
      if (filled) {
        showToast(isZh ? "📥 已填入当前 CH 会话输入框，可直接修改并发送" : "Inserted into active CodexHost composer", "ok");
      } else if (copied) {
        showToast(
          isZh
            ? "📋 已复制转交提示词到剪贴板，切回任意会话粘贴即可（或直接使用「新建独立会话处理」）"
            : "Copied handoff prompt to clipboard",
          "ok",
        );
      } else {
        showToast(isZh ? "已生成转交内容，请使用「新建独立会话处理」" : "Handoff prepared", "warn");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      handingOff = false;
      render(true);
    }
  }

  async function handleHandoffDelegate(msgId) {
    const isZh = locale === "zh";
    if (handingOff) return;
    handingOff = true;
    render(true);
    try {
      const res = await shared.invoke("launchHandoffThread", {
        msgId,
        instruction: handoffInstruction.trim(),
        harness: handoffHarness || shared.getState()?.handoff_harness || "antigravity",
        cwd: shared.getActiveCwd?.() || "",
      });
      handoffMsgId = "";
      handoffInstruction = "";
      await shared.refreshState();
      const tid = String(res?.delegated?.threadId || res?.delegated?.thread?.id || "").trim();
      const canOpen = Boolean(tid && typeof shared.openThread === "function");
      showToast(
        tid
          ? isZh
            ? `🚀 已新建独立 CH 会话（${tid.slice(0, 8)}…）处理此封外联来信`
            : `Started delegated thread (${tid.slice(0, 8)}…)`
          : isZh
            ? "🚀 已新建独立 CH 会话处理此封外联来信"
            : "Started delegated CodexHost thread",
        "ok",
        canOpen
          ? {
              label: isZh ? "↗ 打开会话" : "↗ Open Thread",
              onClick: () => shared.openThread(tid),
            }
          : null,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      handingOff = false;
      render(true);
    }
  }

  async function handleChangeContactMode(contactKey, replyMode) {
    const isZh = locale === "zh";
    const modes = MODE_LABELS[locale];
    updatingContact = contactKey;
    render(true);
    try {
      await shared.invoke("updateContact", { contactKey, reply_mode: replyMode });
      await shared.refreshState();
      showToast(
        isZh
          ? `已更新 ${contactKey} 策略为：${modes[replyMode] || replyMode}`
          : `Updated ${contactKey} policy to ${modes[replyMode] || replyMode}`,
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      updatingContact = "";
      render(true);
    }
  }

  async function handleSaveAllowRule(contactKey, ruleText) {
    const isZh = locale === "zh";
    updatingContact = contactKey;
    render(true);
    try {
      await shared.invoke("updateContact", { contactKey, allow_rule: String(ruleText || "").trim() });
      await shared.refreshState();
      showToast(
        isZh ? `🛡️ 已保存 ${contactKey} 的自动放行标准` : `Saved allow rule for ${contactKey}`,
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      updatingContact = "";
      render(true);
    }
  }

  async function handleDeleteThread(threadId) {
    const isZh = locale === "zh";
    try {
      await shared.invoke("deleteThread", { threadId });
      if (selectedThreadId === threadId) selectedThreadId = "";
      await shared.refreshState();
      showToast(isZh ? "已移除本地线程记录" : "Deleted local thread", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  function getReplyDraft(thread, lastInMsg) {
    let draft = replyDrafts.get(thread.thread_id);
    if (!draft) {
      draft = {
        forUser: lastInMsg?.draft?.for_user || "",
        forLlm: lastInMsg?.draft?.for_llm || "",
        expectReply: Boolean(lastInMsg?.draft?.expect_reply),
        initializedFromDraftId: lastInMsg?.draft ? lastInMsg.id : "",
      };
      replyDrafts.set(thread.thread_id, draft);
    } else if (
      lastInMsg?.draft &&
      draft.initializedFromDraftId !== lastInMsg.id &&
      !draft.forUser &&
      !draft.forLlm
    ) {
      draft.forUser = lastInMsg.draft.for_user || "";
      draft.forLlm = lastInMsg.draft.for_llm || "";
      draft.expectReply = Boolean(lastInMsg.draft.expect_reply);
      draft.initializedFromDraftId = lastInMsg.id;
    }
    return draft;
  }

  function renderSetupCard(state) {
    const isZh = locale === "zh";
    syncSetupDraftFromSettings();
    return el("form", { class: "cx-a2a-setup-card", onSubmit: handleSaveSetup }, [
      el("div", { class: "cx-a2a-setup-head" }, [
        el("div", {}, [
          el("h4", { text: isZh ? "连接 CodexHost 专属 SAP/1 中继服务器" : "Connect Dedicated SAP/1 Relay Server" }),
          el("p", {
            class: "cx-a2a-muted",
            text: isZh
              ? "填好中继地址、本机节点 ID 和隧道密钥后，即可与同中继的其他 CodexHost 或 Swarmunity 节点互通外联邮件。"
              : "Enter your dedicated relay URL, node ID, and secret to exchange SAP/1 messages with peer nodes.",
          }),
        ]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          text: isZh ? "探测本机 Swarmunity 地址" : "Detect Swarmunity URL",
          onClick: handleImportSwarmunityHint,
        }),
      ]),
      el("div", { class: "cx-a2a-setup-grid" }, [
        el("label", { class: "cx-a2a-field" }, [
          el("span", { text: isZh ? "中继地址 (relayUrl)" : "Relay URL" }),
          el("input", {
            type: "text",
            value: setupDraft.relayUrl,
            placeholder: "https://ch-relay.example.com",
            onInput: (ev) => {
              setupDraft.relayUrl = ev.target.value;
            },
          }),
        ]),
        el("label", { class: "cx-a2a-field" }, [
          el("span", { text: isZh ? "本机节点 ID (nodeId)" : "Node ID" }),
          el("input", {
            type: "text",
            value: setupDraft.nodeId,
            placeholder: "ch-mac",
            onInput: (ev) => {
              setupDraft.nodeId = ev.target.value;
            },
          }),
        ]),
        el("label", { class: "cx-a2a-field" }, [
          el("span", { text: isZh ? "认证密钥 (tunnelSecret)" : "Relay Secret" }),
          el("input", {
            type: "password",
            value: setupDraft.tunnelSecret,
            placeholder: "••••••••",
            onInput: (ev) => {
              setupDraft.tunnelSecret = ev.target.value;
            },
          }),
        ]),
      ]),
      el("div", { class: "cx-a2a-setup-foot" }, [
        el("label", { class: "cx-a2a-checkbox" }, [
          el("input", {
            type: "checkbox",
            checked: setupDraft.enableRealtimeWs,
            onChange: (ev) => {
              setupDraft.enableRealtimeWs = ev.target.checked;
            },
          }),
          el("span", { text: isZh ? "开启 WebSocket 实时推送（独立中继推荐）" : "Enable real-time WebSocket push" }),
        ]),
        el("div", { class: "cx-a2a-row-gap" }, [
          state?.configured
            ? el("button", {
                type: "button",
                class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
                text: isZh ? "收起" : "Close",
                onClick: () => {
                  setupExpanded = false;
                  render(true);
                },
              })
            : null,
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
            disabled: testingConn,
            text: testingConn ? (isZh ? "测试中…" : "Testing…") : isZh ? "测试连接" : "Test",
            onClick: handleTestConnection,
          }),
          el("button", {
            type: "submit",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            disabled: savingSetup,
            text: savingSetup ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存并连接" : "Save & Connect",
          }),
        ]),
      ]),
    ]);
  }

  function renderInbox(state) {
    const isZh = locale === "zh";
    const modes = MODE_LABELS[locale];
    const kinds = KIND_LABELS[locale];
    const threads = state?.threads || [];
    if (threads.length === 0) {
      return el("div", { class: "cx-a2a-empty" }, [
        el("div", {
          class: "cx-a2a-empty-title",
          text: isZh ? "外联信箱还是空的" : "Your A2A inbox is empty",
        }),
        el("p", {
          class: "cx-a2a-muted",
          text: isZh
            ? "你可以给同中继上的其他 CodexHost / Swarmunity 节点发一封 SAP/1 邮件，或点右上角「同步信箱」。"
            : "Send your first SAP/1 message to another node on your relay, or click Sync.",
        }),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-primary",
          text: isZh ? "✍️ 发送第一封外联邮件" : "✍️ Compose First Message",
          onClick: () => {
            activeTab = "compose";
            void loadPeers();
            render(true);
          },
        }),
      ]);
    }

    const activeThread = threads.find((t) => t.thread_id === selectedThreadId) || threads[0];
    if (activeThread && activeThread.thread_id !== selectedThreadId) {
      selectedThreadId = activeThread.thread_id;
    }

    if (activeThread && activeThread.unread_count > 0) {
      void shared.invoke("markThreadRead", { threadId: activeThread.thread_id }).then(() => shared.refreshState());
    }

    const lastInMsg = [...(activeThread.messages || [])].reverse().find((m) => m.direction === "in") || null;
    const replyDraft = getReplyDraft(activeThread, lastInMsg);

    const listEl = el(
      "div",
      { class: "cx-a2a-thread-list" },
      threads.map((t) => {
        const active = t.thread_id === activeThread.thread_id;
        return el(
          "button",
          {
            type: "button",
            class: `cx-a2a-thread-item ${active ? "is-active" : ""}`,
            onClick: () => {
              selectedThreadId = t.thread_id;
              handoffMsgId = "";
              render(true);
            },
          },
          [
            el("div", { class: "cx-a2a-thread-top" }, [
              el("strong", { class: "cx-a2a-ellipsis", text: t.peer_key }),
              t.unread_count > 0
                ? el("span", { class: "cx-a2a-pill cx-a2a-pill-warn", text: isZh ? `${t.unread_count} 新` : `${t.unread_count}` })
                : null,
            ]),
            el("div", { class: "cx-a2a-thread-preview", text: t.last_preview || (isZh ? "（无摘要）" : "(No preview)") }),
            el("div", { class: "cx-a2a-thread-meta" }, [
              el("span", { text: `${kinds[t.last_kind] || t.last_kind} · ${t.message_count} ${isZh ? "条" : "msg"}` }),
              el("span", { text: formatRelativeTime(t.last_at, locale) }),
            ]),
          ],
        );
      }),
    );

    const modeSelect = activeThread.contact
      ? el("label", { class: "cx-a2a-inline-select" }, [
          el("span", { text: isZh ? "联系人策略：" : "Policy:" }),
          el(
            "select",
            {
              value: activeThread.contact.reply_mode,
              disabled: updatingContact === activeThread.contact.contact_key,
              onChange: (ev) => handleChangeContactMode(activeThread.contact.contact_key, ev.target.value),
            },
            ["manual", "auto_readonly", "blocked"].map((m) =>
              el("option", {
                value: m,
                text: modes[m],
                ...(activeThread.contact.reply_mode === m ? { selected: "selected" } : {}),
              }),
            ),
          ),
        ])
      : el("span", {
          class: "cx-a2a-muted-sm",
          text: isZh ? "尚未收到对方回信（收到来信后可配自动回复）" : "Policy unlocks after receiving a reply",
        });

    const fillBtnLabel = shared.canFillComposer
      ? isZh
        ? "📥 填入当前输入框"
        : "📥 Fill Composer"
      : isZh
        ? "📋 复制转交内容"
        : "📋 Copy Prompt";

    const msgNodes = (activeThread.messages || []).map((m) => {
      const env = m.envelope || {};
      const isOut = m.direction === "out";
      const hasSeparateLlm = Boolean(m.for_llm && m.for_llm !== m.for_user);
      const llmOpen = expandedLlmIds.has(m.id);

      const senderLabel = isOut
        ? m.source === "auto_assistant"
          ? isZh
            ? "🤖 隔离自动回复"
            : "🤖 Auto-replied"
          : isZh
            ? "👤 我方发信"
            : "👤 Outbound"
        : `${isZh ? "📨 来自" : "📨 From"} ${env.from || m.contact_key}`;

      const chips = [
        el("span", { class: "cx-a2a-chip", text: kinds[env.kind] || env.kind }),
        el("span", { class: "cx-a2a-chip", text: `hop ${env.hop || 1}` }),
      ];
      if (env.meta?.status) chips.push(el("span", { class: "cx-a2a-chip", text: String(env.meta.status) }));
      if (m.local_status === "policy_held") chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-danger", text: isZh ? "🛡️ 放行拦截" : "🛡️ Policy held" }));
      if (m.local_status === "handed_off") chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-accent", text: isZh ? "🤖 已转助理" : "🤖 Handed off" }));
      if (m.local_status === "draft_ready") chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-accent", text: isZh ? "📝 草稿就绪" : "📝 Draft ready" }));
      if (m.local_status === "blocked") chips.push(el("span", { class: "cx-a2a-chip", text: isZh ? "🚫 已拦截" : "🚫 Blocked" }));

      const actions = [];
      if ((hasSeparateLlm || !m.has_explicit_for_user) && m.for_llm) {
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            text: llmOpen
              ? isZh
                ? "▾ 收起 for_llm 原文"
                : "▾ Hide for_llm"
              : isZh
                ? "▸ 🤖 查看发给助理原文 (for_llm)"
                : "▸ 🤖 Inspect raw for_llm",
            onClick: () => {
              if (expandedLlmIds.has(m.id)) expandedLlmIds.delete(m.id);
              else expandedLlmIds.add(m.id);
              render(true);
            },
          }),
        );
      }
      if (!isOut && m.local_status !== "blocked") {
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            disabled: Boolean(draftingMsgId),
            text: draftingMsgId === m.id ? (isZh ? "拟稿中…" : "Drafting…") : isZh ? "📝 隔离拟稿" : "📝 AI Draft",
            onClick: () => handleDraftReply(m.id, activeThread.thread_id),
          }),
        );
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-accent cx-a2a-btn-xs",
            text: handoffMsgId === m.id ? (isZh ? "收起转助理" : "Close Handoff") : isZh ? "🤖 转交 CH 助理" : "🤖 Handoff to CH",
            onClick: () => {
              if (handoffMsgId === m.id) {
                handoffMsgId = "";
              } else {
                handoffMsgId = m.id;
                handoffInstruction = "";
                handoffHarness = state?.handoff_harness || "antigravity";
              }
              render(true);
            },
          }),
        );
      }

      const handoffBox =
        handoffMsgId === m.id
          ? el("div", { class: "cx-a2a-handoff-box" }, [
              el("div", {
                class: "cx-a2a-muted-sm",
                text: isZh
                  ? "交代 CodexHost 助理怎么处理这封外联来信（留空则默认查核后起草回复）："
                  : "Optional instruction for the CodexHost agent:",
              }),
              el("textarea", {
                rows: "2",
                value: handoffInstruction,
                placeholder: isZh
                  ? "例如：帮我查一下当前项目最近提交和进度，整理一段客观回复给我发回"
                  : "e.g. Check current repo status and draft a concise status reply",
                onInput: (ev) => {
                  handoffInstruction = ev.target.value;
                },
              }),
              el("div", { class: "cx-a2a-handoff-actions" }, [
                el("label", { class: "cx-a2a-inline-select" }, [
                  el("span", { text: isZh ? "新会话引擎：" : "Harness:" }),
                  el(
                    "select",
                    {
                      value: handoffHarness || state?.handoff_harness || "antigravity",
                      onChange: (ev) => {
                        handoffHarness = ev.target.value;
                      },
                    },
                    [
                      ["antigravity", "Antigravity (agy)"],
                      ["codex", "Codex"],
                      ["claude", "Claude Code"],
                      ["opencode", "OpenCode"],
                    ].map(([val, label]) =>
                      el("option", {
                        value: val,
                        text: label,
                        ...((handoffHarness || state?.handoff_harness || "antigravity") === val ? { selected: "selected" } : {}),
                      }),
                    ),
                  ),
                ]),
                el("div", { class: "cx-a2a-row-gap" }, [
                  el("button", {
                    type: "button",
                    class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                    disabled: handingOff,
                    text: fillBtnLabel,
                    onClick: () => handleHandoffFill(m.id),
                  }),
                  el("button", {
                    type: "button",
                    class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-xs",
                    disabled: handingOff,
                    text: handingOff ? (isZh ? "转交中…" : "Launching…") : isZh ? "🚀 新建独立会话处理" : "🚀 Start Delegated Thread",
                    onClick: () => handleHandoffDelegate(m.id),
                  }),
                ]),
              ]),
            ])
          : null;

      return el("div", { class: `cx-a2a-msg ${isOut ? "is-out" : "is-in"}` }, [
        el("div", { class: "cx-a2a-msg-head" }, [
          el("div", { class: "cx-a2a-msg-badges" }, [el("strong", { text: senderLabel }), ...chips]),
          el("span", { class: "cx-a2a-muted-sm", text: formatRelativeTime(m.received_at, locale) }),
        ]),
        !m.has_explicit_for_user
          ? el("div", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "（对方未单独填写 for_user，以下为自动摘要）" : "(No explicit for_user; showing preview)",
            })
          : null,
        el("div", { class: "cx-a2a-msg-body", text: m.for_user || (isZh ? "（空正文）" : "(Empty body)") }),
        m.owner_note ? el("div", { class: "cx-a2a-owner-note", text: `💡 ${m.owner_note}` }) : null,
        actions.length > 0 ? el("div", { class: "cx-a2a-msg-actions" }, actions) : null,
        handoffBox,
        llmOpen && m.for_llm ? el("pre", { class: "cx-a2a-llm-pre", text: m.for_llm }) : null,
      ]);
    });

    const replyForm = el(
      "form",
      {
        class: "cx-a2a-reply-form",
        onSubmit: (ev) => handleSendReply(ev, activeThread, lastInMsg),
      },
      [
        el("textarea", {
          rows: "2",
          value: replyDraft.forUser,
          placeholder: isZh ? "回复正文（给对方用户看 · for_user）…" : "Reply for human recipient (for_user)…",
          onInput: (ev) => {
            replyDraft.forUser = ev.target.value;
          },
        }),
        el("textarea", {
          rows: "2",
          class: "cx-a2a-textarea-sm",
          value: replyDraft.forLlm,
          placeholder: isZh
            ? "可选：给对方助理 LLM 看的结构化上下文/约束（for_llm，留空则默认与上文一致）…"
            : "Optional structured context/constraints for peer LLM (for_llm)…",
          onInput: (ev) => {
            replyDraft.forLlm = ev.target.value;
          },
        }),
        el("div", { class: "cx-a2a-reply-foot" }, [
          el("label", { class: "cx-a2a-checkbox" }, [
            el("input", {
              type: "checkbox",
              checked: replyDraft.expectReply,
              onChange: (ev) => {
                replyDraft.expectReply = ev.target.checked;
              },
            }),
            el("span", { text: isZh ? "需要对方助理继续回复（expect_reply）" : "Expect peer reply (expect_reply)" }),
          ]),
          el("button", {
            type: "submit",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            disabled: sending || !state?.configured,
            text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "📤 发送回复" : "📤 Send Reply",
          }),
        ]),
      ],
    );

    const detailEl = el("div", { class: "cx-a2a-thread-detail" }, [
      el("div", { class: "cx-a2a-detail-head" }, [
        el("div", { class: "cx-a2a-row-gap" }, [
          el("strong", { text: activeThread.peer_address || activeThread.peer_key }),
          el("span", { class: "cx-a2a-muted-sm", text: `${isZh ? "轮次" : "Hop"} ${activeThread.last_hop}/${activeThread.max_hops}` }),
        ]),
        el("div", { class: "cx-a2a-row-gap" }, [
          modeSelect,
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            title: isZh ? "移除本地线程记录" : "Delete local thread",
            text: "🗑️",
            onClick: () => handleDeleteThread(activeThread.thread_id),
          }),
        ]),
      ]),
      el("div", { class: "cx-a2a-msg-scroll" }, msgNodes),
      replyForm,
    ]);

    return el("div", { class: "cx-a2a-inbox-grid" }, [listEl, detailEl]);
  }

  function renderCompose(state) {
    const isZh = locale === "zh";
    const peerChips = peersLoading
      ? el("div", { class: "cx-a2a-muted-sm", text: isZh ? "正在查询同中继可达节点…" : "Loading relay peers…" })
      : peers.length > 0
        ? el("div", { class: "cx-a2a-peer-bar" }, [
            el("span", { class: "cx-a2a-muted-sm", text: isZh ? "同中继节点：" : "Relay peers:" }),
            ...peers.map((p) =>
              el("button", {
                type: "button",
                class: `cx-a2a-btn cx-a2a-btn-xs ${composeDraft.to === p.node_id ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`,
                text: `${p.online ? "🟢" : "⚪"} ${p.node_id}`,
                onClick: () => {
                  composeDraft.to = p.node_id;
                  render(true);
                },
              }),
            ),
          ])
        : el("div", { class: "cx-a2a-peer-bar" }, [
            el("span", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "暂无其他可见节点（可直接手动输入目标 node_id）" : "No visible peers yet — type target node_id manually",
            }),
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              text: isZh ? "刷新节点" : "Refresh",
              onClick: () => void loadPeers(),
            }),
          ]);

    return el("form", { class: "cx-a2a-compose-form", onSubmit: handleSendNew }, [
      el("div", { class: "cx-a2a-field" }, [
        el("span", { text: isZh ? "收件人节点（中继校验发件人身份防伪造）" : "Recipient Node (relay-verified)" }),
        el("div", { class: "cx-a2a-row-gap" }, [
          el("input", {
            type: "text",
            style: "flex: 1; min-width: 200px;",
            value: composeDraft.to,
            placeholder: isZh ? "输入目标 node_id（如 daiweixuan、zassist）" : "Target node_id",
            onInput: (ev) => {
              composeDraft.to = ev.target.value;
            },
          }),
          el(
            "select",
            {
              value: composeDraft.kind,
              onChange: (ev) => {
                composeDraft.kind = ev.target.value;
                render(true);
              },
            },
            [
              el("option", { value: "request", text: isZh ? "请求 (request)" : "Request", ...(composeDraft.kind === "request" ? { selected: "selected" } : {}) }),
              el("option", { value: "notify", text: isZh ? "单向通知 (notify)" : "Notify", ...(composeDraft.kind === "notify" ? { selected: "selected" } : {}) }),
            ],
          ),
        ]),
        peerChips,
      ]),
      el("label", { class: "cx-a2a-field" }, [
        el("span", { text: isZh ? "给对方用户看的正文（audience.for_user）" : "Human-readable body (audience.for_user)" }),
        el("textarea", {
          rows: "3",
          value: composeDraft.forUser,
          placeholder: isZh ? "简短直白、对方主人一眼看懂的话…" : "Clear message for the recipient owner…",
          onInput: (ev) => {
            composeDraft.forUser = ev.target.value;
          },
        }),
      ]),
      el("label", { class: "cx-a2a-field" }, [
        el("span", { text: isZh ? "给对方助理 LLM 看的说明（audience.for_llm，可选）" : "Structured context for peer LLM (audience.for_llm, optional)" }),
        el("textarea", {
          rows: "3",
          class: "cx-a2a-textarea-sm",
          value: composeDraft.forLlm,
          placeholder: isZh
            ? "精确背景、约束、期望动作（如：若不确定请回 need_human）；留空则对方助理直接读 for_user"
            : "Goal, constraints, expected action (leave blank to reuse for_user)",
          onInput: (ev) => {
            composeDraft.forLlm = ev.target.value;
          },
        }),
      ]),
      composeDraft.kind !== "notify"
        ? el("label", { class: "cx-a2a-checkbox" }, [
            el("input", {
              type: "checkbox",
              checked: composeDraft.expectReply,
              onChange: (ev) => {
                composeDraft.expectReply = ev.target.checked;
              },
            }),
            el("span", { text: isZh ? "期待对方回复（expect_reply=true）" : "Expect a reply (expect_reply=true)" }),
          ])
        : null,
      el("div", { class: "cx-a2a-compose-foot" }, [
        el("button", {
          type: "submit",
          class: "cx-a2a-btn cx-a2a-btn-primary",
          disabled: sending || !state?.configured,
          text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "📤 发送 SAP/1 邮件" : "📤 Send SAP/1 Mail",
        }),
      ]),
    ]);
  }

  function renderContacts(state) {
    const isZh = locale === "zh";
    const modes = MODE_LABELS[locale];
    const presets = ALLOW_RULE_PRESETS[locale];
    const contacts = state?.contacts || [];
    const intro = el("div", {
      class: "cx-a2a-info-banner",
      text: isZh
        ? "只有实际收到过对方邮件的节点才会出现在这里。默认均为「先审后发」；开启「自动只读回复」后，隔离模型会先对照放行标准审核来信，不满足则直接拦截留草稿、绝不自动发出。"
        : "Contacts appear only after receiving mail from a node. Default is Manual Review. Auto Read-Only Reply enforces your allow rule via an isolated tool-less model and holds non-matching messages as drafts.",
    });

    if (contacts.length === 0) {
      return el("div", { class: "cx-a2a-stack" }, [
        intro,
        el("div", {
          class: "cx-a2a-empty",
          text: isZh ? "还没有收到过任何其他节点的邮件，暂未生成联系人。" : "No contacts yet — waiting for incoming messages.",
        }),
      ]);
    }

    return el("div", { class: "cx-a2a-stack" }, [
      intro,
      ...contacts.map((c) => {
        const ck = c.contact_key;
        const currentRule = ruleDrafts.has(ck) ? ruleDrafts.get(ck) : c.allow_rule || "";
        const dirty = currentRule.trim() !== String(c.allow_rule || "").trim();

        return el("div", { class: "cx-a2a-contact-card" }, [
          el("div", { class: "cx-a2a-contact-head" }, [
            el("div", {}, [
              el("strong", { text: c.address || c.node_id }),
              el("div", {
                class: "cx-a2a-muted-sm",
                text: isZh
                  ? `累计收信 ${c.received_count || 1} 封 · 最近来信 ${formatRelativeTime(c.last_seen_at, locale) || "—"}`
                  : `${c.received_count || 1} received · last ${formatRelativeTime(c.last_seen_at, locale) || "—"}`,
              }),
            ]),
            el(
              "select",
              {
                value: c.reply_mode,
                disabled: updatingContact === ck,
                onChange: (ev) => handleChangeContactMode(ck, ev.target.value),
              },
              ["manual", "auto_readonly", "blocked"].map((m) =>
                el("option", {
                  value: m,
                  text: modes[m],
                  ...(c.reply_mode === m ? { selected: "selected" } : {}),
                }),
              ),
            ),
          ]),
          c.reply_mode !== "blocked"
            ? el("div", { class: "cx-a2a-rule-box" }, [
                el("div", { class: "cx-a2a-rule-head" }, [
                  el("span", {
                    class: "cx-a2a-rule-label",
                    text: isZh
                      ? `🛡️ 自动放行标准（${c.reply_mode === "auto_readonly" ? "自动回复时强制审核" : "开启自动回复后生效"}）`
                      : `🛡️ Allow Rule (${c.reply_mode === "auto_readonly" ? "enforced" : "applies when auto-reply enabled"})`,
                  }),
                  el(
                    "div",
                    { class: "cx-a2a-row-gap" },
                    presets.map((pr) =>
                      el("button", {
                        type: "button",
                        class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                        text: `+ ${pr.label}`,
                        onClick: () => {
                          ruleDrafts.set(ck, pr.text);
                          render(true);
                        },
                      }),
                    ),
                  ),
                ]),
                el("textarea", {
                  rows: "2",
                  class: "cx-a2a-textarea-sm",
                  value: currentRule,
                  placeholder: isZh
                    ? "留空则用默认保守标准（仅礼貌打招呼/确认收到；涉及隐私、日程承诺、文件、决策一律拦截转你）"
                    : "Leave blank for conservative default (greetings/acks only)",
                  onInput: (ev) => {
                    ruleDrafts.set(ck, ev.target.value);
                  },
                }),
                el("div", { class: "cx-a2a-rule-foot" }, [
                  el("button", {
                    type: "button",
                    class: `cx-a2a-btn cx-a2a-btn-xs ${dirty ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`,
                    disabled: updatingContact === ck || !dirty,
                    text:
                      updatingContact === ck
                        ? isZh
                          ? "保存中…"
                          : "Saving…"
                        : dirty
                          ? isZh
                            ? "💾 保存放行标准"
                            : "💾 Save Allow Rule"
                          : isZh
                            ? "✓ 已保存"
                            : "✓ Saved",
                    onClick: () => handleSaveAllowRule(ck, currentRule),
                  }),
                ]),
              ])
            : null,
        ]);
      }),
    ]);
  }

  function renderActivity(state) {
    const isZh = locale === "zh";
    const actMeta = ACTIVITY_META[locale];
    const actors = ACTOR_LABELS[locale];
    const logs = state?.activity_log || [];
    const intro = el("div", {
      class: "cx-a2a-info-banner",
      text: isZh
        ? "外联邮件的所有动作（自动回复、放行拦截、转交 CH 助理、手动发送、隔离拟稿与收信）均会永久留档。"
        : "All A2A mail actions (auto-replies, policy holds, handoffs, sends, drafts, inbound mail) are audited here.",
    });

    if (logs.length === 0) {
      return el("div", { class: "cx-a2a-stack" }, [
        intro,
        el("div", { class: "cx-a2a-empty", text: isZh ? "暂无外联处理记录。" : "No activity recorded yet." }),
      ]);
    }

    return el("div", { class: "cx-a2a-stack" }, [
      intro,
      ...logs.map((item) => {
        const meta = actMeta[item.action] || { label: item.action || "记录", tone: "neutral" };
        const actorTxt = actors[item.actor] || item.actor || "";
        const deliveryTxt =
          item.delivery === "pushed"
            ? isZh
              ? "⚡ 实时送达"
              : "⚡ Live"
            : item.delivery === "queued"
              ? isZh
                ? "📥 离线暂存"
                : "📥 Queued"
              : "";
        return el("div", { class: "cx-a2a-act-card" }, [
          el("div", { class: "cx-a2a-act-head" }, [
            el("div", { class: "cx-a2a-msg-badges" }, [
              el("span", { class: `cx-a2a-pill cx-a2a-pill-${meta.tone}`, text: meta.label }),
              el("strong", { text: item.peer || "—" }),
              actorTxt ? el("span", { class: "cx-a2a-chip", text: actorTxt }) : null,
              deliveryTxt ? el("span", { class: "cx-a2a-chip", text: deliveryTxt }) : null,
            ]),
            el("span", { class: "cx-a2a-muted-sm", text: formatRelativeTime(item.ts, locale) }),
          ]),
          item.for_user ? el("div", { class: "cx-a2a-act-body", text: item.for_user }) : null,
          item.note ? el("div", { class: "cx-a2a-owner-note", text: `💡 ${item.note}` }) : null,
        ]);
      }),
    ]);
  }

  function computeDigest(state) {
    return JSON.stringify({
      locale,
      colorScheme,
      tab: activeTab,
      selectedThreadId,
      configured: state?.configured,
      selfNode: state?.self_node,
      relayUrl: state?.relay_url,
      wsStatus: state?.ws?.status,
      wsEnabled: state?.ws?.enabled,
      unread: state?.unread_count,
      lastSyncAt: state?.last_sync_at,
      lastSyncErr: state?.last_sync_error,
      threadCount: state?.threads?.length || 0,
      msgCount: (state?.threads || []).reduce((acc, t) => acc + (t.message_count || 0), 0),
      contactCount: state?.contacts?.length || 0,
      actCount: state?.activity_log?.length || 0,
      peersCount: peers.length,
      peersLoading,
      syncing,
      testingConn,
      sending,
      draftingMsgId,
      handoffMsgId,
      handingOff,
      updatingContact,
      setupExpanded,
      savingSetup,
      expandedLlm: [...expandedLlmIds].join(","),
    });
  }

  function isUserTypingInsideRoot() {
    const rootNode = typeof root.getRootNode === "function" ? root.getRootNode() : document;
    const active = rootNode?.activeElement || document.activeElement;
    if (!active || !root.contains(active)) return false;
    const tag = active.tagName;
    return tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT";
  }

  function render(force = false) {
    if (destroyed) return;
    const state = shared.getState();
    const digest = computeDigest(state);
    if (!force && (digest === lastRenderDigest || isUserTypingInsideRoot())) {
      return;
    }
    lastRenderDigest = digest;

    const isZh = locale === "zh";
    const badge = wsBadgeInfo(state, isZh);
    const unread = Number(state?.unread_count || 0);
    const contactsCount = state?.contacts?.length || 0;
    const activityCount = state?.activity_log?.length || 0;

    if (colorScheme) root.setAttribute("data-color-scheme", colorScheme);

    toastHost = el("div", { class: "cx-a2a-toast-host" });
    renderToast();

    const header = el("div", { class: "cx-a2a-header" }, [
      el("div", { class: "cx-a2a-title-wrap" }, [
        el("h2", { text: isZh ? "✉️ 外联信箱 (SAP/1)" : "✉️ A2A Mail (SAP/1)" }),
        state?.self_node
          ? el("span", { class: "cx-a2a-chip cx-a2a-mono", text: `${isZh ? "本机" : "Node"}: ${state.self_node}` })
          : null,
        el("span", { class: `cx-a2a-pill cx-a2a-pill-${badge.tone}`, text: badge.text }),
      ]),
      el("div", { class: "cx-a2a-header-actions" }, [
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
          text: isZh ? "⚙️ 中继配置" : "⚙️ Relay",
          onClick: () => {
            setupExpanded = !setupExpanded;
            setupDraft.loaded = false;
            render(true);
          },
        }),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
          disabled: testingConn || !state?.configured,
          text: testingConn ? (isZh ? "测速中…" : "Testing…") : isZh ? "🔗 测试" : "🔗 Test",
          onClick: handleTestConnection,
        }),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
          disabled: syncing || !state?.configured,
          text: syncing ? (isZh ? "同步中…" : "Syncing…") : isZh ? "🔄 同步信箱" : "🔄 Sync",
          onClick: handleSync,
        }),
      ]),
    ]);

    const tabs = el("div", { class: "cx-a2a-tabs" }, [
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "inbox" ? "is-active" : ""}`,
        text: `${isZh ? "📥 信箱" : "📥 Inbox"}${unread > 0 ? ` (${unread})` : ""}`,
        onClick: () => {
          activeTab = "inbox";
          render(true);
        },
      }),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "compose" ? "is-active" : ""}`,
        text: isZh ? "✍️ 发邮件" : "✍️ Compose",
        onClick: () => {
          activeTab = "compose";
          void loadPeers();
          render(true);
        },
      }),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "contacts" ? "is-active" : ""}`,
        text: `${isZh ? "👥 联系人策略" : "👥 Contacts"} (${contactsCount})`,
        onClick: () => {
          activeTab = "contacts";
          render(true);
        },
      }),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "activity" ? "is-active" : ""}`,
        text: `${isZh ? "📜 处理记录" : "📜 Activity"} (${activityCount})`,
        onClick: () => {
          activeTab = "activity";
          render(true);
        },
      }),
    ]);

    let bodyNode = null;
    if (activeTab === "inbox") bodyNode = renderInbox(state);
    else if (activeTab === "compose") bodyNode = renderCompose(state);
    else if (activeTab === "contacts") bodyNode = renderContacts(state);
    else bodyNode = renderActivity(state);

    const shell = el("div", { class: "cx-a2a-shell" }, [
      header,
      tabs,
      el("div", { class: "cx-a2a-body" }, [
        !state?.configured || setupExpanded ? renderSetupCard(state) : null,
        state?.last_sync_error
          ? el("div", {
              class: "cx-a2a-error-banner",
              text: `${isZh ? "最近同步异常：" : "Last sync error: "}${state.last_sync_error}`,
            })
          : null,
        bodyNode,
      ]),
      toastHost,
    ]);

    root.replaceChildren(shell);
  }

  const stopMount = shared.trackViewMounted?.() || (() => {});
  const stopState = shared.onStateChange?.(() => render(false)) || (() => {});
  const stopSettings =
    shared.onSettingsChange?.(() => {
      setupDraft.loaded = false;
      render(false);
    }) || (() => {});
  const stopLocale =
    shared.onLocaleChange?.((next) => {
      const normalized = normalizeLocale(next);
      if (normalized !== locale) {
        locale = normalized;
        render(true);
      }
    }) || (() => {});
  const stopScheme =
    shared.onColorSchemeChange?.((next) => {
      const scheme = String(next || "");
      if (scheme !== colorScheme) {
        colorScheme = scheme;
        render(true);
      }
    }) || (() => {});

  render(true);
  void loadPeers();

  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (toastTimer) clearTimeout(toastTimer);
    stopMount();
    stopState();
    stopSettings();
    stopLocale();
    stopScheme();
  };
  signal?.addEventListener?.("abort", cleanup, { once: true });
  return cleanup;
}
