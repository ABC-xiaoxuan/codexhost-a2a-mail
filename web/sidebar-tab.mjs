import { copyToClipboard, fillActiveComposer } from "./composer.mjs";
import { KIND_LABELS, detectLocale, formatRelativeTime } from "../shared/i18n.mjs";
import { avatarToneForPeer, createIcon, peerInitials } from "../shared/icons.mjs";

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

  let viewMode = "list"; // list | detail | compose
  let selectedThreadId = "";
  let syncing = false;
  let sending = false;
  let drafting = false;
  let handingOff = false;
  let syncingHandoff = false;
  let quickReplyText = "";
  let quickReplyDraftKey = "";
  let composeTo = "";
  let composeText = "";
  let composeKind = "request";
  let peers = [];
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
    }, tone === "error" ? 5400 : 3400);
    render(true);
  }

  async function loadPeers() {
    try {
      const res = await shared.invoke("listPeers", {});
      peers = Array.isArray(res?.peers) ? res.peers : [];
      render(true);
    } catch {
      peers = [];
    }
  }

  async function handleSync() {
    if (syncing) return;
    syncing = true;
    render(true);
    try {
      const res = await shared.invoke("syncNow", {});
      await shared.refreshState();
      void loadPeers();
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

  async function handleQuickDraft(msgId) {
    if (drafting || !msgId) return;
    drafting = true;
    render(true);
    try {
      const res = await shared.invoke("draftReply", { msgId });
      if (res?.draft?.for_user) {
        quickReplyText = res.draft.for_user;
        flash(isZh ? "已生成参考草稿，请审阅后发送" : "Draft loaded below", "ok");
      }
      await shared.refreshState();
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      drafting = false;
      render(true);
    }
  }

  async function handleQuickPullHandoff(msgId) {
    if (syncingHandoff || !msgId) return;
    syncingHandoff = true;
    render(true);
    try {
      const res = await shared.invoke("syncHandoffResult", { msgId });
      await shared.refreshState();
      if (res?.draft?.for_user) {
        quickReplyText = res.draft.for_user;
        quickReplyDraftKey = `${msgId}:${res.draft.generated_at || ""}`;
        flash(isZh ? "已拉取助理回复填入下方" : "Loaded agent reply below", "ok");
      } else if (res?.state === "auto_sent") {
        flash(isZh ? "助理已自动回信" : "Agent auto-replied", "ok");
      } else if (res?.state === "running") {
        flash(isZh ? "助理仍在处理中…" : "Agent still running…", "info");
      } else if (res?.state === "waiting_input") {
        flash(isZh ? "助理等你回答问题" : "Agent waiting for input", "warn");
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      syncingHandoff = false;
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
        const tid = String(
          res?.handoff_thread?.thread_id || res?.delegated?.threadId || res?.delegated?.thread?.id || "",
        ).trim();
        if (tid && typeof shared.openThread === "function") {
          shared.openThread(tid);
        }
        flash(
          tid
            ? isZh
              ? `已新建会话 (${tid.slice(0, 8)}…)`
              : `Started thread (${tid.slice(0, 8)}…)`
            : isZh
              ? "已新建独立会话"
              : "Delegated thread started",
          "ok",
        );
      } else {
        const res = await shared.invoke("prepareHandoff", { msgId, instruction: "" });
        const filled = fillActiveComposer(res.prompt);
        if (filled) {
          flash(isZh ? "已填入当前对话输入框" : "Inserted into composer", "ok");
        } else if (await copyToClipboard(res.prompt)) {
          flash(isZh ? "已复制到剪贴板" : "Copied to clipboard", "ok");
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
    e?.preventDefault?.();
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
        res.pushed ? (isZh ? "回复已实时送达" : "Reply delivered") : isZh ? "回复已入离线信箱" : "Reply queued",
        "ok",
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err), "error");
    } finally {
      sending = false;
      render(true);
    }
  }

  async function handleQuickCompose(e) {
    e?.preventDefault?.();
    if (sending) return;
    if (!composeTo.trim() || !composeText.trim()) {
      flash(isZh ? "请填写收件人节点和正文" : "Enter recipient and message", "warn");
      return;
    }
    sending = true;
    render(true);
    try {
      const res = await shared.invoke("sendMessage", {
        to: composeTo.trim(),
        kind: composeKind,
        forUser: composeText.trim(),
        forLlm: "",
        expectReply: composeKind !== "notify",
        source: "user",
      });
      composeText = "";
      selectedThreadId = res.thread_id || "";
      viewMode = "detail";
      await shared.refreshState();
      flash(
        res.pushed ? (isZh ? "已实时送达" : "Delivered live") : isZh ? "已存中继离线信箱" : "Queued on relay",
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
      viewMode,
      configured: state?.configured,
      node: state?.self_node,
      ws: state?.ws?.status,
      unread: state?.unread_count,
      threads: (state?.threads || []).map((t) => {
        const lastIn = [...(t.messages || [])].reverse().find((m) => m.direction === "in");
        return `${t.thread_id}:${t.message_count}:${t.unread_count}:${lastIn?.local_status || ""}:${lastIn?.draft?.generated_at || ""}:${lastIn?.handoff_thread?.state || ""}:${lastIn?.handoff_thread?.updated_at || ""}`;
      }),
      peersCount: peers.length,
      selectedThreadId,
      syncing,
      sending,
      drafting,
      handingOff,
      syncingHandoff,
      showLlm,
      feedbackText,
      composeKind,
      composeTo,
    });
    if (!force && (digest === lastDigest || isTyping())) return;
    lastDigest = digest;

    const threads = state?.threads || [];
    const selected = threads.find((t) => t.thread_id === selectedThreadId) || null;
    const unread = Number(state?.unread_count || 0);

    const topBar = el("div", { class: "cx-a2a-sb-head" }, [
      el("div", { class: "cx-a2a-row-gap" }, [
        createIcon("mail", 14),
        el("strong", { text: isZh ? "外联信箱" : "A2A Mail" }),
        unread > 0 ? el("span", { class: "cx-a2a-pill cx-a2a-pill-warn", text: String(unread) }) : null,
      ]),
      el("div", { class: "cx-a2a-row-gap" }, [
        state?.configured
          ? el("button", {
              type: "button",
              class: `cx-a2a-btn cx-a2a-btn-xs ${viewMode === "compose" ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`,
              title: isZh ? "快速发信" : "New mail",
              onClick: () => {
                viewMode = viewMode === "compose" ? "list" : "compose";
                if (viewMode === "compose") void loadPeers();
                render(true);
              },
            }, [createIcon("compose", 12)])
          : null,
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          disabled: syncing || !state?.configured,
          title: isZh ? "同步信箱" : "Sync",
          onClick: handleSync,
        }, [createIcon("refresh", 12)]),
        el("button", {
          type: "button",
          class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
          text: isZh ? "完整" : "Full",
          onClick: () => shared.openMainPanel(),
        }),
      ]),
    ]);

    const statusLine = el("div", { class: "cx-a2a-sb-status" }, [
      el("div", { class: "cx-a2a-row-gap" }, [
        el("span", {
          class: `cx-a2a-dot ${state?.ws?.status === "connected" ? "cx-a2a-dot-ok" : state?.configured ? "cx-a2a-dot-warn" : "cx-a2a-dot-muted"}`,
        }),
        el("span", {
          class: "cx-a2a-muted-sm cx-a2a-mono",
          text: state?.configured ? state.self_node : isZh ? "未配置独立中继" : "Relay not set",
        }),
      ]),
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
          createIcon("settings", 22),
          el("p", {
            class: "cx-a2a-muted-sm",
            text: isZh
              ? "请打开完整面板配置 CH 专属中继地址、节点 ID 与密钥。"
              : "Open the full panel to configure your dedicated relay server.",
          }),
          el("button", {
            type: "button",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            onClick: () => shared.openMainPanel(),
          }, [createIcon("settings", 13), el("span", { text: isZh ? "去配置中继" : "Configure Relay" })]),
        ]),
      );
      return;
    }

    if (viewMode === "compose") {
      root.replaceChildren(
        topBar,
        statusLine,
        feedbackNode,
        el("form", { class: "cx-a2a-sb-compose", onSubmit: handleQuickCompose }, [
          el("div", { class: "cx-a2a-sb-back" }, [
            el("button", {
              type: "button",
              class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
              onClick: () => {
                viewMode = "list";
                render(true);
              },
            }, [createIcon("arrowLeft", 12), el("span", { text: isZh ? "返回" : "Back" })]),
            el("strong", { text: isZh ? "快速发外联邮件" : "Quick Compose" }),
          ]),
          el("input", {
            type: "text",
            value: composeTo,
            placeholder: isZh ? "收件人 node_id…" : "Recipient node_id…",
            onInput: (ev) => {
              composeTo = ev.target.value;
            },
          }),
          peers.length > 0
            ? el(
                "div",
                { class: "cx-a2a-peer-bar" },
                peers.map((p) =>
                  el("button", {
                    type: "button",
                    class: `cx-a2a-btn cx-a2a-btn-xs ${composeTo === p.node_id ? "cx-a2a-btn-primary" : "cx-a2a-btn-ghost"}`,
                    onClick: () => {
                      composeTo = p.node_id;
                      render(true);
                    },
                  }, [
                    el("span", { class: `cx-a2a-dot ${p.online ? "cx-a2a-dot-ok" : "cx-a2a-dot-muted"}` }),
                    el("span", { text: p.node_id }),
                  ]),
                ),
              )
            : null,
          el("div", { class: "cx-a2a-seg" }, [
            el("button", {
              type: "button",
              class: `cx-a2a-seg-btn ${composeKind === "request" ? "is-active" : ""}`,
              text: isZh ? "请求" : "Request",
              onClick: () => {
                composeKind = "request";
                render(true);
              },
            }),
            el("button", {
              type: "button",
              class: `cx-a2a-seg-btn ${composeKind === "notify" ? "is-active" : ""}`,
              text: isZh ? "通知" : "Notify",
              onClick: () => {
                composeKind = "notify";
                render(true);
              },
            }),
          ]),
          el("textarea", {
            rows: "4",
            value: composeText,
            placeholder: isZh ? "输入正文（Cmd/Ctrl + Enter 发送）…" : "Write message (Cmd/Ctrl + Enter)…",
            onInput: (ev) => {
              composeText = ev.target.value;
            },
            onKeydown: (ev) => {
              if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                ev.preventDefault();
                void handleQuickCompose(ev);
              }
            },
          }),
          el("button", {
            type: "submit",
            class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-sm",
            disabled: sending,
          }, [createIcon("send", 13), el("span", { text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送" : "Send" })]),
        ]),
      );
      return;
    }

    if (viewMode === "detail" && selected) {
      if (selected.unread_count > 0) {
        void shared.invoke("markThreadRead", { threadId: selected.thread_id }).then(() => shared.refreshState());
      }
      const lastIn = [...(selected.messages || [])].reverse().find((m) => m.direction === "in") || null;
      const draftKey = lastIn?.draft ? `${lastIn.id}:${lastIn.draft.generated_at || ""}` : "";
      if (lastIn?.draft?.for_user && quickReplyDraftKey !== draftKey && !quickReplyText.trim()) {
        quickReplyText = lastIn.draft.for_user;
        quickReplyDraftKey = draftKey;
      }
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
              onClick: () => {
                viewMode = "list";
                selectedThreadId = "";
                showLlm = false;
                render(true);
              },
            }, [createIcon("arrowLeft", 12), el("span", { text: isZh ? "返回" : "Back" })]),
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
                      onClick: () => {
                        showLlm = !showLlm;
                        render(true);
                      },
                    }, [
                      createIcon(showLlm ? "chevronDown" : "chevronRight", 11),
                      el("span", { text: showLlm ? (isZh ? "收起 for_llm" : "Hide for_llm") : isZh ? "看 for_llm" : "for_llm" }),
                    ])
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
                  onClick: () => handleQuickHandoff(lastIn.id, "fill"),
                }, [createIcon("compose", 12), el("span", { text: isZh ? "填入输入框" : "Fill" })]),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  disabled: handingOff,
                  onClick: () => handleQuickHandoff(lastIn.id, "delegate"),
                }, [createIcon("external", 12), el("span", { text: isZh ? "新建会话" : "Delegate" })]),
                el("button", {
                  type: "button",
                  class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                  disabled: drafting,
                  onClick: () => handleQuickDraft(lastIn.id),
                }, [createIcon("sparkle", 12), el("span", { text: drafting ? "…" : isZh ? "拟稿" : "Draft" })]),
                lastIn.handoff_thread?.thread_id
                  ? el("button", {
                      type: "button",
                      class: "cx-a2a-btn cx-a2a-btn-ghost cx-a2a-btn-xs",
                      disabled: syncingHandoff,
                      onClick: () => handleQuickPullHandoff(lastIn.id),
                    }, [createIcon("refresh", 12), el("span", { text: syncingHandoff ? "…" : isZh ? "拉取答案" : "Pull" })])
                  : null,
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
                placeholder: isZh ? "快速回复（Cmd/Ctrl + Enter）…" : "Quick reply (Cmd/Ctrl + Enter)…",
                onInput: (ev) => {
                  quickReplyText = ev.target.value;
                },
                onKeydown: (ev) => {
                  if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                    ev.preventDefault();
                    void handleQuickReply(ev, selected, lastIn);
                  }
                },
              }),
              el("button", {
                type: "submit",
                class: "cx-a2a-btn cx-a2a-btn-primary cx-a2a-btn-xs",
                disabled: sending,
              }, [createIcon("send", 12), el("span", { text: sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送" : "Send" })]),
            ],
          ),
        ]),
      );
      return;
    }

    const listEl =
      threads.length === 0
        ? el("div", { class: "cx-a2a-sb-empty" }, [
            createIcon("inbox", 22),
            el("p", {
              class: "cx-a2a-muted-sm",
              text: isZh ? "暂无外联线程，点右上角图标可快速发信。" : "No threads yet. Click compose above.",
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
                    viewMode = "detail";
                    showLlm = false;
                    render(true);
                  },
                },
                [
                  el("div", { class: `cx-a2a-avatar cx-a2a-avatar-${avatarToneForPeer(t.peer_key)}` }, [
                    el("span", { text: peerInitials(t.peer_key) }),
                  ]),
                  el("div", { class: "cx-a2a-thread-content" }, [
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
