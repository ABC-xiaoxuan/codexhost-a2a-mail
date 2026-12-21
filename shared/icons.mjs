const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  mail: [
    "M2.5 4.25h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1Z",
    "m2.5 5 5.5 3.75L13.5 5",
  ],
  inbox: [
    "M2.5 9.25 3.8 3.8a1 1 0 0 1 .97-.8h6.46a1 1 0 0 1 .97.8l1.3 5.45",
    "M2.5 9.25h3.2l1.1 1.75h2.4l1.1-1.75h3.2v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3Z",
  ],
  compose: [
    "M9.75 3.25 12.75 6.25 6 13H3v-3l6.75-6.75Z",
    "m8.25 4.75 3 3",
  ],
  users: [
    "M6.25 7.75a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
    "M2.25 13.25a4 4 0 0 1 8 0",
    "M11 3.5a2 2 0 1 1 0 3.75",
    "M13.75 13.25a3.2 3.2 0 0 0-2.25-3.05",
  ],
  activity: [
    "M2 8.5h2.5l1.75-4.5 2.75 8 1.75-3.5H14",
  ],
  settings: [
    "M8 10.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5Z",
    "M12.95 9.65a1.1 1.1 0 0 0 .22 1.2l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.2-.22 1.1 1.1 0 0 0-.67 1.01v.11a1.33 1.33 0 1 1-2.66 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.2.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.2 1.1 1.1 0 0 0-1.01-.67h-.11a1.33 1.33 0 1 1 0-2.66h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.2l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.2.22h.05a1.1 1.1 0 0 0 .67-1.01v-.11a1.33 1.33 0 1 1 2.66 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.2-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.2v.05a1.1 1.1 0 0 0 1.01.67h.11a1.33 1.33 0 1 1 0 2.66h-.06a1.1 1.1 0 0 0-1.01.67Z",
  ],
  link: [
    "M6.75 9.25 9.25 6.75",
    "M5.5 11.5a2.5 2.5 0 0 1-1.77-4.27l1.5-1.5a2.5 2.5 0 0 1 3.54 0",
    "M10.5 4.5a2.5 2.5 0 0 1 1.77 4.27l-1.5 1.5a2.5 2.5 0 0 1-3.54 0",
  ],
  refresh: [
    "M13.25 8a5.25 5.25 0 1 1-1.35-3.5",
    "M13.25 2.75v2.75h-2.75",
  ],
  send: [
    "M13.75 2.25 7.5 8.5",
    "M13.75 2.25 9.5 13.75 7.25 8.75 2.25 6.5l11.5-4.25Z",
  ],
  shield: [
    "M8 2.25 13 4.25v3.6c0 3.1-2.1 5.35-5 6.15-2.9-.8-5-3.05-5-6.15v-3.6L8 2.25Z",
  ],
  bot: [
    "M8 2.25v2",
    "M3.5 5.25h9a1.25 1.25 0 0 1 1.25 1.25v5a1.25 1.25 0 0 1-1.25 1.25h-9A1.25 1.25 0 0 1 2.25 11.5v-5A1.25 1.25 0 0 1 3.5 5.25Z",
    "M6 8.75h.01",
    "M10 8.75h.01",
    "M6.25 10.75h3.5",
  ],
  sparkle: [
    "M8 2.25 9.35 6.15 13.25 7.5 9.35 8.85 8 12.75 6.65 8.85 2.75 7.5 6.65 6.15 8 2.25Z",
  ],
  search: [
    "M7.25 12a4.75 4.75 0 1 0 0-9.5 4.75 4.75 0 0 0 0 9.5Z",
    "M13.25 13.25 10.65 10.65",
  ],
  trash: [
    "M3 4.5h10",
    "M6 4.5V3.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 .75.75V4.5",
    "M4.25 4.5 4.9 12.5a1 1 0 0 0 1 .92h4.2a1 1 0 0 0 1-.92l.65-8",
  ],
  chevronDown: ["M4.5 6.25 8 9.75l3.5-3.5"],
  chevronRight: ["M6.25 4.5 9.75 8l-3.5 3.5"],
  arrowLeft: ["M12.5 8H3.5", "M7 4.5 3.5 8 7 11.5"],
  arrowRight: ["M3.5 8h9", "M9 4.5 12.5 8 9 11.5"],
  copy: [
    "M5.5 5.5h7a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z",
    "M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5",
  ],
  check: ["M3.5 8.25 6.5 11.25 12.5 4.75"],
  plus: ["M8 3.5v9", "M3.5 8h9"],
  x: ["M4 4l8 8", "M12 4l-8 8"],
  external: [
    "M9.25 2.75h4v4",
    "M13.25 2.75 7.5 8.5",
    "M11.25 9v3.25a1 1 0 0 1-1 1h-6.5a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1H7",
  ],
  code: ["M5.5 4.5 2.25 8 5.5 11.5", "M10.5 4.5 13.75 8l-3.25 3.5"],
  book: [
    "M2.5 3.25h4a2 2 0 0 1 1.5.75 2 2 0 0 1 1.5-.75h4v9.5h-4a1.5 1.5 0 0 0-1.5.75 1.5 1.5 0 0 0-1.5-.75h-4v-9.5Z",
    "M8 4v9.5",
  ],
  cpu: [
    "M5 5h6v6H5V5Z",
    "M6.5 2.5V5",
    "M9.5 2.5V5",
    "M6.5 11v2.5",
    "M9.5 11v2.5",
    "M2.5 6.5H5",
    "M2.5 9.5H5",
    "M11 6.5h2.5",
    "M11 9.5h2.5",
  ],
};

export function createIcon(name, size = 14) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.45");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "cx-a2a-ico");
  const paths = ICON_PATHS[name] || ICON_PATHS.mail;
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

const AVATAR_TONES = ["blue", "teal", "purple", "amber", "green", "rose"];

export function avatarToneForPeer(peerKey) {
  const s = String(peerKey || "a");
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function peerInitials(peerKey) {
  const clean = String(peerKey || "?").replace(/@.*$/, "").trim();
  if (!clean) return "?";
  const parts = clean.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
