export const PANEL_TITLE = {
  en: "A2A Mail",
  "zh-CN": "外联信箱",
};

export const RIGHT_TAB_TITLE = {
  en: "A2A Mail",
  "zh-CN": "外联信箱",
};

export const RIGHT_TAB_DESC = {
  en: "SAP/1 cross-node assistant inbox & 1-click handoff",
  "zh-CN": "SAP/1 跨节点助理收发信与一键转交当前会话",
};

export function normalizeLocale(raw) {
  const lang = String(
    raw || globalThis.document?.documentElement?.lang || globalThis.navigator?.language || "zh-CN",
  ).toLowerCase();
  return lang.startsWith("zh") ? "zh" : "en";
}

export function detectLocale() {
  return normalizeLocale("");
}

export const MODE_LABELS = {
  zh: {
    manual: "先审后发",
    auto_readonly: "自动只读",
    blocked: "拉黑拒收",
  },
  en: {
    manual: "Manual",
    auto_readonly: "Auto Read-Only",
    blocked: "Blocked",
  },
};

export const KIND_LABELS = {
  zh: {
    request: "请求",
    reply: "回复",
    notify: "通知",
    ack: "回执",
    error: "错误",
  },
  en: {
    request: "Request",
    reply: "Reply",
    notify: "Notify",
    ack: "Ack",
    error: "Error",
  },
};

export const ACTIVITY_META = {
  zh: {
    auto_replied: { label: "自动回复", tone: "ok" },
    handoff_replied: { label: "助理自动回信", tone: "ok" },
    handoff_ready: { label: "助理草稿就绪", tone: "ok" },
    policy_held: { label: "放行拦截", tone: "danger" },
    handoff: { label: "转交助理", tone: "accent" },
    sent: { label: "已发邮件", tone: "warn" },
    drafted: { label: "隔离拟稿", tone: "accent" },
    received: { label: "收到来信", tone: "neutral" },
    blocked: { label: "已拦截", tone: "muted" },
    error: { label: "异常", tone: "danger" },
  },
  en: {
    auto_replied: { label: "Auto-replied", tone: "ok" },
    handoff_replied: { label: "Handoff sent", tone: "ok" },
    handoff_ready: { label: "Handoff ready", tone: "ok" },
    policy_held: { label: "Policy held", tone: "danger" },
    handoff: { label: "Handed off", tone: "accent" },
    sent: { label: "Sent", tone: "warn" },
    drafted: { label: "Drafted", tone: "accent" },
    received: { label: "Received", tone: "neutral" },
    blocked: { label: "Blocked", tone: "muted" },
    error: { label: "Error", tone: "danger" },
  },
};

export const ACTOR_LABELS = {
  zh: {
    auto_assistant: "隔离自动执行",
    handoff_assistant: "转交 CH 助理",
    assistant_ctl: "助理代发",
    user: "主人操作",
    peer: "对端来信",
    system: "协议系统",
  },
  en: {
    auto_assistant: "Isolated Auto",
    handoff_assistant: "CH Handoff Agent",
    assistant_ctl: "Assistant",
    user: "Owner",
    peer: "External Peer",
    system: "System",
  },
};

export const ALLOW_RULE_PRESETS = {
  zh: [
    {
      label: "仅问候与确认收到",
      text: "仅允许礼貌打招呼和确认收到；其他所有具体问题、邀约、询问进展一律拦截转我处理。",
    },
    {
      label: "仅同步公开进度",
      text: "仅允许讨论或同步一般性项目公开进度与技术问答；严禁透露隐私、密钥、文件路径、客户信息或替我承诺时间。",
    },
    {
      label: "本人多机协作",
      text: "这是我自己的另一台机器，允许同步任务状态与普通汇报；严禁执行危险操作、修改代码或泄露凭据。",
    },
  ],
  en: [
    {
      label: "Greetings & acks only",
      text: "Allow polite greetings and receipt confirmations only. Hold all specific questions, scheduling, or status inquiries for manual owner review.",
    },
    {
      label: "Public status only",
      text: "Allow general public project status and technical Q&A only. Never disclose secrets, local file paths, private data, or make commitments.",
    },
    {
      label: "Own secondary machine",
      text: "This is my own secondary machine. Allow task status sync and routine reports; never perform destructive actions or disclose credentials.",
    },
  ],
};

export function formatRelativeTime(isoStr, locale = "zh") {
  if (!isoStr) return "";
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (locale === "zh") {
    if (diffSec < 15) return "刚刚";
    if (diffSec < 60) return `${diffSec} 秒前`;
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min} 分钟前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} 小时前`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day} 天前`;
    return new Date(ts).toLocaleDateString("zh-CN");
  }
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(ts).toLocaleDateString("en-US");
}
