import { hostname as osHostname } from "node:os";
import { normalizeRelayHttpBase, normalizeRelayWsUrl } from "./sap.mjs";

const DEFAULT_HTTP_TIMEOUT_MS = 18_000;
const WS_RECONNECT_BASE_MS = 1_500;
const WS_RECONNECT_MAX_MS = 30_000;
const WS_PING_INTERVAL_MS = 25_000;
const PLUGIN_VERSION = "1.0.0";

export function buildRelayAuthHeaders(nodeId, secret) {
  return {
    "X-Swarmunity-Node": String(nodeId || "").trim(),
    "X-Swarmunity-Secret": String(secret || "").trim(),
  };
}

async function fetchJson(fetchFn, url, options = {}, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      ...options,
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      json,
      text,
    };
  } finally {
    clearTimeout(timer);
  }
}

export class RelayHttpClient {
  constructor({ fetchFn = globalThis.fetch } = {}) {
    this.fetchFn = fetchFn;
  }

  _requireConfig(conn) {
    const base = normalizeRelayHttpBase(conn?.relayUrl);
    const nodeId = String(conn?.nodeId || "").trim();
    const secret = String(conn?.tunnelSecret || "").trim();
    if (!base || !nodeId || !secret) {
      return null;
    }
    return { base, nodeId, secret };
  }

  async listPeers(conn) {
    const cfg = this._requireConfig(conn);
    if (!cfg) {
      return { ok: false, configured: false, peers: [], detail: "尚未配置中继连接信息" };
    }
    try {
      const res = await fetchJson(
        this.fetchFn,
        `${cfg.base}/relay/a2a/peers`,
        {
          method: "GET",
          headers: buildRelayAuthHeaders(cfg.nodeId, cfg.secret),
        },
        15_000,
      );
      if (res.status === 200 && res.json) {
        return {
          ok: true,
          configured: true,
          selfNode: cfg.nodeId,
          policy: String(res.json.policy || "open"),
          peers: Array.isArray(res.json.peers) ? res.json.peers : [],
        };
      }
      const detail = res.json?.detail || res.text.slice(0, 200) || `HTTP ${res.status}`;
      return { ok: false, configured: true, peers: [], detail: `中继返回 ${res.status}: ${detail}` };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        peers: [],
        detail: `查询中继节点失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async testConnection(conn) {
    const start = Date.now();
    const peerRes = await this.listPeers(conn);
    return {
      ...peerRes,
      latencyMs: Math.max(0, Date.now() - start),
    };
  }

  async fetchInbox(conn) {
    const cfg = this._requireConfig(conn);
    if (!cfg) {
      return { ok: false, configured: false, messages: [] };
    }
    try {
      const res = await fetchJson(
        this.fetchFn,
        `${cfg.base}/relay/a2a/inbox`,
        {
          method: "GET",
          headers: buildRelayAuthHeaders(cfg.nodeId, cfg.secret),
        },
        15_000,
      );
      if (res.status !== 200 || !res.json) {
        const detail = res.json?.detail || res.text.slice(0, 200) || `HTTP ${res.status}`;
        return { ok: false, configured: true, messages: [], detail };
      }
      return {
        ok: true,
        configured: true,
        messages: Array.isArray(res.json.messages) ? res.json.messages : [],
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        messages: [],
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async ackMessages(conn, ids) {
    const cfg = this._requireConfig(conn);
    if (!cfg || !Array.isArray(ids) || ids.length === 0) {
      return { ok: true, acked: 0 };
    }
    try {
      const res = await fetchJson(
        this.fetchFn,
        `${cfg.base}/relay/a2a/ack`,
        {
          method: "POST",
          headers: {
            ...buildRelayAuthHeaders(cfg.nodeId, cfg.secret),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ids }),
        },
        15_000,
      );
      if (res.status !== 200) {
        return { ok: false, acked: 0, detail: res.json?.detail || `HTTP ${res.status}` };
      }
      return { ok: true, acked: Number(res.json?.acked ?? ids.length) };
    } catch (err) {
      return { ok: false, acked: 0, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendEnvelope(conn, envelope) {
    const cfg = this._requireConfig(conn);
    if (!cfg) {
      throw new Error("尚未配置中继服务器地址、节点 ID 与密钥");
    }
    const res = await fetchJson(
      this.fetchFn,
      `${cfg.base}/relay/a2a/send`,
      {
        method: "POST",
        headers: {
          ...buildRelayAuthHeaders(cfg.nodeId, cfg.secret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(envelope),
      },
      20_000,
    );
    if (res.status !== 200 || !res.json) {
      const detail = res.json?.detail || res.json?.code || res.text.slice(0, 200) || `HTTP ${res.status}`;
      throw new Error(`中继拒收（HTTP ${res.status}）：${detail}`);
    }
    return res.json;
  }
}

export class RelayWsClient {
  constructor({
    webSocketCtor = globalThis.WebSocket,
    onDeliver,
    onStatusChange,
  } = {}) {
    this.webSocketCtor = webSocketCtor;
    this.onDeliver = onDeliver;
    this.onStatusChange = onStatusChange;

    this._ws = null;
    this._connKey = "";
    this._conn = null;
    this._enabled = false;
    this._disposed = false;
    this._reconnectTimer = null;
    this._pingTimer = null;
    this._backoffMs = WS_RECONNECT_BASE_MS;

    this.status = "disconnected"; // disconnected | connecting | connected | auth_error | unavailable
    this.lastError = "";
    this.connectedAt = "";
  }

  _setStatus(status, lastError = "") {
    this.status = status;
    this.lastError = lastError;
    if (status === "connected") {
      this.connectedAt = new Date().toISOString();
    }
    try {
      this.onStatusChange?.({
        status: this.status,
        lastError: this.lastError,
        connectedAt: this.connectedAt,
      });
    } catch {
      // ignore listener errors
    }
  }

  configure(conn, enabled) {
    if (this._disposed) return;
    const wsUrl = normalizeRelayWsUrl(conn?.relayUrl);
    const nodeId = String(conn?.nodeId || "").trim();
    const secret = String(conn?.tunnelSecret || "").trim();
    const shouldRun = Boolean(enabled && wsUrl && nodeId && secret);
    const nextKey = shouldRun ? `${wsUrl}|${nodeId}|${secret}` : "";

    if (nextKey === this._connKey && this._enabled === shouldRun) {
      return;
    }

    this._stopSocket();
    this._enabled = shouldRun;
    this._connKey = nextKey;
    this._conn = shouldRun ? { wsUrl, nodeId, secret } : null;
    this._backoffMs = WS_RECONNECT_BASE_MS;

    if (!shouldRun) {
      this._setStatus("disconnected", "");
      return;
    }

    if (typeof this.webSocketCtor !== "function") {
      this._setStatus("unavailable", "当前 Node 运行时不支持 WebSocket，已自动使用 HTTP 同步");
      return;
    }

    this._connect();
  }

  _clearTimers() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  _stopSocket() {
    this._clearTimers();
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === 0 || ws.readyState === 1) {
          ws.close(1000, "reconfigure");
        }
      } catch {
        // ignore close errors
      }
    }
  }

  _scheduleReconnect(delayMs = null) {
    if (this._disposed || !this._enabled || !this._conn) return;
    this._clearTimers();
    const wait = delayMs ?? this._backoffMs;
    this._backoffMs = Math.min(Math.round(this._backoffMs * 1.8), WS_RECONNECT_MAX_MS);
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (!this._disposed && this._enabled) {
        this._connect();
      }
    }, wait);
    this._reconnectTimer.unref?.();
  }

  _sendJson(ws, payload) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  _connect() {
    if (this._disposed || !this._enabled || !this._conn) return;
    const { wsUrl, nodeId, secret } = this._conn;
    this._stopSocket();
    this._setStatus("connecting", "");

    let ws;
    try {
      ws = new this.webSocketCtor(wsUrl);
    } catch (err) {
      this._setStatus("disconnected", err instanceof Error ? err.message : String(err));
      this._scheduleReconnect();
      return;
    }
    this._ws = ws;
    let authed = false;

    ws.onopen = () => {
      if (this._ws !== ws) return;
      this._sendJson(ws, {
        type: "auth",
        node_id: nodeId,
        secret,
        hostname: `${osHostname()}-codexhost`,
        version: `ch-a2a-${PLUGIN_VERSION}`,
      });
    };

    ws.onmessage = (event) => {
      if (this._ws !== ws) return;
      let msg;
      try {
        const raw = typeof event.data === "string" ? event.data : String(event.data || "");
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      const mtype = String(msg.type || "");
      if (!authed && mtype === "auth_ok") {
        authed = true;
        this._backoffMs = WS_RECONNECT_BASE_MS;
        this._setStatus("connected", "");
        this._pingTimer = setInterval(() => {
          this._sendJson(ws, { type: "ping", ts: Date.now() / 1000 });
        }, WS_PING_INTERVAL_MS);
        this._pingTimer.unref?.();
        return;
      }
      if (!authed && mtype === "auth_err") {
        const detail = String(msg.detail || "隧道认证被拒");
        this._setStatus("auth_error", detail);
        try {
          ws.close(1000, "auth_err");
        } catch {
          // ignore
        }
        return;
      }
      if (mtype === "ping") {
        this._sendJson(ws, { type: "pong", ts: msg.ts || Date.now() / 1000 });
        return;
      }
      if (mtype === "a2a_deliver" && msg.envelope && typeof msg.envelope === "object") {
        Promise.resolve(this.onDeliver?.(msg.envelope))
          .then((ackId) => {
            if (ackId) {
              this._sendJson(ws, { type: "a2a_ack", ids: [String(ackId)] });
            }
          })
          .catch(() => {
            // Leave unacked so HTTP fallback sync retries safely.
          });
        return;
      }
      if (mtype === "http_req" && msg.id) {
        // CodexHost A2A plugin only handles SAP/1 A2A mail over its dedicated relay;
        // respond cleanly if someone probes the relay web route directly.
        const body = Buffer.from(
          JSON.stringify({
            ok: true,
            service: "codexhost-a2a-mail",
            node_id: nodeId,
            detail: "This node runs the CodexHost SAP/1 A2A Mail extension (no web proxy).",
          }),
          "utf8",
        ).toString("base64");
        this._sendJson(ws, {
          type: "http_resp",
          id: String(msg.id),
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
          body_b64: body,
        });
      }
    };

    ws.onerror = () => {
      if (this._ws !== ws) return;
      if (this.status !== "auth_error") {
        this._setStatus("disconnected", "WebSocket 连接异常，等待重连（HTTP 同步持续兜底）");
      }
    };

    ws.onclose = (event) => {
      if (this._ws !== ws) return;
      this._clearTimers();
      this._ws = null;
      const code = Number(event?.code || 0);
      if (this.status === "auth_error") {
        this._scheduleReconnect(15_000);
        return;
      }
      if (code === 4002) {
        this._setStatus("disconnected", "同 node_id 已有其他连接上线（4002），12 秒后重试");
        this._scheduleReconnect(12_000);
        return;
      }
      this._setStatus("disconnected", code ? `连接已断开 (${code})，等待重连` : "连接已断开，等待重连");
      this._scheduleReconnect();
    };
  }

  getSnapshot() {
    return {
      enabled: this._enabled,
      status: this.status,
      lastError: this.lastError,
      connectedAt: this.connectedAt,
    };
  }

  dispose() {
    this._disposed = true;
    this._enabled = false;
    this._stopSocket();
  }
}
