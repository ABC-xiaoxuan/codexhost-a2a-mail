function isNestedConversationElement(el) {
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest('[data-subagent-thread], [data-cx-subagent], .cx-a2a-root'));
}

function findComposerSeat() {
  const region = document.querySelector('[data-cx-region="conversation"]');
  const scope =
    region ?? (document.querySelector('[data-cx-region="app"]') === null ? document : null);
  if (!scope) return null;
  const seats = scope.querySelectorAll("[data-composer-seat]");
  for (const seat of seats) {
    if (isNestedConversationElement(seat)) continue;
    return seat;
  }
  return seats[0] ?? null;
}

export function findComposerInput() {
  const seat = findComposerSeat();
  const conv = document.querySelector('[data-cx-region="conversation"]');
  const scopes = [seat, conv].filter(Boolean);
  const selector = [
    "textarea:not([disabled]):not([readonly])",
    '[contenteditable="true"]:not([aria-disabled="true"])',
    '[role="textbox"][contenteditable]:not([contenteditable="false"]):not([aria-disabled="true"])',
  ].join(", ");

  for (const scope of scopes) {
    const candidates = scope.querySelectorAll(selector);
    for (const el of candidates) {
      if (isNestedConversationElement(el)) continue;
      if (el.getAttribute("aria-hidden") === "true") continue;
      return el;
    }
  }
  return null;
}

function dispatchInputEvents(el, text) {
  try {
    if (typeof InputEvent === "function") {
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: false,
          inputType: "insertText",
          data: text,
        }),
      );
    } else {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  } catch {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function dispatchSyntheticPaste(el, text) {
  try {
    if (typeof ClipboardEvent === "function" && typeof DataTransfer === "function") {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      const evt = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      el.dispatchEvent(evt);
      return Boolean(evt.defaultPrevented);
    }
  } catch {
    // fallback below
  }
  try {
    const evt = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(evt, "clipboardData", {
      value: {
        files: [],
        items: [],
        types: ["text/plain"],
        getData: (type) => (type === "text/plain" || type === "text" ? text : ""),
      },
    });
    el.dispatchEvent(evt);
    return Boolean(evt.defaultPrevented);
  } catch {
    return false;
  }
}

export function fillActiveComposer(text) {
  const el = findComposerInput();
  if (!el || typeof text !== "string") return false;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      // ignore
    }
  }

  if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
    const proto =
      el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement?.prototype
        : window.HTMLInputElement?.prototype;
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
    if (desc && typeof desc.set === "function") desc.set.call(el, text);
    else el.value = text;
    dispatchInputEvents(el, text);
    return true;
  }

  try {
    const sel = window.getSelection?.();
    if (sel && typeof document.createRange === "function") {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    }
  } catch {
    // ignore
  }

  if (dispatchSyntheticPaste(el, text)) {
    return true;
  }

  try {
    if (typeof document.execCommand === "function" && document.execCommand("insertText", false, text)) {
      return true;
    }
  } catch {
    // ignore
  }

  el.textContent = text;
  dispatchInputEvents(el, text);
  return true;
}

export async function copyToClipboard(text) {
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
