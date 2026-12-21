import { copyToClipboard, fillActiveComposer } from "./composer.mjs";
import { KIND_LABELS, detectLocale, formatRelativeTime } from "../shared/i18n.mjs";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "class") node.className = String(val);
    else if (key === "text") node.textContent = String(val);
    else if (key === "disabled") node.disabled = Boolean(val);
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

export function renderSidebarTab(container, context, shared) {
  const locale = detectLocale();
  const isZh = locale === "zh";
  const kinds = KIND_LABELS[locale];

  let selectedThreadId = "";
  let syncing = false;
  let sending = false;
  let handingOff = false;
  let quickReplyText = "";
  let feedbackText = "";
  let feedbackTone = "info";
  let feedbackTimer = null;
  let showLlm = false;
  let lastDigest = "";
  let destroyed = false;

  const root = el("div", { class: "cx-a2a-root cx-a2a-sidebar" });
  container.replaceChildren(root);

  function flash(text, tone = "info") {
    feedbackText = text;
    feedbackTone = tone;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      feedbackText = "";
      render(true);
    }, 3200);
    render(true);
  }

  async function handleSync() {
    if (syncing) return;
    syncing = true;
    render(true);
    try {
      const res = await shared.invoke("syncNow", {});
      await shared.refreshState();
      flash(
        res?.ok
          ? res.pulled > 0
            ? isZh
              ? `已拉取 ${res.pulled} 封新信`
              : `Pulled ${res.pulled} new`
            : isZh
              ? "已同步，暂无新信"
              : "Up to date"
          : res?.detail || (isZh ? "同步失败" : "Sync failed"),
        res?.ok ? "ok" : "error",
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      syncing = false;
      render(true);
    }
  }

  async function handleQuickHandoff(msgId, mode) {
    if (handingOff) return;
    handingOff = true;
    render(true);
    try {
      if (mode === "delegate") {
        const res = await shared.invoke("launchHandoffThread", {
          msgId,
          instruction: "",
          cwd: shared.getActiveCwd() || "",
        });
        await shared.refreshState();
        const tid = String(res?.delegated?.threadId || res?.delegated?.thread?.id || "").trim();
        if (tid && typeof shared.openThread === "function") {
          shared.openThread(tid);
        }
        flash(
          tid
            ? isZh
              ? `🚀 已新建会话 (${tid.slice(0, 8)}…)`
              : `Started thread (${tid.slice(0, 8)}…)`
            : isZh
              ? "🚀 已新建独立会话"
              : "Delegated thread started",
          "ok",
        );
      } else {
        const res = await shared.invoke("prepareHandoff", { msgId, instruction: "" });
        const filled = fillActiveComposer(res.prompt);
        if (filled) {
          flash(isZh ? "📥 已填入当前对话输入框" : "Inserted into composer", "ok");
        } else if (await copyToClipboard(res.prompt)) {
          flash(isZh ? "📋 已复制到剪贴板" : "Copied to clipboard", "ok");
        } else {
          flash(isZh ? "请打开一个会话后再点填入" : "Open a thread to fill composer", "warn");
        }
        await shared.refreshState();
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      handingOff = false;
      render(true);
    }
  }

  async function handleQuickReply(e, thread, lastInMsg) {
    e.preventDefault();
    if (sending || !quickReplyText.trim()) return;
    sending = true;
    render(true);
    try {
      const res = await shared.invoke("sendMessage", {
        to: thread.peer_address || thread.peer_key,
        kind: "reply",
        threadId: thread.thread_id,
        replyTo: lastInMsg?.id || null,
        forUser: quickReplyText.trim(),
        forLlm: "",
        expectReply: false,
        source: "user",
      });
      quickReplyText = "";
      await shared.refreshState();
      flash(
        res.pushed ? (isZh ? "✉️ 回复已实时送达" : "Reply delivered") : isZh ? "✉️ 回复已入离线信箱" : "Reply queued",
        "ok",
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      sending = false;
      render(true);
    }
  }

  function isTyping() {
    const a = document.activeElement;
    return Boolean(a && root.contains(a) && (a.tagName === "TEXTAREA" || a.tagName === "INPUT"));
  }

  function render(force = false) {
    if (destroyed) return;
    const state = shared.getState();
    const digest = JSON.stringify({
      configured: state?.configured,
      node: state?.self_node,
      ws: state?.ws?.status,
      unread: state?.unread_count,
      threads: (state?.threads || []).map((t) => `${t.thread_id}:${t.message_count}:${t.unread_count}`),
      selectedThreadId,
      syncing,
      sending,
      handingOff,
      showLlm,
      feedbackText,
    });
    if (!force && (digest === lastDigest || isTyping())) return;
    lastDigest = digest;

    const threads = state?.threads || [];
    const selected = threads.find((t) => t.thread_id === selectedThreadId) || null;
    const unread = Number(state?.unread_count || 0);

    const topBar = el("div", { class: "cx-a2a-sb-head" }, [
      el("div", { class: "cx-a2a-row-gap" }, [
        el("strong", { text: isZh ? "✉️ 外联信箱" : "✉️ A2A Mail" }),
        unread > 0 ? el("span", { class: "cx-a2a-pill cx-a2a-pill-warn", text: String(unread) }) : null,
      ]),
      el("div", { class: "cx-a2a-row-gap" }, [
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          disabled: syncing || !state?.configured,
          text: syncing ? "…" : "🔄",
          title: isZh ? "同步信箱" : "Sync",
          onClick: handleSync,
        }),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          text: isZh ? "完整面板" : "Full",
          onClick: () => shared.openMainPanel(),
        }),
      ]),
    ]);

    const statusLine = el("div", { class: "cx-a2a-sb-status" }, [
      el("span", {
        class: "cx-a2a-muted-sm cx-a2a-mono",
        text: state?.configured
          ? `${state.ws?.status === "connected" ? "🟢" : "⚪"} ${state.self_node}`
          : isZh
            ? "未配置独立中继"
            : "Relay not configured",
      }),
    ]);

    const feedbackNode = feedbackText
      ? el("div", { class: `cx-a2a-sb-flash cx-a2a-toast-${feedbackTone}`, text: feedbackText })
      : null;

    if (!state?.configured) {
      root.replaceChildren(
        topBar,
        statusLine,
        feedbackNode,
        el("div", { class: "cx-a2a-sb-empty" }, [
          el("p", {
            class: "cx-a2a-muted-sm",
            text: isZh
              ? "请打开完整面板或在插件设置里配置 CH 专属中继地址、节点 ID 与密钥。"
              : "Configure your dedicated relay URL, node ID, and secret in the full panel or extension settings.",
          }),
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            text: isZh ? "⚙️ 去配置中继" : "⚙️ Configure Relay",
            onClick: () => shared.openMainPanel(),
          }),
        ]),
      );
      return;
    }

    if (selected) {
      if (selected.unread_count > 0) {
        void shared.invoke("markThreadRead", { threadId: selected.thread_id }).then(() => shared.refreshState());
      }
      const lastIn = [...(selected.messages || [])].reverse().find((m) => m.direction === "in") || null;
      const recentMsgs = (selected.messages || []).slice(-6);

      root.replaceChildren(
        topBar,
        statusLine,
        feedbackNode,
        el("div", { class: "cx-a2a-sb-detail" }, [
          el("div", { class: "cx-a2a-sb-back" }, [
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              text: isZh ? "← 返回列表" : "← Back",
              onClick: () => {
                selectedThreadId = "";
                showLlm = false;
                render(true);
              },
            }),
            el("strong", { class: "cx-a2a-ellipsis", text: selected.peer_key }),
          ]),
          el(
            "div",
            { class: "cx-a2a-sb-msgs" },
            recentMsgs.map((m) => {
              const isOut = m.direction === "out";
              return el("div", { class: `cx-a2a-sb-msg ${isOut ? "is-out" : "is-in"}` }, [
                el("div", { class: "cx-a2a-sb-msg-meta" }, [
                  el("span", { text: isOut ? (isZh ? "我方" : "Me") : m.contact_key }),
                  el("span", { text: formatRelativeTime(m.received_at, locale) }),
                ]),
                el("div", { class: "cx-a2a-sb-msg-text", text: m.for_user || "—" }),
                !isOut && m.for_llm && m.for_llm !== m.for_user && m.id === lastIn?.id
                  ? el("button", {
                      type: "button",
                      class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                      text: showLlm ? (isZh ? "▾ 收起 for_llm" : "▾ Hide for_llm") : isZh ? "▸ 看 for_llm" : "▸ Inspect for_llm",
                      onClick: () => {
                        showLlm = !showLlm;
                        render(true);
                      },
                    })
                  : null,
                showLlm && m.id === lastIn?.id && m.for_llm
                  ? el("pre", { class: "cx-a2a-llm-pre", text: m.for_llm })
                  : null,
              ]);
            }),
          ),
          lastIn && lastIn.local_status !== "blocked"
            ? el("div", { class: "cx-a2a-sb-handoff" }, [
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-accent cx-a2a-btn-xs",
                  disabled: handingOff,
                  text: isZh ? "📥 填入当前输入框" : "📥 Fill Composer",
                  onClick: () => handleQuickHandoff(lastIn.id, "fill"),
                }),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  disabled: handingOff,
                  text: isZh ? "🚀 新建会话" : "🚀 Delegate",
                  onClick: () => handleQuickHandoff(lastIn.id, "delegate"),
                }),
              ])
            : null,
          el(
            "form",
            {
              class: "cx-a2a-sb-reply",
              onSubmit: (ev) => handleQuickReply(ev, selected, lastIn),
            },
            [
              el("textarea", {
                rows: "2",
                value: quickReplyText,
                placeholder: isZh ? "快速回复对方…" : "Quick reply…",
                onInput: (ev) => {
                  quickReplyText = ev.target.value;
                },
              }),
              el("button", {
                type: "submit",
                class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-xs",
                disabled: sending,
                text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "📤 发送" : "📤 Send",
              }),
            ],
          ),
        ]),
      );
      return;
    }

    const listEl =
      threads.length === 0
        ? el("div", { class: "cx-a2a-sb-empty" }, [
            el("p", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "暂无外联线程，可在完整面板发第一封信。" : "No threads yet.",
            }),
          ])
        : el(
            "div",
            { class: "cx-a2a-sb-list" },
            threads.map((t) =>
              el(
                "button",
                {
                  type: "button",
                  class: "cx-a2a-thread-item",
                  onClick: () => {
                    selectedThreadId = t.thread_id;
                    showLlm = false;
                    render(true);
                  },
                },
                [
                  el("div", { class: "cx-a2a-thread-top" }, [
                    el("strong", { class: "cx-a2a-ellipsis", text: t.peer_key }),
                    t.unread_count > 0
                      ? el("span", { class: "cx-a2a-pill cx-a2a-pill-warn", text: String(t.unread_count) })
                      : null,
                  ]),
                  el("div", { class: "cx-a2a-thread-preview", text: t.last_preview || "—" }),
                  el("div", { class: "cx-a2a-thread-meta" }, [
                    el("span", { text: `${kinds[t.last_kind] || t.last_kind} · ${t.message_count}` }),
                    el("span", { text: formatRelativeTime(t.last_at, locale) }),
                  ]),
                ],
              ),
            ),
          );

    root.replaceChildren(topBar, statusLine, feedbackNode, listEl);
  }

  const stopMount = shared.trackViewMounted();
  const stopState = shared.onStateChange(() => render(false));
  render(true);

  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    stopMount();
    stopState();
  };
  context?.signal?.addEventListener?.("abort", cleanup, { once: true });
  return cleanup;
}
