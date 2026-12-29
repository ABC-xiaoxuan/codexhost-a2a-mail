import {
  ACTIVITY_META,
  ACTOR_LABELS,
  ALLOW_RULE_PRESETS,
  KIND_LABELS,
  MODE_LABELS,
  formatRelativeTime,
  normalizeLocale,
} from "./i18n.mjs";
import { avatarToneForPeer, createIcon, peerInitials } from "./icons.mjs";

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
    return { tone: "muted", dot: "muted", text: isZh ? "未配置中继" : "Relay not set" };
  }
  const ws = state.ws || {};
  if (!ws.enabled) {
    return { tone: "neutral", dot: "ok", text: isZh ? "HTTP 同步" : "HTTP Sync" };
  }
  if (ws.status === "connected") {
    return { tone: "ok", dot: "ok", text: isZh ? "实时推送在线" : "Realtime WS" };
  }
  if (ws.status === "connecting") {
    return { tone: "warn", dot: "warn", text: isZh ? "隧道连接中…" : "Connecting…" };
  }
  if (ws.status === "auth_error") {
    return { tone: "danger", dot: "danger", text: isZh ? "认证失败" : "Auth failed" };
  }
  return { tone: "warn", dot: "warn", text: isZh ? "重连中（HTTP 兜底）" : "Reconnecting" };
}

function threadHasAttention(thread) {
  return (thread.messages || []).some(
    (m) => m.local_status === "policy_held" || m.local_status === "draft_ready" || Boolean(m.draft),
  );
}

export function computeStateSignature(state) {
  if (!state || typeof state !== "object") return "";
  const threadsSig = (state.threads || []).map((t) => {
    const msgsSig = (t.messages || [])
      .map(
        (m) =>
          `${m.id}:${m.local_status || ""}:${m.read ? 1 : 0}:${m.draft?.generated_at || ""}:${m.handoff_thread?.state || ""}:${m.handoff_thread?.updated_at || ""}:${m.handoff_thread?.sent_msg_id || ""}`,
      )
      .join(",");
    return `${t.thread_id}:${t.unread_count || 0}:${t.message_count || 0}:${msgsSig}`;
  });
  const contactsSig = (state.contacts || []).map(
    (c) => `${c.contact_key}:${c.reply_mode || ""}:${c.allow_rule || ""}:${c.last_seen_at || ""}`,
  );
  const topAct = state.activity_log?.[0];
  return JSON.stringify({
    configured: state.configured,
    selfNode: state.self_node,
    relayUrl: state.relay_url,
    wsStatus: state.ws?.status,
    wsEnabled: state.ws?.enabled,
    unread: state.unread_count,
    lastSyncAt: state.last_sync_at,
    lastSyncErr: state.last_sync_error,
    threadsSig,
    contactsSig,
    actCount: state.activity_log?.length || 0,
    topActId: topAct?.id || "",
    topActTs: topAct?.ts || "",
  });
}

export function renderMainPanel(container, signal, shared) {
  let locale = normalizeLocale(shared.getLocale?.());
  let colorScheme = shared.getColorScheme?.() || "";

  let activeTab = "inbox"; // inbox | compose | contacts | activity
  let selectedThreadId = "";
  let mobileShowDetail = false;
  let inboxSearch = "";
  let inboxFilter = "all"; // all | unread | held
  let activityFilter = "all"; // all | policy_held | auto_replied | error

  let peers = [];
  let peersLoading = false;
  let engines = [];
  let enginesLoading = false;
  let bridgeInfo = null;
  let bridgeBusy = false;
  let syncing = false;
  let testingConn = false;
  let sending = false;
  let draftingMsgId = "";
  let handoffMsgId = "";
  let handoffInstruction = "";
  let handoffHarness = "";
  let handoffAutoSend = false;
  let handoffError = "";
  let handingOff = false;
  let syncingHandoffMsgId = "";
  let updatingContact = "";
  let setupExpanded = false;
  let deployGuideExpanded = false;
  let savingSetup = false;
  let confirmDeleteThreadId = "";
  let confirmDeleteTimer = null;

  const expandedLlmIds = new Set();
  const expandedReplyLlmThreads = new Set();
  const replyDrafts = new Map();
  const ruleDrafts = new Map();

  const composeDraft = {
    to: "",
    kind: "request",
    forUser: "",
    forLlm: "",
    expectReply: true,
    showLlm: false,
  };

  const setupDraft = {
    relayUrl: "",
    nodeId: "",
    tunnelSecret: "",
    enableRealtimeWs: true,
    enableLocalBridge: true,
    loaded: false,
  };

  let toastTimer = null;
  let toastState = null;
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
    setupDraft.enableLocalBridge = s.enableLocalBridge === undefined ? true : Boolean(s.enableLocalBridge);
    setupDraft.loaded = true;
  }

  function buildOnlinePeerSet() {
    const set = new Set();
    for (const p of peers) {
      if (p?.online && p?.node_id) {
        set.add(String(p.node_id).trim().toLowerCase());
      }
    }
    return set;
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

  async function loadEngines() {
    if (enginesLoading) return;
    enginesLoading = true;
    render(true);
    try {
      const res = await shared.invoke("probeEngines", {});
      engines = Array.isArray(res?.engines) ? res.engines : [];
    } catch {
      engines = [];
    } finally {
      enginesLoading = false;
      render(true);
    }
  }

  async function loadBridgeInfo() {
    try {
      const res = await shared.invoke("getAgentBridgeInfo", {});
      if (res && typeof res === "object") {
        bridgeInfo = res;
        render(true);
      }
    } catch {
      // ignore if backend does not support bridge info
    }
  }

  async function handleInstallAgentSkill() {
    const isZh = locale === "zh";
    if (bridgeBusy) return;
    bridgeBusy = true;
    render(true);
    try {
      const res = await shared.invoke("installAgentSkill", {});
      if (res?.bridge) bridgeInfo = res.bridge;
      else await loadBridgeInfo();
      const count = Array.isArray(res?.paths) ? res.paths.length : 1;
      showToast(
        isZh
          ? `已安装 AI 外联调用技能（共 ${count} 处目录），新开 CH 对话即可直接发/查外联信箱`
          : `Installed AI agent skill (${count} target dir(s))`,
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      bridgeBusy = false;
      render(true);
    }
  }

  async function handleUninstallAgentSkill() {
    const isZh = locale === "zh";
    if (bridgeBusy) return;
    bridgeBusy = true;
    render(true);
    try {
      const res = await shared.invoke("uninstallAgentSkill", {});
      if (res?.bridge) bridgeInfo = res.bridge;
      else await loadBridgeInfo();
      showToast(isZh ? "已卸载 AI 外联调用技能" : "Uninstalled AI agent skill", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      bridgeBusy = false;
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
              ? `已拉取 ${res.pulled} 封新外联邮件`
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
            ? `连接成功（${res.latencyMs ?? 0}ms · 同中继节点 ${count} 个）`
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
        enableLocalBridge: setupDraft.enableLocalBridge,
      });
      setupExpanded = false;
      showToast(isZh ? "中继连接已保存，正在同步信箱…" : "Relay config saved", "ok");
      void loadBridgeInfo();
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
    e?.preventDefault?.();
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
      composeDraft.showLlm = false;
      selectedThreadId = res.thread_id || "";
      mobileShowDetail = true;
      activeTab = "inbox";
      await shared.refreshState();
      showToast(
        res.pushed
          ? isZh
            ? `已实时送达 ${res.to}`
            : `Delivered live to ${res.to}`
          : isZh
            ? `已存入中继离线信箱（等待 ${res.to} 上线）`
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
    e?.preventDefault?.();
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
        initializedFromDraftKey: lastInMsg?.draft
          ? `${lastInMsg.id}:${lastInMsg.draft.generated_at || ""}`
          : lastInMsg?.id || "",
      });
      expandedReplyLlmThreads.delete(thread.thread_id);
      await shared.refreshState();
      showToast(
        res.pushed
          ? isZh
            ? "回复已实时送达"
            : "Reply delivered live"
          : isZh
            ? "回复已入中继离线信箱"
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
          initializedFromDraftKey: `${msgId}:${res.draft.generated_at || ""}`,
        });
        if (res.draft.for_llm && res.draft.for_llm !== res.draft.for_user) {
          expandedReplyLlmThreads.add(threadId);
        }
        await shared.refreshState();
        showToast(
          res.draft.policy_passed
            ? isZh
              ? "已生成回复草稿并填入下方输入框（请审阅后发送）"
              : "Draft ready in reply box"
            : isZh
              ? `放行标准未通过，已留参考草稿：${res.draft.policy_reason || ""}`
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

  function applyMessageDraftToReply(thread, msg) {
    if (!msg?.draft) return;
    replyDrafts.set(thread.thread_id, {
      forUser: msg.draft.for_user || "",
      forLlm: msg.draft.for_llm || "",
      expectReply: Boolean(msg.draft.expect_reply),
      initializedFromDraftKey: `${msg.id}:${msg.draft.generated_at || ""}`,
    });
    if (msg.draft.for_llm && msg.draft.for_llm !== msg.draft.for_user) {
      expandedReplyLlmThreads.add(thread.thread_id);
    }
    showToast(locale === "zh" ? "已将拦截参考草稿填入下方回复框" : "Draft loaded into reply box", "info");
    render(true);
  }

  async function handleHandoffFill(msgId) {
    const isZh = locale === "zh";
    if (handingOff) return;
    handingOff = true;
    handoffError = "";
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
      handoffError = "";
      await shared.refreshState();
      if (filled) {
        showToast(isZh ? "已填入当前 CH 会话输入框，可直接修改并发送" : "Inserted into active CodexHost composer", "ok");
      } else if (copied) {
        showToast(
          isZh
            ? "已复制转交提示词到剪贴板，切回任意会话粘贴即可"
            : "Copied handoff prompt to clipboard",
          "ok",
        );
      } else {
        showToast(isZh ? "已生成转交内容，请使用「新建独立会话」" : "Handoff prepared", "warn");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      handoffError = msg;
      showToast(msg, "error");
    } finally {
      handingOff = false;
      render(true);
    }
  }

  async function handleHandoffDelegate(msgId) {
    const isZh = locale === "zh";
    if (handingOff) return;
    handingOff = true;
    handoffError = "";
    render(true);
    try {
      const rawHarness = handoffHarness || shared.getState()?.handoff_harness || "antigravity";
      const normalizedHarness = rawHarness === "claude" ? "claude-code" : rawHarness;
      const autoSend = Boolean(handoffAutoSend);
      const res = await shared.invoke("launchHandoffThread", {
        msgId,
        instruction: handoffInstruction.trim(),
        harness: normalizedHarness,
        cwd: shared.getActiveCwd?.() || "",
        autoSend,
      });
      handoffMsgId = "";
      handoffInstruction = "";
      handoffAutoSend = false;
      handoffError = "";
      await shared.refreshState();
      const tid = String(
        res?.handoff_thread?.thread_id || res?.delegated?.threadId || res?.delegated?.thread?.id || "",
      ).trim();
      const deepLink = String(
        res?.handoff_thread?.deep_link || res?.delegated?.deepLink || (tid ? `codex://threads/${tid}` : ""),
      ).trim();
      const canOpen = Boolean(tid && typeof shared.openThread === "function");
      showToast(
        tid
          ? isZh
            ? autoSend
              ? `已新建 CH 会话（${tid.slice(0, 8)}…），答完后将自动发回给对方`
              : `已新建 CH 会话（${tid.slice(0, 8)}…），答完后会自动回填下方回复框`
            : autoSend
              ? `Started thread (${tid.slice(0, 8)}…) — will auto-send when ready`
              : `Started thread (${tid.slice(0, 8)}…) — will auto-fill draft when ready`
          : isZh
            ? "已新建独立 CH 会话处理此封外联来信"
            : "Started delegated CodexHost thread",
        "ok",
        canOpen
          ? {
              label: isZh ? "打开会话 →" : "Open Thread →",
              onClick: () => shared.openThread(tid),
            }
          : deepLink
            ? {
                label: isZh ? "复制会话链接" : "Copy Link",
                onClick: () => {
                  void copyTextFallback(deepLink).then((ok) => {
                    if (ok) showToast(isZh ? `已复制 ${deepLink}` : `Copied ${deepLink}`, "info");
                  });
                },
              }
            : null,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      handoffError = msg;
      showToast(msg, "error");
    } finally {
      handingOff = false;
      render(true);
    }
  }

  async function handleSyncHandoffResult(msgId, thread) {
    const isZh = locale === "zh";
    if (syncingHandoffMsgId) return;
    syncingHandoffMsgId = msgId;
    render(true);
    try {
      const res = await shared.invoke("syncHandoffResult", { msgId });
      await shared.refreshState();
      if (res?.draft && thread) {
        replyDrafts.set(thread.thread_id, {
          forUser: res.draft.for_user || "",
          forLlm: res.draft.for_llm || "",
          expectReply: Boolean(res.draft.expect_reply),
          initializedFromDraftKey: `${msgId}:${res.draft.generated_at || ""}`,
        });
        if (res.draft.for_llm && res.draft.for_llm !== res.draft.for_user) {
          expandedReplyLlmThreads.add(thread.thread_id);
        }
        showToast(
          res.auto_send_error
            ? isZh
              ? `自动发回失败，已将回答填入下方回复框：${res.auto_send_error}`
              : `Auto-send failed; draft loaded below: ${res.auto_send_error}`
            : isZh
              ? "已拉取 CH 助理回答并自动填入下方回复框"
              : "Loaded CH agent reply into reply box",
          res.auto_send_error ? "warn" : "ok",
        );
      } else if (res?.state === "auto_sent") {
        showToast(isZh ? "CH 助理已完成并自动回信给对方" : "CH agent finished and auto-replied", "ok");
      } else if (res?.state === "waiting_input") {
        showToast(isZh ? "CH 助理正在等你回答问题，请打开会话确认" : "Agent is waiting for your input", "warn");
      } else if (res?.state === "running") {
        showToast(isZh ? "CH 助理仍在处理中，完成后会自动同步" : "Agent still running — will sync automatically", "info");
      } else if (res?.state === "failed") {
        showToast(res?.handoff_thread?.error || (isZh ? "助理会话未完成" : "Agent thread did not complete"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      syncingHandoffMsgId = "";
      render(true);
    }
  }

  async function handleQuickSendDraft(thread, msg) {
    const isZh = locale === "zh";
    if (!thread || !msg?.draft || sending) return;
    const forUser = String(msg.draft.for_user || "").trim();
    const forLlm = String(msg.draft.for_llm || "").trim();
    if (!forUser && !forLlm) {
      showToast(isZh ? "草稿正文为空，请先编辑后发送" : "Draft is empty", "warn");
      return;
    }
    sending = true;
    render(true);
    try {
      const res = await shared.invoke("sendMessage", {
        to: thread.peer_address || thread.peer_key,
        kind: "reply",
        threadId: thread.thread_id,
        replyTo: msg.id,
        forUser,
        forLlm,
        expectReply: Boolean(msg.draft.expect_reply),
        source: "user",
      });
      replyDrafts.set(thread.thread_id, {
        forUser: "",
        forLlm: "",
        expectReply: false,
        initializedFromDraftKey: `${msg.id}:${msg.draft.generated_at || ""}`,
      });
      expandedReplyLlmThreads.delete(thread.thread_id);
      await shared.refreshState();
      showToast(
        res.pushed
          ? isZh
            ? "助理回复已实时送达对方"
            : "Reply delivered live"
          : isZh
            ? "助理回复已入中继离线信箱"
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
          ? `已将 ${contactKey} 策略设为：${modes[replyMode] || replyMode}`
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
    const cleaned = String(ruleText || "").trim();
    updatingContact = contactKey;
    render(true);
    try {
      await shared.invoke("updateContact", { contactKey, allow_rule: cleaned });
      ruleDrafts.set(contactKey, cleaned);
      await shared.refreshState();
      showToast(
        isZh ? `已保存 ${contactKey} 的自动放行标准` : `Saved allow rule for ${contactKey}`,
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      updatingContact = "";
      render(true);
    }
  }

  async function handleDeleteThreadClick(threadId) {
    if (confirmDeleteThreadId !== threadId) {
      confirmDeleteThreadId = threadId;
      if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
      confirmDeleteTimer = setTimeout(() => {
        confirmDeleteThreadId = "";
        render(true);
      }, 3200);
      render(true);
      return;
    }
    if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
    confirmDeleteThreadId = "";
    try {
      await shared.invoke("deleteThread", { threadId });
      if (selectedThreadId === threadId) {
        selectedThreadId = "";
        mobileShowDetail = false;
      }
      await shared.refreshState();
      showToast(locale === "zh" ? "已移除本地线程记录" : "Deleted local thread", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  function getReplyDraft(thread, lastInMsg) {
    const draftKey = lastInMsg?.draft ? `${lastInMsg.id}:${lastInMsg.draft.generated_at || ""}` : "";
    let draft = replyDrafts.get(thread.thread_id);
    if (!draft) {
      draft = {
        forUser: lastInMsg?.draft?.for_user || "",
        forLlm: lastInMsg?.draft?.for_llm || "",
        expectReply: Boolean(lastInMsg?.draft?.expect_reply),
        initializedFromDraftKey: draftKey,
      };
      replyDrafts.set(thread.thread_id, draft);
    } else if (
      lastInMsg?.draft &&
      draft.initializedFromDraftKey !== draftKey &&
      !draft.forUser &&
      !draft.forLlm
    ) {
      draft.forUser = lastInMsg.draft.for_user || "";
      draft.forLlm = lastInMsg.draft.for_llm || "";
      draft.expectReply = Boolean(lastInMsg.draft.expect_reply);
      draft.initializedFromDraftKey = draftKey;
    }
    return draft;
  }

  function renderPolicySegment(contact) {
    const modes = MODE_LABELS[locale];
    const ck = contact.contact_key;
    const disabled = updatingContact === ck;
    return el(
      "div",
      { class: "cx-a2a-seg", role: "group" },
      [
        ["manual", ""],
        ["auto_readonly", "is-ok"],
        ["blocked", "is-danger"],
      ].map(([mode, toneCls]) => {
        const active = contact.reply_mode === mode;
        return el("button", {
          type: "button",
          disabled,
          class: `cx-a2a-seg-btn ${active ? `is-active ${toneCls}` : ""}`,
          text: modes[mode],
          onClick: () => {
            if (!active) void handleChangeContactMode(ck, mode);
          },
        });
      }),
    );
  }

  function renderPeerAvatar(peerKey, isOnline) {
    return el("div", { class: `cx-a2a-avatar cx-a2a-avatar-${avatarToneForPeer(peerKey)}` }, [
      el("span", { text: peerInitials(peerKey) }),
      isOnline ? el("span", { class: "cx-a2a-avatar-status", title: locale === "zh" ? "中继在线" : "Online" }) : null,
    ]);
  }

  function renderSetupCard(state) {
    const isZh = locale === "zh";
    syncSetupDraftFromSettings();

    const enginePills =
      engines.length > 0
        ? engines.map((eng) =>
            el("span", {
              class: `cx-a2a-chip ${eng.available ? "cx-a2a-chip-ok" : ""}`,
              title: eng.detail || (isZh ? "未检测到" : "Not found"),
            }, [
              el("span", { class: `cx-a2a-dot ${eng.available ? "cx-a2a-dot-ok" : "cx-a2a-dot-muted"}` }),
              el("span", { class: "cx-a2a-mono", text: eng.id }),
            ]),
          )
        : [
            el("span", {
              class: "cx-a2a-muted-sm",
              text: enginesLoading ? (isZh ? "探测本机引擎中…" : "Probing engines…") : isZh ? "未探测" : "Not probed",
            }),
          ];

    return el("form", { class: "cx-a2a-setup-card", onSubmit: handleSaveSetup }, [
      el("div", { class: "cx-a2a-setup-head" }, [
        el("div", {}, [
          el("h4", { text: isZh ? "连接 CodexHost 专属 SAP/1 中继服务器" : "Connect Dedicated SAP/1 Relay Server" }),
          el("p", {
            class: "cx-a2a-muted",
            text: isZh
              ? "配置独立中继地址、本机节点 ID 与隧道密钥后，即可与同中继的其他 CodexHost 或 Swarmunity 节点互通。"
              : "Configure your dedicated relay URL, node ID, and secret to exchange SAP/1 mail with peer nodes.",
          }),
        ]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          onClick: handleImportSwarmunityHint,
        }, [createIcon("search", 12), el("span", { text: isZh ? "探测 Swarmunity 地址" : "Detect Swarmunity URL" })]),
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
        el("div", { class: "cx-a2a-row-gap" }, [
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
          el("label", { class: "cx-a2a-checkbox" }, [
            el("input", {
              type: "checkbox",
              checked: setupDraft.enableLocalBridge,
              onChange: (ev) => {
                setupDraft.enableLocalBridge = ev.target.checked;
              },
            }),
            el("span", { text: isZh ? "开启本地 AI 调用桥（仅限 127.0.0.1）" : "Enable local AI bridge (127.0.0.1 only)" }),
          ]),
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
            onClick: handleTestConnection,
          }, [createIcon("link", 13), el("span", { text: testingConn ? (isZh ? "测试中…" : "Testing…") : isZh ? "测试连接" : "Test" })]),
          el("button", {
            type: "submit",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            disabled: savingSetup,
          }, [createIcon("check", 13), el("span", { text: savingSetup ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存并连接" : "Save & Connect" })]),
        ]),
      ]),
      el("div", { class: "cx-a2a-engine-bar" }, [
        el("div", { class: "cx-a2a-row-gap" }, [
          createIcon("cpu", 13),
          el("span", { class: "cx-a2a-muted-sm", text: isZh ? "隔离自动回复引擎：" : "Isolated engines:" }),
          ...enginePills,
        ]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          disabled: enginesLoading,
          onClick: () => void loadEngines(),
        }, [createIcon("refresh", 12), el("span", { text: isZh ? "重新探测" : "Re-probe" })]),
      ]),
      el("div", { class: "cx-a2a-engine-bar" }, [
        el("div", { class: "cx-a2a-row-gap" }, [
          createIcon("bot", 13),
          el("span", { class: "cx-a2a-muted-sm", text: isZh ? "AI 对话直连调用：" : "AI Chat Bridge:" }),
          el("span", {
            class: `cx-a2a-chip ${bridgeInfo?.running ? "cx-a2a-chip-ok" : ""}`,
            title: bridgeInfo?.ctl_path || "",
          }, [
            el("span", { class: `cx-a2a-dot ${bridgeInfo?.running ? "cx-a2a-dot-ok" : "cx-a2a-dot-muted"}` }),
            el("span", {
              class: "cx-a2a-mono",
              text: bridgeInfo?.running
                ? isZh
                  ? `127.0.0.1:${bridgeInfo.port}`
                  : `127.0.0.1:${bridgeInfo.port}`
                : isZh
                  ? "未运行"
                  : "Off",
            }),
          ]),
          el("span", {
            class: `cx-a2a-chip ${bridgeInfo?.skill?.installed ? "cx-a2a-chip-accent" : ""}`,
            title: (bridgeInfo?.skill?.paths || []).join("\n") || bridgeInfo?.skill?.primary_path || "",
            text: bridgeInfo?.skill?.installed
              ? isZh
                ? `技能已安装 (${bridgeInfo.skill.paths.length} 处)`
                : `Skill installed (${bridgeInfo.skill.paths.length})`
              : isZh
                ? "技能未安装"
                : "Skill not installed",
          }),
        ]),
        el("div", { class: "cx-a2a-row-gap" }, [
          bridgeInfo?.ctl_path
            ? el("button", {
                type: "button",
                class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                onClick: () => {
                  const sampleCmd = `node "${bridgeInfo.ctl_path}" status`;
                  void copyTextFallback(sampleCmd).then((ok) => {
                    if (ok) showToast(isZh ? "已复制本地调用命令" : "Copied CLI command", "ok");
                  });
                },
              }, [createIcon("copy", 11), el("span", { text: isZh ? "复制命令" : "Copy CLI" })])
            : null,
          el("button", {
            type: "button",
            class: `cx-a2a-btn cx-a2a-btn-xs ${bridgeInfo?.skill?.installed ? "cx-a2a-btn-ghost" : "cx-a2a-btn-accent"}`,
            disabled: bridgeBusy,
            onClick: () => void handleInstallAgentSkill(),
          }, [
            createIcon("sparkle", 11),
            el("span", {
              text: bridgeBusy
                ? isZh
                  ? "处理中…"
                  : "Working…"
                : bridgeInfo?.skill?.installed
                  ? isZh
                    ? "更新技能"
                    : "Update Skill"
                  : isZh
                    ? "一键安装技能"
                    : "Install Skill",
            }),
          ]),
          bridgeInfo?.skill?.installed
            ? el("button", {
                type: "button",
                class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                disabled: bridgeBusy,
                onClick: () => void handleUninstallAgentSkill(),
              }, [el("span", { text: isZh ? "卸载" : "Remove" })])
            : null,
        ]),
      ]),
      renderRelayDeployGuide(isZh),
    ]);
  }

  function renderRelayDeployGuide(isZh) {
    const setupCmd = [
      "mkdir -p /opt/codexhost-a2a-relay/state && cd /opt/codexhost-a2a-relay",
      "curl -fsSLO https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/server.mjs",
      "curl -fsSLO https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/docker-compose.yml",
      "curl -fsSL  https://raw.githubusercontent.com/ABC-xiaoxuan/codexhost-a2a-mail/main/relay-server/relay_server.example.json -o relay_server.json",
      "chmod 600 relay_server.json && docker compose up -d",
    ].join("\n");

    const sampleConfig = JSON.stringify(
      {
        relay_host: "a2a.example.com",
        a2a_policy: "open",
        nodes: {
          "ch-mac": { secret: "REPLACE_WITH_RANDOM_SECRET_1", description: "My CodexHost" },
          "friend-a": { secret: "REPLACE_WITH_RANDOM_SECRET_2", description: "Friend Node" },
        },
      },
      null,
      2,
    );

    const caddySnippet = "a2a.example.com {\n  reverse_proxy 127.0.0.1:8721\n}";

    return el("div", { class: "cx-a2a-guide-wrap" }, [
      el("div", { class: "cx-a2a-guide-bar" }, [
        el("button", {
          type: "button",
          class: "cx-a2a-guide-toggle",
          onClick: () => {
            deployGuideExpanded = !deployGuideExpanded;
            render(true);
          },
        }, [
          createIcon(deployGuideExpanded ? "chevronDown" : "chevronRight", 13),
          createIcon("book", 13),
          el("span", {
            text: isZh
              ? "没有中继服务器？查看 3 步独立 SAP/1 中继部署说明"
              : "Need a relay server? View 3-step self-hosted SAP/1 relay guide",
          }),
        ]),
        el("a", {
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs cx-a2a-link-btn",
          href: "https://github.com/ABC-xiaoxuan/codexhost-a2a-mail#self-hosted-relay",
          target: "_blank",
          rel: "noopener noreferrer",
        }, [
          createIcon("external", 12),
          el("span", { text: isZh ? "完整文档" : "Full Guide" }),
        ]),
      ]),
      deployGuideExpanded
        ? el("div", { class: "cx-a2a-guide-body" }, [
            el("p", {
              class: "cx-a2a-muted-sm",
              text: isZh
                ? "说明：外联信箱使用独立的 SAP/1 中继（与 CodexHost 自带的远程访问中继彼此独立，可部署在同一台 VPS 的不同域名/路径；若已有 Swarmunity 中继也可直接填入复用）。服务端零第三方依赖，支持 Docker 或 Node.js 18+。"
                : "Note: A2A Mail uses a dedicated SAP/1 relay (separate from CodexHost's built-in remote-access relay; compatible with Swarmunity relays). Zero npm dependencies, runs on Docker or Node.js 18+.",
            }),
            el("div", { class: "cx-a2a-guide-step" }, [
              el("div", { class: "cx-a2a-guide-step-head" }, [
                el("strong", { text: isZh ? "1. 在 VPS 下载服务端并启动（Docker Compose / Node 18+）" : "1. Download & launch on your VPS (Docker / Node 18+)" }),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  onClick: () => {
                    void copyTextFallback(setupCmd).then((ok) => {
                      if (ok) showToast(isZh ? "已复制部署命令" : "Copied deploy commands", "ok");
                    });
                  },
                }, [createIcon("copy", 11), el("span", { text: isZh ? "复制命令" : "Copy" })]),
              ]),
              el("pre", { class: "cx-a2a-guide-pre", text: setupCmd }),
            ]),
            el("div", { class: "cx-a2a-guide-step" }, [
              el("div", { class: "cx-a2a-guide-step-head" }, [
                el("strong", { text: isZh ? "2. 编辑 relay_server.json 配置本机与朋友节点（保存即热加载，无需重启）" : "2. Edit relay_server.json with node secrets (auto hot-reloads)" }),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  onClick: () => {
                    void copyTextFallback(sampleConfig).then((ok) => {
                      if (ok) showToast(isZh ? "已复制 relay_server.json 模板" : "Copied relay_server.json template", "ok");
                    });
                  },
                }, [createIcon("copy", 11), el("span", { text: isZh ? "复制模板" : "Copy JSON" })]),
              ]),
              el("pre", { class: "cx-a2a-guide-pre", text: sampleConfig }),
            ]),
            el("div", { class: "cx-a2a-guide-step" }, [
              el("div", { class: "cx-a2a-guide-step-head" }, [
                el("strong", { text: isZh ? "3. 配置 HTTPS / WSS 反向代理（Caddy 示例，Nginx 见完整文档）" : "3. Expose 127.0.0.1:8721 over HTTPS/WSS (Caddy example)" }),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  onClick: () => {
                    void copyTextFallback(caddySnippet).then((ok) => {
                      if (ok) showToast(isZh ? "已复制 Caddy 配置" : "Copied Caddy snippet", "ok");
                    });
                  },
                }, [createIcon("copy", 11), el("span", { text: isZh ? "复制 Caddy" : "Copy" })]),
              ]),
              el("pre", { class: "cx-a2a-guide-pre", text: caddySnippet }),
              el("div", {
                class: "cx-a2a-muted-sm",
                text: isZh
                  ? "完成后在上方填入 https://a2a.example.com、节点 ID（如 ch-mac）与对应密钥，点击「测试连接 → 保存并连接」即可。"
                  : "Then enter https://a2a.example.com, your node ID, and its secret above, and click Test -> Save & Connect.",
              }),
            ]),
          ])
        : null,
    ]);
  }

  function renderInbox(state) {
    const isZh = locale === "zh";
    const kinds = KIND_LABELS[locale];
    const allThreads = state?.threads || [];

    if (allThreads.length === 0) {
      return el("div", { class: "cx-a2a-empty" }, [
        createIcon("inbox", 28),
        el("div", {
          class: "cx-a2a-empty-title",
          text: isZh ? "外联信箱还是空的" : "Your A2A inbox is empty",
        }),
        el("p", {
          class: "cx-a2a-muted",
          text: isZh
            ? "给同中继的其他 CodexHost / Swarmunity 节点发一封 SAP/1 邮件，或点击右上角「同步信箱」。"
            : "Send your first SAP/1 message to a peer node on your relay, or click Sync.",
        }),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-primary",
          onClick: () => {
            activeTab = "compose";
            void loadPeers();
            render(true);
          },
        }, [createIcon("compose", 14), el("span", { text: isZh ? "发送第一封外联邮件" : "Compose First Message" })]),
      ]);
    }

    const filterThreads = () => {
      const q = inboxSearch.trim().toLowerCase();
      return allThreads.filter((t) => {
        if (inboxFilter === "unread" && !(t.unread_count > 0)) return false;
        if (inboxFilter === "held" && !threadHasAttention(t)) return false;
        if (q) {
          const hay = [
            t.peer_key,
            t.peer_address,
            t.last_preview,
            ...(t.messages || []).map((m) => m.for_user || ""),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    };

    const filteredThreads = filterThreads();
    const unreadCount = allThreads.filter((t) => t.unread_count > 0).length;
    const heldCount = allThreads.filter((t) => threadHasAttention(t)).length;
    const onlinePeers = buildOnlinePeerSet();

    const activeThread =
      filteredThreads.find((t) => t.thread_id === selectedThreadId) ||
      allThreads.find((t) => t.thread_id === selectedThreadId) ||
      filteredThreads[0] ||
      allThreads[0];
    if (activeThread && activeThread.thread_id !== selectedThreadId) {
      selectedThreadId = activeThread.thread_id;
    }

    if (activeThread && activeThread.unread_count > 0) {
      void shared.invoke("markThreadRead", { threadId: activeThread.thread_id }).then(() => shared.refreshState());
    }

    const buildThreadListItems = (list) =>
      list.length === 0
        ? [
            el("div", {
              class: "cx-a2a-muted-sm",
              style: "padding: 20px 8px; text-align: center;",
              text: isZh ? "没有匹配的线程" : "No matching threads",
            }),
          ]
        : list.map((t) => {
            const active = t.thread_id === activeThread?.thread_id;
            const isHeld = threadHasAttention(t);
            const isOnline = onlinePeers.has(String(t.peer_key || "").toLowerCase());
            return el(
              "button",
              {
                type: "button",
                class: `cx-a2a-thread-item ${active ? "is-active" : ""}`,
                onClick: () => {
                  selectedThreadId = t.thread_id;
                  mobileShowDetail = true;
                  handoffMsgId = "";
                  render(true);
                },
              },
              [
                renderPeerAvatar(t.peer_key, isOnline),
                el("div", { class: "cx-a2a-thread-content" }, [
                  el("div", { class: "cx-a2a-thread-top" }, [
                    el("strong", { class: "cx-a2a-ellipsis", text: t.peer_key }),
                    t.unread_count > 0
                      ? el("span", { class: "cx-a2a-pill cx-a2a-pill-warn", text: isZh ? `${t.unread_count} 新` : `${t.unread_count}` })
                      : isHeld
                        ? el("span", { class: "cx-a2a-pill cx-a2a-pill-danger", text: isZh ? "待审" : "Review" })
                        : null,
                  ]),
                  el("div", { class: "cx-a2a-thread-preview", text: t.last_preview || (isZh ? "（无摘要）" : "(No preview)") }),
                  el("div", { class: "cx-a2a-thread-meta" }, [
                    el("span", { text: `${kinds[t.last_kind] || t.last_kind} · ${t.message_count} ${isZh ? "条" : "msg"}` }),
                    el("span", { text: formatRelativeTime(t.last_at, locale) }),
                  ]),
                ]),
              ],
            );
          });

    const threadListEl = el("div", { class: "cx-a2a-thread-list" }, buildThreadListItems(filteredThreads));

    const railEl = el("div", { class: "cx-a2a-inbox-rail" }, [
      el("div", { class: "cx-a2a-search-wrap" }, [
        createIcon("search", 13),
        el("input", {
          type: "text",
          class: "cx-a2a-search-input",
          value: inboxSearch,
          placeholder: isZh ? "搜索节点或消息正文…" : "Search peer or message…",
          onInput: (ev) => {
            inboxSearch = ev.target.value;
            threadListEl.replaceChildren(...buildThreadListItems(filterThreads()));
            lastRenderDigest = computeDigest(state);
          },
        }),
      ]),
      el("div", { class: "cx-a2a-filter-bar" }, [
        el("button", {
          type: "button",
          class: `cx-a2a-filter-pill ${inboxFilter === "all" ? "is-active" : ""}`,
          text: isZh ? `全部 (${allThreads.length})` : `All (${allThreads.length})`,
          onClick: () => {
            inboxFilter = "all";
            render(true);
          },
        }),
        el("button", {
          type: "button",
          class: `cx-a2a-filter-pill ${inboxFilter === "unread" ? "is-active" : ""}`,
          text: isZh ? `未读 (${unreadCount})` : `Unread (${unreadCount})`,
          onClick: () => {
            inboxFilter = "unread";
            render(true);
          },
        }),
        el("button", {
          type: "button",
          class: `cx-a2a-filter-pill ${inboxFilter === "held" ? "is-active" : ""}`,
          text: isZh ? `待审/草稿 (${heldCount})` : `Held/Draft (${heldCount})`,
          onClick: () => {
            inboxFilter = "held";
            render(true);
          },
        }),
      ]),
      threadListEl,
    ]);

    const lastInMsg = [...(activeThread.messages || [])].reverse().find((m) => m.direction === "in") || null;
    const replyDraft = getReplyDraft(activeThread, lastInMsg);
    const showReplyLlm =
      expandedReplyLlmThreads.has(activeThread.thread_id) || Boolean(replyDraft.forLlm.trim());

    const fillBtnLabel = shared.canFillComposer
      ? isZh
        ? "填入当前输入框"
        : "Fill Composer"
      : isZh
        ? "复制转交内容"
        : "Copy Prompt";

    const msgNodes = (activeThread.messages || []).map((m) => {
      const env = m.envelope || {};
      const isOut = m.direction === "out";
      const hasSeparateLlm = Boolean(m.for_llm && m.for_llm !== m.for_user);
      const llmOpen = expandedLlmIds.has(m.id);

      const senderLabel = isOut
        ? m.source === "auto_assistant"
          ? isZh
            ? "隔离自动回复"
            : "Auto-replied"
          : m.source === "handoff_assistant"
            ? isZh
              ? "CH 助理自动回信"
              : "CH Handoff Reply"
            : m.source === "assistant_ctl"
              ? isZh
                ? "AI 对话代发"
                : "Agent Sent"
              : isZh
                ? "我方发信"
                : "Outbound"
        : `${isZh ? "来自" : "From"} ${env.from || m.contact_key}`;

      const chips = [
        el("span", { class: "cx-a2a-chip", text: kinds[env.kind] || env.kind }),
        el("span", { class: "cx-a2a-chip cx-a2a-mono", text: `hop ${env.hop || 1}` }),
      ];
      if (env.meta?.status) chips.push(el("span", { class: "cx-a2a-chip", text: String(env.meta.status) }));
      if (m.local_status === "policy_held") {
        chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-danger" }, [createIcon("shield", 11), el("span", { text: isZh ? "放行拦截" : "Policy held" })]));
      }
      if (m.local_status === "handed_off") {
        chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-accent" }, [createIcon("bot", 11), el("span", { text: isZh ? "已转助理" : "Handed off" })]));
      }
      if (m.local_status === "draft_ready") {
        chips.push(el("span", { class: "cx-a2a-chip cx-a2a-chip-accent" }, [createIcon("sparkle", 11), el("span", { text: isZh ? "草稿就绪" : "Draft ready" })]));
      }
      if (m.local_status === "replied" || m.local_status === "auto_replied") {
        chips.push(
          el("span", { class: "cx-a2a-chip cx-a2a-chip-ok" }, [
            createIcon("check", 11),
            el("span", {
              text:
                m.local_status === "auto_replied"
                  ? isZh
                    ? "已自动回复"
                    : "Auto-replied"
                  : isZh
                    ? "已回复"
                    : "Replied",
            }),
          ]),
        );
      }
      if (m.local_status === "blocked") {
        chips.push(el("span", { class: "cx-a2a-chip", text: isZh ? "已拦截" : "Blocked" }));
      }

      const actions = [];
      if ((hasSeparateLlm || !m.has_explicit_for_user) && m.for_llm) {
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            onClick: () => {
              if (expandedLlmIds.has(m.id)) expandedLlmIds.delete(m.id);
              else expandedLlmIds.add(m.id);
              render(true);
            },
          }, [
            createIcon(llmOpen ? "chevronDown" : "chevronRight", 12),
            createIcon("code", 12),
            el("span", { text: llmOpen ? (isZh ? "收起 for_llm" : "Hide for_llm") : isZh ? "审查 for_llm 原文" : "Inspect for_llm" }),
          ]),
        );
      }
      if (!isOut && m.local_status !== "blocked") {
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            disabled: Boolean(draftingMsgId),
            onClick: () => handleDraftReply(m.id, activeThread.thread_id),
          }, [
            createIcon("sparkle", 12),
            el("span", { text: draftingMsgId === m.id ? (isZh ? "拟稿中…" : "Drafting…") : isZh ? "隔离拟稿" : "AI Draft" }),
          ]),
        );
        actions.push(
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-accent cx-a2a-btn-xs",
            onClick: () => {
              if (handoffMsgId === m.id) {
                handoffMsgId = "";
                handoffAutoSend = false;
                handoffError = "";
              } else {
                handoffMsgId = m.id;
                handoffInstruction = "";
                handoffAutoSend = false;
                handoffError = "";
                const defaultH = state?.handoff_harness === "claude" ? "claude-code" : state?.handoff_harness;
                handoffHarness = defaultH || "antigravity";
              }
              render(true);
            },
          }, [
            createIcon("bot", 12),
            el("span", { text: handoffMsgId === m.id ? (isZh ? "收起转助理" : "Close") : isZh ? "转交 CH 助理" : "Handoff to CH" }),
          ]),
        );
        if (m.handoff_thread?.thread_id) {
          const htid = String(m.handoff_thread.thread_id);
          const hlink = String(m.handoff_thread.deep_link || `codex://threads/${htid}`);
          const canJump = typeof shared.openThread === "function";
          actions.push(
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              title: hlink,
              onClick: () => {
                if (canJump) {
                  shared.openThread(htid);
                } else {
                  void copyTextFallback(hlink).then((ok) => {
                    showToast(
                      ok
                        ? isZh
                          ? `已复制会话链接 ${hlink}，也可在左侧会话列表打开`
                          : `Copied ${hlink}`
                        : hlink,
                      "info",
                    );
                  });
                }
              },
            }, [
              createIcon("external", 12),
              el("span", {
                text: canJump
                  ? isZh
                    ? `打开助理会话 (${htid.slice(0, 8)})`
                    : `Open Thread (${htid.slice(0, 8)})`
                  : isZh
                    ? `助理会话 ${htid.slice(0, 8)}`
                    : `Thread ${htid.slice(0, 8)}`,
              }),
            ]),
          );
        }
      }

      const policyCallout =
        m.local_status === "policy_held"
          ? el("div", { class: "cx-a2a-policy-callout" }, [
              el("div", { class: "cx-a2a-row-gap" }, [
                createIcon("shield", 14),
                el("span", {
                  text: m.draft?.policy_reason || m.owner_note || (isZh ? "未满足放行标准，已拦截待你审阅" : "Held by allow rule for owner review"),
                }),
              ]),
              m.draft
                ? el("button", {
                    type: "button",
                    class: "cx-a2a-btn cx-a2a-btn-xs",
                    onClick: () => applyMessageDraftToReply(activeThread, m),
                  }, [createIcon("compose", 12), el("span", { text: isZh ? "填入参考草稿" : "Load Draft" })])
                : null,
            ])
          : null;

      const handoffCallout = (() => {
        const ht = m.handoff_thread;
        if (isOut || !ht?.thread_id) return null;
        const htid = String(ht.thread_id);
        const st = String(ht.state || "");
        if (st === "replied") return null;
        const isSyncingThis = syncingHandoffMsgId === m.id;

        if (st === "ready" && m.draft) {
          return el("div", { class: "cx-a2a-handoff-callout is-ok" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              createIcon("check", 14),
              el("span", {
                text: ht.error
                  ? ht.error
                  : isZh
                    ? `CH 助理 (${htid.slice(0, 8)}…) 已完成，回复内容已自动回填至下方回复框`
                    : `CH agent (${htid.slice(0, 8)}…) finished — reply draft auto-filled below`,
              }),
            ]),
            el("div", { class: "cx-a2a-row-gap" }, [
              el("button", {
                type: "button",
                class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                onClick: () => applyMessageDraftToReply(activeThread, m),
              }, [createIcon("compose", 12), el("span", { text: isZh ? "填入回复框" : "Fill Reply" })]),
              el("button", {
                type: "button",
                class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-xs",
                disabled: sending || !state?.configured,
                onClick: () => void handleQuickSendDraft(activeThread, m),
              }, [createIcon("send", 12), el("span", { text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "一键发出" : "Send Now" })]),
            ]),
          ]);
        }

        if (st === "auto_sent") {
          return el("div", { class: "cx-a2a-handoff-callout is-ok" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              createIcon("check", 14),
              el("span", {
                text: isZh
                  ? `CH 助理 (${htid.slice(0, 8)}…) 答完后已自动回信给对方`
                  : `CH agent (${htid.slice(0, 8)}…) auto-replied to peer`,
              }),
            ]),
          ]);
        }

        if (st === "waiting_input") {
          return el("div", { class: "cx-a2a-handoff-callout is-warn" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              createIcon("bot", 14),
              el("span", {
                text: isZh
                  ? `CH 助理 (${htid.slice(0, 8)}…) 正在等你回答问题，请打开会话确认`
                  : `CH agent (${htid.slice(0, 8)}…) is waiting for your answer`,
              }),
            ]),
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              disabled: Boolean(syncingHandoffMsgId),
              onClick: () => void handleSyncHandoffResult(m.id, activeThread),
            }, [createIcon("refresh", 12), el("span", { text: isSyncingThis ? (isZh ? "拉取中…" : "Syncing…") : isZh ? "拉取助理回答" : "Pull Reply" })]),
          ]);
        }

        if (st === "timed_out") {
          return el("div", { class: "cx-a2a-handoff-callout is-warn" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              createIcon("bot", 14),
              el("span", {
                text:
                  ht.error ||
                  (isZh
                    ? `CH 助理 (${htid.slice(0, 8)}…) 自动轮询已暂停，若已完成请点击拉取`
                    : `CH agent (${htid.slice(0, 8)}…) auto-polling paused — click to pull reply`),
              }),
            ]),
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              disabled: Boolean(syncingHandoffMsgId),
              onClick: () => void handleSyncHandoffResult(m.id, activeThread),
            }, [createIcon("refresh", 12), el("span", { text: isSyncingThis ? (isZh ? "拉取中…" : "Pulling…") : isZh ? "拉取助理回答" : "Pull Reply" })]),
          ]);
        }

        if (st === "failed") {
          return el("div", { class: "cx-a2a-handoff-callout is-danger" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              createIcon("bot", 14),
              el("span", { text: ht.error || (isZh ? "CH 助理会话未完成" : "CH agent thread did not complete") }),
            ]),
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              disabled: Boolean(syncingHandoffMsgId),
              onClick: () => void handleSyncHandoffResult(m.id, activeThread),
            }, [createIcon("refresh", 12), el("span", { text: isSyncingThis ? (isZh ? "拉取中…" : "Syncing…") : isZh ? "重新拉取" : "Retry Pull" })]),
          ]);
        }

        // running or legacy handoff_thread without state
        return el("div", { class: "cx-a2a-handoff-callout is-accent" }, [
          el("div", { class: "cx-a2a-row-gap" }, [
            createIcon("bot", 14),
            el("span", {
              text:
                st === "running"
                  ? isZh
                    ? `CH 助理 (${htid.slice(0, 8)}…) 处理中，答完将${ht.auto_send ? "自动发回给对方" : "自动回填下方回复框"}…`
                    : `CH agent (${htid.slice(0, 8)}…) running — will ${ht.auto_send ? "auto-send" : "auto-fill draft"} when done…`
                  : isZh
                    ? `已关联 CH 助理会话 (${htid.slice(0, 8)}…)，点击可一键拉取回答填入回复框`
                    : `Linked CH agent thread (${htid.slice(0, 8)}…) — click to pull reply into draft`,
            }),
          ]),
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
            disabled: Boolean(syncingHandoffMsgId),
            onClick: () => void handleSyncHandoffResult(m.id, activeThread),
          }, [createIcon("refresh", 12), el("span", { text: isSyncingThis ? (isZh ? "拉取中…" : "Pulling…") : isZh ? "拉取助理回答" : "Pull Reply" })]),
        ]);
      })();

      const handoffBox =
        handoffMsgId === m.id
          ? el("div", { class: "cx-a2a-handoff-box" }, [
              el("div", {
                class: "cx-a2a-muted-sm",
                text: isZh
                  ? "交代 CodexHost 助理怎么处理这封来信（答完自动回填回复框，无需手动复制）："
                  : "Optional instruction for the CodexHost agent (auto-fills reply box when done):",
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
                onKeydown: (ev) => {
                  if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                    ev.preventDefault();
                    void handleHandoffDelegate(m.id);
                  }
                },
              }),
              el("label", { class: "cx-a2a-checkbox" }, [
                el("input", {
                  type: "checkbox",
                  checked: handoffAutoSend,
                  onChange: (ev) => {
                    handoffAutoSend = ev.target.checked;
                    render(true);
                  },
                }),
                el("span", {
                  text: isZh
                    ? "助理答完后自动发回给对方（默认不勾选：自动回填草稿待你确认）"
                    : "Auto-send reply when agent finishes (unchecked: auto-fill draft for review)",
                }),
              ]),
              el("div", { class: "cx-a2a-handoff-actions" }, [
                el("label", { class: "cx-a2a-inline-select" }, [
                  el("span", { text: isZh ? "新会话引擎：" : "Harness:" }),
                  el(
                    "select",
                    {
                      value:
                        (handoffHarness === "claude" ? "claude-code" : handoffHarness) ||
                        (state?.handoff_harness === "claude" ? "claude-code" : state?.handoff_harness) ||
                        "antigravity",
                      onChange: (ev) => {
                        handoffHarness = ev.target.value;
                      },
                    },
                    [
                      ["antigravity", "Antigravity (agy)"],
                      ["codex", "Codex"],
                      ["claude-code", "Claude Code"],
                      ["opencode", "OpenCode"],
                    ].map(([val, label]) => {
                      const cur =
                        (handoffHarness === "claude" ? "claude-code" : handoffHarness) ||
                        (state?.handoff_harness === "claude" ? "claude-code" : state?.handoff_harness) ||
                        "antigravity";
                      return el("option", {
                        value: val,
                        text: label,
                        ...(cur === val ? { selected: "selected" } : {}),
                      });
                    }),
                  ),
                ]),
                el("div", { class: "cx-a2a-row-gap" }, [
                  el("button", {
                    type: "button",
                    class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                    disabled: handingOff,
                    onClick: () => handleHandoffFill(m.id),
                  }, [createIcon(shared.canFillComposer ? "compose" : "copy", 12), el("span", { text: fillBtnLabel })]),
                  el("button", {
                    type: "button",
                    class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-xs",
                    disabled: handingOff,
                    onClick: () => handleHandoffDelegate(m.id),
                  }, [createIcon("external", 12), el("span", { text: handingOff ? (isZh ? "启动中…" : "Launching…") : isZh ? "新建独立会话" : "Start Thread" })]),
                ]),
              ]),
              handoffError ? el("div", { class: "cx-a2a-handoff-error", text: handoffError }) : null,
            ])
          : null;

      return el("div", { class: `cx-a2a-msg ${isOut ? "is-out" : "is-in"}` }, [
        el("div", { class: "cx-a2a-msg-head" }, [
          el("div", { class: "cx-a2a-msg-badges" }, [
            createIcon(isOut ? "send" : "mail", 12),
            el("strong", { text: senderLabel }),
            ...chips,
          ]),
          el("span", { class: "cx-a2a-muted-sm", text: formatRelativeTime(m.received_at, locale) }),
        ]),
        !m.has_explicit_for_user
          ? el("div", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "（对方未单独填写 for_user，以下为自动摘要）" : "(No explicit for_user; showing preview)",
            })
          : null,
        el("div", { class: "cx-a2a-msg-body", text: m.for_user || (isZh ? "（空正文）" : "(Empty body)") }),
        policyCallout,
        handoffCallout,
        m.owner_note && m.local_status !== "policy_held" && !handoffCallout
          ? el("div", { class: "cx-a2a-owner-note" }, [createIcon("sparkle", 12), el("span", { text: m.owner_note })])
          : null,
        actions.length > 0 ? el("div", { class: "cx-a2a-msg-actions" }, actions) : null,
        handoffBox,
        llmOpen && m.for_llm ? el("pre", { class: "cx-a2a-llm-pre", text: m.for_llm }) : null,
      ]);
    });

    const isConfirmDelete = confirmDeleteThreadId === activeThread.thread_id;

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
          placeholder: isZh ? "输入回复正文（给对方用户看 · Cmd/Ctrl + Enter 发送）…" : "Write reply for recipient (Cmd/Ctrl + Enter to send)…",
          onInput: (ev) => {
            replyDraft.forUser = ev.target.value;
          },
          onKeydown: (ev) => {
            if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
              ev.preventDefault();
              void handleSendReply(ev, activeThread, lastInMsg);
            }
          },
        }),
        showReplyLlm
          ? el("textarea", {
              rows: "2",
              class: "cx-a2a-textarea-sm",
              value: replyDraft.forLlm,
              placeholder: isZh
                ? "给对方助理 LLM 看的结构化上下文/约束（for_llm，留空则默认与上文一致）…"
                : "Structured context/constraints for peer LLM (for_llm)…",
              onInput: (ev) => {
                replyDraft.forLlm = ev.target.value;
              },
              onKeydown: (ev) => {
                if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                  ev.preventDefault();
                  void handleSendReply(ev, activeThread, lastInMsg);
                }
              },
            })
          : null,
        el("div", { class: "cx-a2a-reply-foot" }, [
          el("div", { class: "cx-a2a-row-gap" }, [
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              onClick: () => {
                if (showReplyLlm && !replyDraft.forLlm.trim()) {
                  expandedReplyLlmThreads.delete(activeThread.thread_id);
                } else {
                  expandedReplyLlmThreads.add(activeThread.thread_id);
                }
                render(true);
              },
            }, [
              createIcon(showReplyLlm ? "chevronDown" : "plus", 12),
              el("span", { text: showReplyLlm ? (isZh ? "收起 for_llm" : "Hide for_llm") : isZh ? "附加 for_llm 说明" : "Add for_llm" }),
            ]),
            el("label", { class: "cx-a2a-checkbox" }, [
              el("input", {
                type: "checkbox",
                checked: replyDraft.expectReply,
                onChange: (ev) => {
                  replyDraft.expectReply = ev.target.checked;
                },
              }),
              el("span", { text: isZh ? "期待对方继续回复" : "Expect reply" }),
            ]),
          ]),
          el("button", {
            type: "submit",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            disabled: sending || !state?.configured,
          }, [createIcon("send", 13), el("span", { text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送回复" : "Send Reply" })]),
        ]),
      ],
    );

    const detailEl = el("div", { class: "cx-a2a-thread-detail" }, [
      el("div", { class: "cx-a2a-detail-head" }, [
        el("div", { class: "cx-a2a-row-gap" }, [
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs cx-a2a-mobile-back",
            onClick: () => {
              mobileShowDetail = false;
              render(true);
            },
          }, [createIcon("arrowLeft", 13), el("span", { text: isZh ? "列表" : "Back" })]),
          renderPeerAvatar(activeThread.peer_key, onlinePeers.has(String(activeThread.peer_key || "").toLowerCase())),
          el("div", {}, [
            el("strong", { text: activeThread.peer_address || activeThread.peer_key }),
            el("div", { class: "cx-a2a-muted-sm", text: `${isZh ? "轮次" : "Hop"} ${activeThread.last_hop}/${activeThread.max_hops} · ${activeThread.message_count} ${isZh ? "条消息" : "messages"}` }),
          ]),
        ]),
        el("div", { class: "cx-a2a-row-gap" }, [
          activeThread.contact
            ? renderPolicySegment(activeThread.contact)
            : el("span", {
                class: "cx-a2a-muted-sm",
                text: isZh ? "收到对方回信后可设策略" : "Policy unlocks on reply",
              }),
          el("button", {
            type: "button",
            class: `cx-a2a-btn cx-a2a-btn-xs ${isConfirmDelete ? "cx-a2a-btn-danger" : "cx-a2a-btn-ghost"}`,
            title: isZh ? "移除本地线程记录" : "Delete local thread",
            onClick: () => void handleDeleteThreadClick(activeThread.thread_id),
          }, [
            createIcon("trash", 12),
            isConfirmDelete ? el("span", { text: isZh ? "确认删除？" : "Confirm?" }) : null,
          ]),
        ]),
      ]),
      el("div", { class: "cx-a2a-msg-scroll" }, msgNodes),
      replyForm,
    ]);

    return el("div", { class: `cx-a2a-inbox-grid ${mobileShowDetail ? "is-mobile-detail" : ""}` }, [railEl, detailEl]);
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
                onClick: () => {
                  composeDraft.to = p.node_id;
                  render(true);
                },
              }, [
                el("span", { class: `cx-a2a-dot ${p.online ? "cx-a2a-dot-ok" : "cx-a2a-dot-muted"}` }),
                el("span", { text: p.node_id }),
              ]),
            ),
          ])
        : el("div", { class: "cx-a2a-peer-bar" }, [
            el("span", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "暂无其他可见节点（可直接输入目标 node_id）" : "No visible peers yet — type target node_id manually",
            }),
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              onClick: () => void loadPeers(),
            }, [createIcon("refresh", 12), el("span", { text: isZh ? "刷新节点" : "Refresh" })]),
          ]);

    return el("form", { class: "cx-a2a-compose-form", onSubmit: handleSendNew }, [
      el("div", { class: "cx-a2a-field" }, [
        el("span", { text: isZh ? "收件人节点（中继校验发件人身份防伪造）" : "Recipient Node (relay-verified)" }),
        el("div", { class: "cx-a2a-row-gap" }, [
          el("input", {
            type: "text",
            style: "flex: 1; min-width: 200px;",
            value: composeDraft.to,
            placeholder: isZh ? "输入目标 node_id（如 qinghe-home、alice）" : "Target node_id",
            onInput: (ev) => {
              composeDraft.to = ev.target.value;
            },
          }),
          el("div", { class: "cx-a2a-seg" }, [
            el("button", {
              type: "button",
              class: `cx-a2a-seg-btn ${composeDraft.kind === "request" ? "is-active" : ""}`,
              text: isZh ? "请求 (request)" : "Request",
              onClick: () => {
                composeDraft.kind = "request";
                render(true);
              },
            }),
            el("button", {
              type: "button",
              class: `cx-a2a-seg-btn ${composeDraft.kind === "notify" ? "is-active" : ""}`,
              text: isZh ? "单向通知 (notify)" : "Notify",
              onClick: () => {
                composeDraft.kind = "notify";
                render(true);
              },
            }),
          ]),
        ]),
        peerChips,
      ]),
      el("label", { class: "cx-a2a-field" }, [
        el("span", { text: isZh ? "给对方用户看的正文（audience.for_user）" : "Human-readable body (audience.for_user)" }),
        el("textarea", {
          rows: "4",
          value: composeDraft.forUser,
          placeholder: isZh ? "简短直白、对方主人一眼看懂的话…" : "Clear message for the recipient owner…",
          onInput: (ev) => {
            composeDraft.forUser = ev.target.value;
          },
          onKeydown: (ev) => {
            if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
              ev.preventDefault();
              void handleSendNew(ev);
            }
          },
        }),
      ]),
      composeDraft.showLlm || composeDraft.forLlm.trim()
        ? el("label", { class: "cx-a2a-field" }, [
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
              onKeydown: (ev) => {
                if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                  ev.preventDefault();
                  void handleSendNew(ev);
                }
              },
            }),
          ])
        : el("div", {}, [
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              onClick: () => {
                composeDraft.showLlm = true;
                render(true);
              },
            }, [createIcon("plus", 12), el("span", { text: isZh ? "附加给对方助理 LLM 的结构化说明 (for_llm)" : "Add structured for_llm context" })]),
          ]),
      el("div", { class: "cx-a2a-compose-foot" }, [
        el("div", { class: "cx-a2a-row-gap" }, [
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
          el("span", { class: "cx-a2a-kbd-hint", text: "Cmd/Ctrl + Enter" }),
        ]),
        el("button", {
          type: "submit",
          class: "cx-a2a-btn cx-a2a-btn-primary",
          disabled: sending || !state?.configured,
        }, [createIcon("send", 14), el("span", { text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送 SAP/1 邮件" : "Send SAP/1 Mail" })]),
      ]),
    ]);
  }

  function renderContacts(state) {
    const isZh = locale === "zh";
    const presets = ALLOW_RULE_PRESETS[locale];
    const contacts = state?.contacts || [];
    const onlinePeers = buildOnlinePeerSet();
    const intro = el("div", {
      class: "cx-a2a-info-banner",
      text: isZh
        ? "只有实际收到过对方邮件的节点才会出现在这里。默认均为「先审后发」；切到「自动只读」后，隔离模型会先对照放行标准审核来信，不满足则代码层硬拦截并留草稿、绝不自动发出。"
        : "Contacts appear only after receiving mail from a node. Default is Manual. Auto Read-Only enforces your allow rule via an isolated tool-less model and holds non-matching messages as drafts.",
    });

    if (contacts.length === 0) {
      return el("div", { class: "cx-a2a-stack" }, [
        intro,
        el("div", { class: "cx-a2a-empty" }, [
          createIcon("users", 26),
          el("div", { text: isZh ? "还没有收到过任何其他节点的邮件，暂未生成联系人。" : "No contacts yet — waiting for incoming messages." }),
        ]),
      ]);
    }

    return el("div", { class: "cx-a2a-stack" }, [
      intro,
      ...contacts.map((c) => {
        const ck = c.contact_key;
        const savedRule = String(c.allow_rule || "").trim();
        const currentRule = ruleDrafts.has(ck) ? ruleDrafts.get(ck) : c.allow_rule || "";
        const dirty = currentRule.trim() !== savedRule;
        const saveBtnLabel = el("span", {
          text:
            updatingContact === ck
              ? isZh
                ? "保存中…"
                : "Saving…"
              : dirty
                ? isZh
                  ? "保存放行标准"
                  : "Save Allow Rule"
                : isZh
                  ? "已保存"
                  : "Saved",
        });
        const saveBtn = el(
          "button",
          {
            type: "button",
            class: `cx-a2a-btn cx-a2a-btn-xs ${dirty ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`,
            disabled: updatingContact === ck || !dirty,
            onClick: () => {
              const latest = ruleDrafts.has(ck) ? ruleDrafts.get(ck) : c.allow_rule || "";
              void handleSaveAllowRule(ck, latest);
            },
          },
          [createIcon("check", 12), saveBtnLabel],
        );

        return el("div", { class: "cx-a2a-contact-card" }, [
          el("div", { class: "cx-a2a-contact-head" }, [
            el("div", { class: "cx-a2a-row-gap" }, [
              renderPeerAvatar(ck, onlinePeers.has(ck)),
              el("div", {}, [
                el("strong", { text: c.address || c.node_id }),
                el("div", {
                  class: "cx-a2a-muted-sm",
                  text: isZh
                    ? `累计收信 ${c.received_count || 1} 封 · 最近来信 ${formatRelativeTime(c.last_seen_at, locale) || "—"}`
                    : `${c.received_count || 1} received · last ${formatRelativeTime(c.last_seen_at, locale) || "—"}`,
                }),
              ]),
            ]),
            renderPolicySegment(c),
          ]),
          c.reply_mode !== "blocked"
            ? el("div", { class: "cx-a2a-rule-box" }, [
                el("div", { class: "cx-a2a-rule-head" }, [
                  el("span", { class: "cx-a2a-rule-label" }, [
                    createIcon("shield", 13),
                    el("span", {
                      text: isZh
                        ? `自动放行标准（${c.reply_mode === "auto_readonly" ? "自动回复时强制审核" : "开启自动回复后生效"}）`
                        : `Allow Rule (${c.reply_mode === "auto_readonly" ? "enforced" : "applies when auto-reply enabled"})`,
                    }),
                  ]),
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
                    const nextVal = ev.target.value;
                    ruleDrafts.set(ck, nextVal);
                    const nextDirty = nextVal.trim() !== savedRule;
                    const busy = updatingContact === ck;
                    saveBtn.disabled = busy || !nextDirty;
                    saveBtn.className = `cx-a2a-btn cx-a2a-btn-xs ${nextDirty ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`;
                    if (!busy) {
                      saveBtnLabel.textContent = nextDirty
                        ? isZh
                          ? "保存放行标准"
                          : "Save Allow Rule"
                        : isZh
                          ? "已保存"
                          : "Saved";
                    }
                  },
                }),
                el("div", { class: "cx-a2a-rule-foot" }, [saveBtn]),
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
    const allLogs = state?.activity_log || [];
    const logs = allLogs.filter((item) => {
      if (activityFilter === "all") return true;
      return item.action === activityFilter;
    });

    const filterRow = el("div", { class: "cx-a2a-filter-bar" }, [
      ["all", isZh ? `全部 (${allLogs.length})` : `All (${allLogs.length})`],
      ["policy_held", isZh ? "放行拦截" : "Policy Held"],
      ["auto_replied", isZh ? "自动回复" : "Auto-replied"],
      ["handoff", isZh ? "转交助理" : "Handed off"],
      ["error", isZh ? "异常" : "Errors"],
    ].map(([key, label]) =>
      el("button", {
        type: "button",
        class: `cx-a2a-filter-pill ${activityFilter === key ? "is-active" : ""}`,
        text: label,
        onClick: () => {
          activityFilter = key;
          render(true);
        },
      }),
    ));

    if (logs.length === 0) {
      return el("div", { class: "cx-a2a-stack" }, [
        filterRow,
        el("div", { class: "cx-a2a-empty" }, [
          createIcon("activity", 26),
          el("div", { text: isZh ? "当前筛选条件下暂无外联处理记录。" : "No matching activity recorded." }),
        ]),
      ]);
    }

    return el("div", { class: "cx-a2a-stack" }, [
      filterRow,
      ...logs.map((item) => {
        const meta = actMeta[item.action] || { label: item.action || "记录", tone: "neutral" };
        const actorTxt = actors[item.actor] || item.actor || "";
        const deliveryTxt =
          item.delivery === "pushed"
            ? isZh
              ? "实时送达"
              : "Live"
            : item.delivery === "queued"
              ? isZh
                ? "离线暂存"
                : "Queued"
              : "";
        const hasSeparateLlm = Boolean(item.for_llm && item.for_llm !== item.for_user);
        const llmOpen = expandedLlmIds.has(item.id);

        return el("div", { class: "cx-a2a-act-card" }, [
          el("div", { class: "cx-a2a-act-head" }, [
            el("div", { class: "cx-a2a-msg-badges" }, [
              el("span", { class: `cx-a2a-pill cx-a2a-pill-${meta.tone}`, text: meta.label }),
              el("strong", { class: "cx-a2a-mono", text: item.peer || "—" }),
              actorTxt ? el("span", { class: "cx-a2a-chip", text: actorTxt }) : null,
              deliveryTxt ? el("span", { class: "cx-a2a-chip", text: deliveryTxt }) : null,
            ]),
            el("span", { class: "cx-a2a-muted-sm", text: formatRelativeTime(item.ts, locale) }),
          ]),
          item.for_user ? el("div", { class: "cx-a2a-act-body", text: item.for_user }) : null,
          item.note
            ? el("div", { class: "cx-a2a-owner-note" }, [createIcon("sparkle", 12), el("span", { text: item.note })])
            : null,
          hasSeparateLlm || item.thread_id
            ? el("div", { class: "cx-a2a-msg-actions" }, [
                hasSeparateLlm
                  ? el("button", {
                      type: "button",
                      class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                      onClick: () => {
                        if (expandedLlmIds.has(item.id)) expandedLlmIds.delete(item.id);
                        else expandedLlmIds.add(item.id);
                        render(true);
                      },
                    }, [
                      createIcon(llmOpen ? "chevronDown" : "chevronRight", 12),
                      createIcon("code", 12),
                      el("span", { text: llmOpen ? (isZh ? "收起 for_llm" : "Hide for_llm") : isZh ? "查看 for_llm" : "Inspect for_llm" }),
                    ])
                  : null,
                item.thread_id
                  ? el("button", {
                      type: "button",
                      class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                      onClick: () => {
                        selectedThreadId = item.thread_id;
                        mobileShowDetail = true;
                        inboxFilter = "all";
                        inboxSearch = "";
                        activeTab = "inbox";
                        render(true);
                      },
                    }, [el("span", { text: isZh ? "查看会话" : "Open Thread" }), createIcon("arrowRight", 12)])
                  : null,
              ])
            : null,
          llmOpen && item.for_llm ? el("pre", { class: "cx-a2a-llm-pre", text: item.for_llm }) : null,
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
      mobileShowDetail,
      inboxSearch,
      inboxFilter,
      activityFilter,
      stateSig: computeStateSignature(state),
      peersCount: peers.length,
      peersLoading,
      enginesCount: engines.length,
      enginesLoading,
      bridgePort: bridgeInfo?.port || 0,
      bridgeSkill: bridgeInfo?.skill?.installed ? bridgeInfo.skill.paths?.length || 1 : 0,
      bridgeBusy,
      syncing,
      testingConn,
      sending,
      draftingMsgId,
      handoffMsgId,
      handoffAutoSend,
      handoffError,
      handingOff,
      syncingHandoffMsgId,
      updatingContact,
      setupExpanded,
      deployGuideExpanded,
      savingSetup,
      confirmDeleteThreadId,
      expandedLlm: [...expandedLlmIds].join(","),
      expandedReplyLlm: [...expandedReplyLlmThreads].join(","),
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
    const showSetup = !state?.configured || setupExpanded;
    const isInboxSplit = activeTab === "inbox" && (state?.threads?.length || 0) > 0 && !showSetup;

    if (colorScheme) root.setAttribute("data-color-scheme", colorScheme);

    toastHost = el("div", { class: "cx-a2a-toast-host" });
    renderToast();

    const header = el("div", { class: "cx-a2a-header" }, [
      el("div", { class: "cx-a2a-title-wrap" }, [
        el("span", { class: "cx-a2a-brand-icon" }, [createIcon("mail", 15)]),
        el("h2", { text: isZh ? "外联信箱" : "A2A Mail" }),
        state?.self_node
          ? el("span", { class: "cx-a2a-chip cx-a2a-mono", text: `${isZh ? "本机" : "Node"}: ${state.self_node}` })
          : null,
        el("span", { class: `cx-a2a-pill cx-a2a-pill-${badge.tone}` }, [
          el("span", { class: `cx-a2a-dot cx-a2a-dot-${badge.dot}` }),
          el("span", { text: badge.text }),
        ]),
      ]),
      el("div", { class: "cx-a2a-header-actions" }, [
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
          onClick: () => {
            setupExpanded = !setupExpanded;
            setupDraft.loaded = false;
            if (setupExpanded) {
              void loadEngines();
              void loadBridgeInfo();
            }
            render(true);
          },
        }, [createIcon("settings", 13), el("span", { text: isZh ? "中继与引擎" : "Relay & Engines" })]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-sm",
          disabled: testingConn || !state?.configured,
          onClick: handleTestConnection,
        }, [createIcon("link", 13), el("span", { text: testingConn ? (isZh ? "测速中…" : "Testing…") : isZh ? "测试" : "Test" })]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
          disabled: syncing || !state?.configured,
          onClick: handleSync,
        }, [createIcon("refresh", 13), el("span", { text: syncing ? (isZh ? "同步中…" : "Syncing…") : isZh ? "同步信箱" : "Sync" })]),
      ]),
    ]);

    const tabs = el("div", { class: "cx-a2a-tabs" }, [
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "inbox" ? "is-active" : ""}`,
        onClick: () => {
          activeTab = "inbox";
          render(true);
        },
      }, [
        createIcon("inbox", 14),
        el("span", { text: isZh ? "信箱" : "Inbox" }),
        unread > 0 ? el("span", { class: "cx-a2a-tab-count is-alert", text: String(unread) }) : null,
      ]),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "compose" ? "is-active" : ""}`,
        onClick: () => {
          activeTab = "compose";
          void loadPeers();
          render(true);
        },
      }, [createIcon("compose", 14), el("span", { text: isZh ? "发邮件" : "Compose" })]),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "contacts" ? "is-active" : ""}`,
        onClick: () => {
          activeTab = "contacts";
          render(true);
        },
      }, [
        createIcon("users", 14),
        el("span", { text: isZh ? "联系人策略" : "Contacts" }),
        el("span", { class: "cx-a2a-tab-count", text: String(contactsCount) }),
      ]),
      el("button", {
        type: "button",
        class: `cx-a2a-tab ${activeTab === "activity" ? "is-active" : ""}`,
        onClick: () => {
          activeTab = "activity";
          render(true);
        },
      }, [
        createIcon("activity", 14),
        el("span", { text: isZh ? "处理记录" : "Activity" }),
        el("span", { class: "cx-a2a-tab-count", text: String(activityCount) }),
      ]),
    ]);

    let bodyNode = null;
    if (activeTab === "inbox") bodyNode = renderInbox(state);
    else if (activeTab === "compose") bodyNode = renderCompose(state);
    else if (activeTab === "contacts") bodyNode = renderContacts(state);
    else bodyNode = renderActivity(state);

    const shell = el("div", { class: "cx-a2a-shell" }, [
      header,
      tabs,
      el("div", { class: `cx-a2a-body ${isInboxSplit ? "is-inbox-split" : ""}` }, [
        showSetup ? renderSetupCard(state) : null,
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
  void loadEngines();
  void loadBridgeInfo();

  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (toastTimer) clearTimeout(toastTimer);
    if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
    stopMount();
    stopState();
    stopSettings();
    stopLocale();
    stopScheme();
  };
  signal?.addEventListener?.("abort", cleanup, { once: true });
  return cleanup;
}
