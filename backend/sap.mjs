import { randomUUID } from "node:crypto";

export const SAP_PROTO = "sap/1";
export const SAP_KINDS = Object.freeze(["request", "reply", "notify", "ack", "error"]);
const SAP_KIND_SET = new Set(SAP_KINDS);

export const MAX_ENVELOPE_BYTES = 32 * 1024;
export const MAX_FOR_USER_CHARS = 4000;
export const MAX_FOR_LLM_CHARS = 8000;
export const DEFAULT_MAX_HOPS = 6;
export const HARD_MAX_HOPS = 12;
export const DEFAULT_TTL_SEC = 86400;
export const MIN_TTL_SEC = 60;
export const MAX_TTL_SEC = 7 * 86400;

export function utcNowIso(date = new Date()) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function shortHexId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function parseAddress(raw) {
  const s = String(raw || "").trim();
  if (!s) return { nodeId: "", host: "" };
  const idx = s.indexOf("@");
  if (idx >= 0) {
    return {
      nodeId: s.slice(0, idx).trim(),
      host: s.slice(idx + 1).trim().toLowerCase(),
    };
  }
  return { nodeId: s, host: "" };
}

export function normalizeNodeId(raw) {
  return parseAddress(raw).nodeId;
}

export function formatAddress(nodeId, relayHost = "") {
  const nid = String(nodeId || "").trim();
  const host = String(relayHost || "").trim().toLowerCase();
  if (!nid) return "";
  return host ? `${nid}@${host}` : nid;
}

export function normalizeRelayHttpBase(rawUrl) {
  let u = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!u) return "";
  if (u.startsWith("wss://")) u = `https://${u.slice("wss://".length)}`;
  else if (u.startsWith("ws://")) u = `http://${u.slice("ws://".length)}`;
  else if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  if (u.endsWith("/tunnel/ws")) {
    u = u.slice(0, -"/tunnel/ws".length);
  }
  return u.replace(/\/+$/, "");
}

export function normalizeRelayWsUrl(rawUrl) {
  const httpBase = normalizeRelayHttpBase(rawUrl);
  if (!httpBase) return "";
  const wsBase = httpBase.startsWith("https://")
    ? `wss://${httpBase.slice("https://".length)}`
    : `ws://${httpBase.slice("http://".length)}`;
  return `${wsBase}/tunnel/ws`;
}

export function extractAudiences(envelope) {
  const env = envelope && typeof envelope === "object" ? envelope : {};
  const aud = env.audience && typeof env.audience === "object" ? env.audience : {};
  let rawUser = String(aud.for_user || "").trim();
  let rawLlm = String(aud.for_llm || "").trim();
  const legacyText = String(env.text || "").trim();

  let hasExplicitForUser = Boolean(rawUser);
  if (!rawUser && !rawLlm && legacyText) {
    rawUser = legacyText.slice(0, MAX_FOR_USER_CHARS);
    rawLlm = legacyText.slice(0, MAX_FOR_LLM_CHARS);
    hasExplicitForUser = true;
  } else {
    if (!rawLlm) {
      rawLlm = (rawUser || legacyText).slice(0, MAX_FOR_LLM_CHARS);
    }
    if (!rawUser) {
      const preview = (rawLlm || legacyText).replace(/[\r\n]+/g, " ").trim();
      rawUser = preview.length > 160 ? `${preview.slice(0, 160)}…` : preview;
    }
  }

  return {
    forUser: rawUser.slice(0, MAX_FOR_USER_CHARS),
    forLlm: rawLlm.slice(0, MAX_FOR_LLM_CHARS),
    hasExplicitForUser,
  };
}

export function normalizeEnvelope(
  raw,
  { requireContent = true, allowUnknownProto = true } = {},
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("消息体必须是 JSON 对象");
  }

  let encoded;
  try {
    encoded = Buffer.from(JSON.stringify(raw), "utf8");
  } catch (err) {
    throw new Error(`消息体无法序列化：${err instanceof Error ? err.message : String(err)}`);
  }
  if (encoded.byteLength > MAX_ENVELOPE_BYTES) {
    throw new Error(`单条消息超过 ${Math.floor(MAX_ENVELOPE_BYTES / 1024)}KB 上限`);
  }

  const proto = String(raw.proto || SAP_PROTO).trim() || SAP_PROTO;
  if (!allowUnknownProto && proto !== SAP_PROTO) {
    throw new Error(`不支持的协议版本：${proto}`);
  }

  const kind = String(raw.kind || "request").trim().toLowerCase();
  if (!SAP_KIND_SET.has(kind)) {
    throw new Error(`无效的 kind：${kind}（允许：${SAP_KINDS.join(", ")}）`);
  }

  const msgId = String(raw.id || shortHexId("msg")).trim().slice(0, 128);
  const threadId = String(raw.thread_id || shortHexId("thr")).trim().slice(0, 128);
  const replyTo = raw.reply_to ? String(raw.reply_to).trim().slice(0, 128) : null;

  const fromAddr = String(raw.from || "").trim().slice(0, 192);
  const toAddr = String(raw.to || "").trim().slice(0, 192);
  if (!toAddr) {
    throw new Error("缺少收件人地址 to");
  }

  const ts = String(raw.ts || utcNowIso()).trim().slice(0, 64);

  let expectReply;
  if (kind === "notify" || kind === "ack" || kind === "error") {
    expectReply = false;
  } else if (raw.expect_reply !== undefined && raw.expect_reply !== null) {
    expectReply = Boolean(raw.expect_reply);
  } else {
    expectReply = kind === "request";
  }

  const parsedHop = Number.parseInt(String(raw.hop ?? 1), 10);
  const hop = Math.max(1, Math.min(Number.isFinite(parsedHop) ? parsedHop : 1, 1000));

  const parsedMaxHops = Number.parseInt(String(raw.max_hops ?? DEFAULT_MAX_HOPS), 10);
  const maxHops = Math.max(
    1,
    Math.min(Number.isFinite(parsedMaxHops) ? parsedMaxHops : DEFAULT_MAX_HOPS, HARD_MAX_HOPS),
  );

  const parsedTtl = Number.parseInt(String(raw.ttl_sec ?? DEFAULT_TTL_SEC), 10);
  const ttlSec = Math.max(
    MIN_TTL_SEC,
    Math.min(Number.isFinite(parsedTtl) ? parsedTtl : DEFAULT_TTL_SEC, MAX_TTL_SEC),
  );

  const rawAud = raw.audience && typeof raw.audience === "object" && !Array.isArray(raw.audience)
    ? raw.audience
    : {};
  const audUser = String(rawAud.for_user || "").trim().slice(0, MAX_FOR_USER_CHARS);
  const audLlm = String(rawAud.for_llm || "").trim().slice(0, MAX_FOR_LLM_CHARS);
  const legacyText = String(raw.text || "").trim().slice(0, MAX_FOR_LLM_CHARS);

  if (requireContent && (kind === "request" || kind === "reply" || kind === "notify")) {
    if (!audUser && !audLlm && !legacyText) {
      throw new Error("消息内容不能为空（需至少提供 audience.for_user、audience.for_llm 或 text 之一）");
    }
  }

  const meta =
    raw.meta && typeof raw.meta === "object" && !Array.isArray(raw.meta)
      ? { ...raw.meta }
      : {};

  // Preserve unknown top-level fields for forward compatibility (Postel's Law).
  const out = {
    ...raw,
    proto,
    id: msgId,
    thread_id: threadId,
    reply_to: replyTo,
    from: fromAddr,
    to: toAddr,
    ts,
    kind,
    expect_reply: expectReply,
    hop,
    max_hops: maxHops,
    ttl_sec: ttlSec,
    meta,
  };

  const audienceOut = { ...rawAud };
  if (audUser) audienceOut.for_user = audUser;
  else delete audienceOut.for_user;
  if (audLlm) audienceOut.for_llm = audLlm;
  else delete audienceOut.for_llm;
  if (!audienceOut.for_user && !audienceOut.for_llm && legacyText) {
    audienceOut.for_user = legacyText.slice(0, MAX_FOR_USER_CHARS);
    audienceOut.for_llm = legacyText.slice(0, MAX_FOR_LLM_CHARS);
  }
  out.audience = audienceOut;

  return out;
}

export function buildEnvelope({
  fromAddr,
  toAddr,
  kind = "request",
  forUser = "",
  forLlm = "",
  threadId = null,
  replyTo = null,
  expectReply = null,
  hop = 1,
  maxHops = DEFAULT_MAX_HOPS,
  ttlSec = DEFAULT_TTL_SEC,
  meta = null,
}) {
  const cleanKind = String(kind || "request").trim().toLowerCase();
  const audience = {};
  const fu = String(forUser || "").trim();
  const fl = String(forLlm || "").trim();
  if (fu) audience.for_user = fu;
  if (fl) audience.for_llm = fl;

  const raw = {
    proto: SAP_PROTO,
    id: shortHexId("msg"),
    thread_id: String(threadId || shortHexId("thr")).trim(),
    reply_to: replyTo ? String(replyTo).trim() : null,
    from: String(fromAddr || "").trim(),
    to: String(toAddr || "").trim(),
    ts: utcNowIso(),
    kind: cleanKind,
    hop,
    max_hops: maxHops,
    ttl_sec: ttlSec,
    audience,
    meta: meta && typeof meta === "object" ? { ...meta } : {},
  };
  if (expectReply !== null && expectReply !== undefined) {
    raw.expect_reply = Boolean(expectReply);
  }
  return normalizeEnvelope(raw, {
    requireContent: cleanKind !== "ack" && cleanKind !== "error",
  });
}
