import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";

const VERSION = "1.0.0";
const HOST = process.env.A2A_RELAY_HOST || "127.0.0.1";
const PORT = Number.parseInt(process.env.A2A_RELAY_PORT || "8721", 10) || 8721;
const CONFIG_PATH = process.env.A2A_RELAY_CONFIG || "/data/relay_server.json";
const DATA_DIR = process.env.A2A_RELAY_DATA_DIR || "/data/state";
const MAILBOX_PATH = join(DATA_DIR, "mailbox.json");

const MAX_ENVELOPE_BYTES = 32 * 1024;
const MAX_FOR_USER_CHARS = 4000;
const MAX_FOR_LLM_CHARS = 8000;
const DEFAULT_MAX_HOPS = 6;
const HARD_MAX_HOPS = 12;
const DEFAULT_TTL_SEC = 86400;
const MIN_TTL_SEC = 60;
const MAX_TTL_SEC = 7 * 86400;
const MAX_MAILBOX_PER_NODE = 200;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_MSGS = 60;
const MAX_WS_FRAME_BYTES = 1024 * 1024;
const SAP_KINDS = new Set(["request", "reply", "notify", "ack", "error"]);
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

function parseAddress(raw) {
  const s = String(raw || "").trim();
  if (!s) return { nodeId: "", host: "" };
  const idx = s.indexOf("@");
  if (idx >= 0) {
    return { nodeId: s.slice(0, idx).trim(), host: s.slice(idx + 1).trim().toLowerCase() };
  }
  return { nodeId: s, host: "" };
}

function formatAddress(nodeId, host) {
  const nid = String(nodeId || "").trim();
  const h = String(host || "").trim().toLowerCase();
  if (!nid) return "";
  return h ? `${nid}@${h}` : nid;
}

function normalizeEnvelope(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("消息体必须是 JSON 对象");
  }
  const encoded = Buffer.from(JSON.stringify(raw), "utf8");
  if (encoded.byteLength > MAX_ENVELOPE_BYTES) {
    throw new Error(`单条消息超过 ${Math.floor(MAX_ENVELOPE_BYTES / 1024)}KB 上限`);
  }
  const proto = String(raw.proto || "sap/1").trim() || "sap/1";
  const kind = String(raw.kind || "request").trim().toLowerCase();
  if (!SAP_KINDS.has(kind)) {
    throw new Error(`无效的 kind：${kind}`);
  }
  const id = String(raw.id || `msg_${randomUUID().replace(/-/g, "").slice(0, 16)}`).trim().slice(0, 128);
  const thread_id = String(raw.thread_id || `thr_${randomUUID().replace(/-/g, "").slice(0, 16)}`).trim().slice(0, 128);
  const reply_to = raw.reply_to ? String(raw.reply_to).trim().slice(0, 128) : null;
  const from = String(raw.from || "").trim().slice(0, 192);
  const to = String(raw.to || "").trim().slice(0, 192);
  if (!to) throw new Error("缺少收件人地址 to");
  const ts = String(raw.ts || utcNowIso()).trim().slice(0, 64);

  let expect_reply;
  if (kind === "notify" || kind === "ack" || kind === "error") {
    expect_reply = false;
  } else if (raw.expect_reply !== undefined && raw.expect_reply !== null) {
    expect_reply = Boolean(raw.expect_reply);
  } else {
    expect_reply = kind === "request";
  }

  const hopNum = Number.parseInt(String(raw.hop ?? 1), 10);
  const hop = Math.max(1, Math.min(Number.isFinite(hopNum) ? hopNum : 1, 1000));
  const maxHopsNum = Number.parseInt(String(raw.max_hops ?? DEFAULT_MAX_HOPS), 10);
  const max_hops = Math.max(1, Math.min(Number.isFinite(maxHopsNum) ? maxHopsNum : DEFAULT_MAX_HOPS, HARD_MAX_HOPS));
  const ttlNum = Number.parseInt(String(raw.ttl_sec ?? DEFAULT_TTL_SEC), 10);
  const ttl_sec = Math.max(MIN_TTL_SEC, Math.min(Number.isFinite(ttlNum) ? ttlNum : DEFAULT_TTL_SEC, MAX_TTL_SEC));

  const rawAud = raw.audience && typeof raw.audience === "object" && !Array.isArray(raw.audience) ? raw.audience : {};
  const audUser = String(rawAud.for_user || "").trim().slice(0, MAX_FOR_USER_CHARS);
  const audLlm = String(rawAud.for_llm || "").trim().slice(0, MAX_FOR_LLM_CHARS);
  const legacyText = String(raw.text || "").trim().slice(0, MAX_FOR_LLM_CHARS);

  if ((kind === "request" || kind === "reply" || kind === "notify") && !audUser && !audLlm && !legacyText) {
    throw new Error("消息内容不能为空");
  }

  const audience = { ...rawAud };
  if (audUser) audience.for_user = audUser;
  else delete audience.for_user;
  if (audLlm) audience.for_llm = audLlm;
  else delete audience.for_llm;
  if (!audience.for_user && !audience.for_llm && legacyText) {
    audience.for_user = legacyText.slice(0, MAX_FOR_USER_CHARS);
    audience.for_llm = legacyText.slice(0, MAX_FOR_LLM_CHARS);
  }

  const meta = raw.meta && typeof raw.meta === "object" && !Array.isArray(raw.meta) ? { ...raw.meta } : {};
  return {
    ...raw,
    proto,
    id,
    thread_id,
    reply_to,
    from,
    to,
    ts,
    kind,
    expect_reply,
    hop,
    max_hops,
    ttl_sec,
    audience,
    meta,
  };
}

// --- State & Config (auto hot-reload on mtime change) ---

let configMtimeMs = -1;
let lastConfigCheckAt = 0;
let relayConfig = {
  relay_host: "",
  a2a_policy: "open", // "open" | "allowlist"
  nodes: new Map(), // node_id -> { secret, allow_from? }
};

function loadConfigIfChanged(force = false) {
  const now = Date.now();
  if (!force && now - lastConfigCheckAt < 2000) return;
  lastConfigCheckAt = now;
  try {
    const st = statSync(CONFIG_PATH);
    if (!force && st.mtimeMs === configMtimeMs) return;
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    const nodes = new Map();
    const rawNodes = raw?.nodes && typeof raw.nodes === "object" ? raw.nodes : {};
    for (const [nid, info] of Object.entries(rawNodes)) {
      const cleanId = String(nid || "").trim();
      if (!cleanId) continue;
      if (typeof info === "string") {
        if (info.trim()) nodes.set(cleanId, { secret: info.trim(), allow_from: null });
      } else if (info && typeof info === "object") {
        const sec = String(info.tunnel_secret || info.secret || info.password || "").trim();
        if (sec) {
          const allow = Array.isArray(info.allow_from) ? new Set(info.allow_from.map((x) => String(x).trim())) : null;
          nodes.set(cleanId, { secret: sec, allow_from: allow });
        }
      }
    }
    relayConfig = {
      relay_host: String(raw?.relay_host || process.env.A2A_RELAY_PUBLIC_HOST || "").trim().toLowerCase(),
      a2a_policy: String(raw?.a2a_policy || "open").trim().toLowerCase(),
      nodes,
    };
    configMtimeMs = st.mtimeMs;
    console.log(`[a2a-relay] loaded config: ${nodes.size} node(s), host=${relayConfig.relay_host || "(dynamic)"}`);
  } catch (err) {
    console.error(`[a2a-relay] config load failed (${CONFIG_PATH}): ${err.message}`);
  }
}

// Mailbox: nodeId -> Array<{ expiresAt: number, envelope: object }>
const mailboxes = new Map();
const rateWindows = new Map(); // nodeId -> number[]
const activeTunnels = new Map(); // nodeId -> WsConn

function loadMailboxFromDisk() {
  try {
    const raw = JSON.parse(readFileSync(MAILBOX_PATH, "utf8"));
    if (raw && typeof raw === "object") {
      const now = Date.now();
      for (const [nid, list] of Object.entries(raw)) {
        if (!Array.isArray(list)) continue;
        const valid = list.filter((item) => item && item.envelope && (!item.expiresAt || item.expiresAt > now));
        if (valid.length > 0) mailboxes.set(nid, valid.slice(-MAX_MAILBOX_PER_NODE));
      }
    }
  } catch {
    // first boot
  }
}

function saveMailboxToDisk() {
  try {
    mkdirSync(dirname(MAILBOX_PATH), { recursive: true });
    const obj = {};
    const now = Date.now();
    for (const [nid, list] of mailboxes.entries()) {
      const valid = list.filter((item) => item && item.envelope && (!item.expiresAt || item.expiresAt > now));
      if (valid.length > 0) obj[nid] = valid;
    }
    const tmp = `${MAILBOX_PATH}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
    renameSync(tmp, MAILBOX_PATH);
  } catch (err) {
    console.error(`[a2a-relay] failed saving mailbox: ${err.message}`);
  }
}

function pruneNodeMailbox(nodeId) {
  const list = mailboxes.get(nodeId);
  if (!list) return [];
  const now = Date.now();
  const valid = list.filter((item) => item && item.envelope && (!item.expiresAt || item.expiresAt > now));
  if (valid.length !== list.length) {
    if (valid.length > 0) mailboxes.set(nodeId, valid);
    else mailboxes.delete(nodeId);
    saveMailboxToDisk();
  }
  return valid;
}

function enqueueMessage(targetNode, envelope) {
  const list = pruneNodeMailbox(targetNode);
  if (list.some((item) => item.envelope?.id === envelope.id)) {
    return;
  }
  if (list.length >= MAX_MAILBOX_PER_NODE) {
    throw new Error("目标节点离线信箱已满（上限 200 封）");
  }
  const ttlSec = Number(envelope.ttl_sec || DEFAULT_TTL_SEC);
  list.push({
    expiresAt: Date.now() + ttlSec * 1000,
    envelope,
  });
  mailboxes.set(targetNode, list);
  saveMailboxToDisk();
}

function ackMessages(nodeId, ids) {
  const idSet = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || "").trim()).filter(Boolean));
  if (idSet.size === 0) return 0;
  const list = pruneNodeMailbox(nodeId);
  const kept = list.filter((item) => !idSet.has(String(item.envelope?.id || "")));
  const acked = list.length - kept.length;
  if (acked > 0) {
    if (kept.length > 0) mailboxes.set(nodeId, kept);
    else mailboxes.delete(nodeId);
    saveMailboxToDisk();
  }
  return acked;
}

function verifyNodeAuth(nodeId, secret) {
  loadConfigIfChanged();
  const nid = String(nodeId || "").trim();
  const cfg = relayConfig.nodes.get(nid);
  if (!cfg) return false;
  return safeEqualStr(cfg.secret, secret);
}

function checkAllowed(senderNode, targetNode) {
  const targetCfg = relayConfig.nodes.get(targetNode);
  if (!targetCfg) return false;
  if (relayConfig.a2a_policy === "allowlist") {
    return Boolean(targetCfg.allow_from && targetCfg.allow_from.has(senderNode));
  }
  if (targetCfg.allow_from) {
    return targetCfg.allow_from.has(senderNode);
  }
  return true;
}

function checkRateLimit(nodeId) {
  const now = Date.now();
  const list = (rateWindows.get(nodeId) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (list.length >= RATE_LIMIT_MAX_MSGS) {
    rateWindows.set(nodeId, list);
    return false;
  }
  list.push(now);
  rateWindows.set(nodeId, list);
  return true;
}

// --- Zero-Dependency RFC 6455 WebSocket Implementation ---

function encodeWsFrame(opcode, payloadBuf = Buffer.alloc(0)) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

class WsConn {
  constructor(socket, { onMessage, onClose }) {
    this.socket = socket;
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.buf = Buffer.alloc(0);
    this.closed = false;
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragBytes = 0;

    socket.on("data", (chunk) => this._onData(chunk));
    socket.on("error", () => this._handleClosed());
    socket.on("close", () => this._handleClosed());
  }

  sendJson(obj) {
    if (this.closed || this.socket.destroyed) return false;
    try {
      const payload = Buffer.from(JSON.stringify(obj), "utf8");
      this.socket.write(encodeWsFrame(0x1, payload));
      return true;
    } catch {
      return false;
    }
  }

  sendPing() {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(encodeWsFrame(0x9));
    } catch {
      // ignore
    }
  }

  close(code = 1000, reason = "") {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(String(reason || ""), "utf8").slice(0, 120);
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.end(encodeWsFrame(0x8, payload));
      }
    } catch {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
    }
    this._fireClose();
  }

  _handleClosed() {
    if (this.closed) return;
    this.closed = true;
    this._fireClose();
  }

  _fireClose() {
    const fn = this.onClose;
    this.onClose = null;
    try {
      fn?.();
    } catch {
      // ignore
    }
  }

  _onData(chunk) {
    if (this.closed) return;
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length > MAX_WS_FRAME_BYTES * 2) {
      this.close(1009, "Message too large");
      return;
    }

    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buf.length < 4) return;
        payloadLen = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buf.length < 10) return;
        const bigLen = this.buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
          this.close(1009, "Message too large");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_FRAME_BYTES) {
        this.close(1009, "Message too large");
        return;
      }

      const maskBytes = masked ? 4 : 0;
      if (this.buf.length < offset + maskBytes + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = this.buf.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.from(this.buf.subarray(offset, offset + payloadLen));
      this.buf = this.buf.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        this.close(1000, "bye");
        return;
      }
      if (opcode === 0x9) {
        try {
          if (!this.socket.destroyed) this.socket.write(encodeWsFrame(0xA, payload));
        } catch {
          // ignore
        }
        continue;
      }
      if (opcode === 0xA) continue;

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._deliverPayload(opcode, payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.length;
        }
      } else if (opcode === 0x0 && this.fragOpcode) {
        this.fragBytes += payload.length;
        if (this.fragBytes > MAX_WS_FRAME_BYTES) {
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragBytes = 0;
          this.close(1009, "Message too large");
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragBytes = 0;
          this._deliverPayload(op, full);
        }
      }
    }
  }

  _deliverPayload(opcode, payload) {
    if (opcode !== 0x1) return;
    try {
      const msg = JSON.parse(payload.toString("utf8"));
      this.onMessage?.(msg);
    } catch {
      // ignore malformed JSON frame
    }
  }
}

// --- HTTP Server ---

function sendJson(res, statusCode, body) {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(payload.length),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readRequestBody(req, maxBytes = MAX_ENVELOPE_BYTES + 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function requireA2ANode(req, res) {
  const nid = String(req.headers["x-swarmunity-node"] || "").trim();
  const sec = String(req.headers["x-swarmunity-secret"] || "").trim();
  if (!nid || !sec || !verifyNodeAuth(nid, sec)) {
    sendJson(res, 401, { ok: false, code: "unauthorized", detail: "节点认证失败，请检查 node_id 与密钥" });
    return null;
  }
  return nid;
}

const server = createServer(async (req, res) => {
  loadConfigIfChanged();
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && (path === "/relay/health" || path === "/healthz")) {
    const nid = String(req.headers["x-swarmunity-node"] || "").trim();
    const sec = String(req.headers["x-swarmunity-secret"] || "").trim();
    const authed = Boolean(nid && sec && verifyNodeAuth(nid, sec));
    if (!authed) {
      return sendJson(res, 200, { status: "ok", role: "a2a_relay_server" });
    }
    return sendJson(res, 200, {
      status: "ok",
      role: "a2a_relay_server",
      version: VERSION,
      configured_nodes: relayConfig.nodes.size,
      online_nodes: activeTunnels.size,
    });
  }

  if (req.method === "GET" && path === "/relay/a2a/peers") {
    const nid = requireA2ANode(req, res);
    if (!nid) return;
    const peers = [];
    for (const peerId of relayConfig.nodes.keys()) {
      if (peerId === nid) continue;
      if (!checkAllowed(nid, peerId)) continue;
      peers.push({
        node_id: peerId,
        online: activeTunnels.has(peerId),
      });
    }
    peers.sort((a, b) => Number(b.online) - Number(a.online) || a.node_id.localeCompare(b.node_id));
    return sendJson(res, 200, {
      ok: true,
      node_id: nid,
      policy: relayConfig.a2a_policy,
      peers,
    });
  }

  if (req.method === "GET" && path === "/relay/a2a/inbox") {
    const nid = requireA2ANode(req, res);
    if (!nid) return;
    const list = pruneNodeMailbox(nid);
    return sendJson(res, 200, {
      ok: true,
      node_id: nid,
      messages: list.map((item) => item.envelope),
    });
  }

  if (req.method === "POST" && path === "/relay/a2a/ack") {
    const nid = requireA2ANode(req, res);
    if (!nid) return;
    try {
      const rawBuf = await readRequestBody(req, 64 * 1024);
      const body = rawBuf.length ? JSON.parse(rawBuf.toString("utf8")) : {};
      if (!Array.isArray(body?.ids)) {
        return sendJson(res, 400, { ok: false, detail: "ids 必须是字符串数组" });
      }
      const acked = ackMessages(nid, body.ids);
      return sendJson(res, 200, { ok: true, node_id: nid, acked });
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, detail: err.message });
    }
  }

  if (req.method === "POST" && path === "/relay/a2a/send") {
    const senderNode = requireA2ANode(req, res);
    if (!senderNode) return;

    if (!checkRateLimit(senderNode)) {
      return sendJson(res, 429, { ok: false, code: "rate_limited", detail: "发信频率过高，请稍后再试" });
    }

    let rawObj;
    try {
      const rawBuf = await readRequestBody(req, MAX_ENVELOPE_BYTES);
      rawObj = JSON.parse(rawBuf.toString("utf8"));
      if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
        throw new Error("消息体必须是 JSON 对象");
      }
    } catch (err) {
      return sendJson(res, err.statusCode || 400, {
        ok: false,
        code: "invalid_envelope",
        detail: err.statusCode === 413 ? `单条消息超过 ${Math.floor(MAX_ENVELOPE_BYTES / 1024)}KB 上限` : `JSON 解析失败：${err.message}`,
      });
    }

    const claimedFrom = String(rawObj.from || "").trim();
    if (claimedFrom) {
      const { nodeId: claimedNode, host: claimedHost } = parseAddress(claimedFrom);
      if (claimedNode !== senderNode) {
        return sendJson(res, 403, {
          ok: false,
          code: "sender_spoofing",
          detail: `发件人身份「${claimedFrom}」与已认证节点「${senderNode}」不匹配，已拦截伪造请求`,
        });
      }
      if (claimedHost && relayConfig.relay_host && claimedHost !== relayConfig.relay_host) {
        return sendJson(res, 403, {
          ok: false,
          code: "sender_spoofing",
          detail: `发件人中继域名「${claimedHost}」与当前中继不匹配`,
        });
      }
    }

    const { nodeId: toNode, host: toHost } = parseAddress(rawObj.to);
    if (!toNode) {
      return sendJson(res, 400, { ok: false, code: "invalid_envelope", detail: "缺少收件人地址 to" });
    }
    if (toHost && relayConfig.relay_host && toHost !== relayConfig.relay_host) {
      return sendJson(res, 400, {
        ok: false,
        code: "cross_relay_unsupported",
        detail: `当前中继不支持跨站投递到「${toHost}」`,
      });
    }
    if (toNode === senderNode) {
      return sendJson(res, 400, { ok: false, code: "invalid_envelope", detail: "不能给自己发送外联邮件" });
    }
    if (!relayConfig.nodes.has(toNode)) {
      return sendJson(res, 404, { ok: false, code: "recipient_not_found", detail: `未找到目标节点「${toNode}」` });
    }
    if (!checkAllowed(senderNode, toNode)) {
      return sendJson(res, 403, { ok: false, code: "policy_denied", detail: `中继策略不允许「${senderNode}」向「${toNode}」发信` });
    }

    const reqHost =
      relayConfig.relay_host ||
      String(req.headers["x-forwarded-host"] || "").split(",")[0].split(":")[0].trim().toLowerCase() ||
      String(req.headers.host || "").split(":")[0].trim().toLowerCase();

    let envelope;
    try {
      envelope = normalizeEnvelope({
        ...rawObj,
        from: formatAddress(senderNode, reqHost),
        to: formatAddress(toNode, reqHost),
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, code: "invalid_envelope", detail: err.message });
    }

    try {
      enqueueMessage(toNode, envelope);
    } catch (err) {
      return sendJson(res, 429, { ok: false, code: "mailbox_full", detail: err.message });
    }

    const tunnel = activeTunnels.get(toNode);
    const pushed = tunnel ? tunnel.sendJson({ type: "a2a_deliver", envelope }) : false;

    return sendJson(res, 200, {
      ok: true,
      id: envelope.id,
      thread_id: envelope.thread_id,
      from: envelope.from,
      to: envelope.to,
      recipient_online: Boolean(tunnel),
      pushed,
      queued: true,
    });
  }

  return sendJson(res, 404, { ok: false, detail: "Not found" });
});

server.on("upgrade", (req, socket) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "");
  const wsKey = String(req.headers["sec-websocket-key"] || "").trim();
  const upgradeHdr = String(req.headers.upgrade || "").toLowerCase();

  if (path !== "/tunnel/ws" || upgradeHdr !== "websocket" || !wsKey) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const accept = createHash("sha1").update(wsKey + WS_GUID).digest("base64");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );

  let authedNode = "";
  const authTimer = setTimeout(() => {
    if (!authedNode) {
      conn.sendJson({ type: "auth_err", detail: "认证超时" });
      conn.close(4001, "Auth timeout");
    }
  }, 10_000);

  let pingTimer = null;

  const conn = new WsConn(socket, {
    onMessage: (msg) => {
      if (!msg || typeof msg !== "object") return;
      const mtype = String(msg.type || "");
      if (!authedNode) {
        if (mtype !== "auth") {
          conn.sendJson({ type: "auth_err", detail: "首包必须为 auth" });
          conn.close(4001, "Expected auth");
          return;
        }
        const nid = String(msg.node_id || "").trim();
        const sec = String(msg.secret || "").trim();
        if (!nid || !sec || !verifyNodeAuth(nid, sec)) {
          conn.sendJson({ type: "auth_err", detail: "node_id 或密钥无效" });
          conn.close(4003, "Invalid credentials");
          return;
        }
        clearTimeout(authTimer);
        authedNode = nid;

        const prev = activeTunnels.get(nid);
        if (prev && prev !== conn) {
          prev.close(4002, "Superseded");
        }
        activeTunnels.set(nid, conn);
        conn.sendJson({
          type: "auth_ok",
          node_id: nid,
          relay_host: relayConfig.relay_host,
          version: VERSION,
        });

        // Push any queued offline messages immediately upon reconnect
        const pending = pruneNodeMailbox(nid);
        for (const item of pending) {
          conn.sendJson({ type: "a2a_deliver", envelope: item.envelope });
        }

        pingTimer = setInterval(() => {
          conn.sendPing();
        }, 30_000);
        return;
      }

      if (mtype === "ping") {
        conn.sendJson({ type: "pong", ts: msg.ts || Date.now() / 1000 });
      } else if (mtype === "a2a_ack" && Array.isArray(msg.ids)) {
        ackMessages(authedNode, msg.ids);
      }
    },
    onClose: () => {
      clearTimeout(authTimer);
      if (pingTimer) clearInterval(pingTimer);
      if (authedNode && activeTunnels.get(authedNode) === conn) {
        activeTunnels.delete(authedNode);
      }
    },
  });
});

loadConfigIfChanged(true);
loadMailboxFromDisk();

server.listen(PORT, HOST, () => {
  console.log(`[a2a-relay] SAP/1 relay listening on http://${HOST}:${PORT} (nodes=${relayConfig.nodes.size})`);
});

process.on("SIGTERM", () => {
  for (const conn of activeTunnels.values()) conn.close(1001, "Server shutdown");
  server.close(() => process.exit(0));
});
