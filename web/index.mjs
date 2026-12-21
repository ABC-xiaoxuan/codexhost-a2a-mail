import { PANEL_TITLE, RIGHT_TAB_DESC, RIGHT_TAB_TITLE, detectLocale } from "../shared/i18n.mjs";
import { renderMainPanel } from "../shared/panel.mjs";
import { fillActiveComposer } from "./composer.mjs";
import { renderSidebarTab } from "./sidebar-tab.mjs";

const POLL_ACTIVE_MS = 6_000;
const POLL_IDLE_MS = 20_000;

function isSafeIconUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("data:image/")) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed, globalThis.location?.href ?? "http://localhost");
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (!globalThis.location?.origin || parsed.origin === globalThis.location.origin)
    );
  } catch {
    return false;
  }
}

function detectWebColorScheme() {
  if (typeof document === "undefined") return "";
  if (
    document.body?.hasAttribute?.("data-ds-dark-theme") ||
    document.documentElement?.getAttribute?.("data-theme") === "dark"
  ) {
    return "dark";
  }
  return "light";
}

export async function activate(api) {
  let disposed = false;
  let settings = {};
  let state = null;
  let activeCwd = String(api.session?.getActive?.()?.cwd || "");
  let pollTimer = null;
  let visibleViewCount = 0;

  const stateListeners = new Set();
  const settingsListeners = new Set();
  const cleanups = [];

  function emitState() {
    for (const fn of stateListeners) {
      try {
        fn(state);
      } catch {
        // isolate view errors
      }
    }
  }

  function emitSettings() {
    for (const fn of settingsListeners) {
      try {
        fn(settings);
      } catch {
        // isolate view errors
      }
    }
  }

  async function invoke(method, params = {}) {
    if (!api.backend || typeof api.backend.invoke !== "function") {
      throw new Error("CodexHost 扩展后端未就绪");
    }
    return api.backend.invoke(method, params);
  }

  async function pushSettingsToBackend(nextSettings) {
    settings = nextSettings && typeof nextSettings === "object" ? { ...nextSettings } : {};
    emitSettings();
    try {
      await invoke("updateSettings", settings);
    } catch {
      // backend may still be starting
    }
  }

  async function saveSettingsPatch(patch) {
    const merged = { ...settings, ...(patch && typeof patch === "object" ? patch : {}) };
    if (typeof api.storage?.set === "function") {
      await api.storage.set(merged);
    }
    await pushSettingsToBackend(merged);
    await refreshState();
  }

  async function refreshState() {
    if (disposed || api.signal?.aborted) return state;
    try {
      const next = await invoke("getState", {});
      if (disposed || api.signal?.aborted) return state;
      state = next;
      emitState();
    } catch {
      // keep previous state on transient IPC error
    }
    return state;
  }

  function reschedulePoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (disposed || api.signal?.aborted) return;
    const ms = visibleViewCount > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS;
    pollTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refreshState();
    }, ms);
  }

  try {
    const stored = await api.storage?.get?.();
    await pushSettingsToBackend(stored || {});
  } catch {
    await pushSettingsToBackend({});
  }

  if (api.signal?.aborted) return () => {};

  if (typeof api.storage?.onChange === "function") {
    const stop = api.storage.onChange((next) => {
      void pushSettingsToBackend(next || {}).then(() => refreshState());
    });
    if (typeof stop === "function") cleanups.push(stop);
  }

  if (typeof api.session?.onChange === "function") {
    const stop = api.session.onChange((session) => {
      activeCwd = String(session?.cwd || "");
    });
    if (typeof stop === "function") cleanups.push(stop);
  }

  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      void refreshState();
    }
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibility);
    cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
  }

  const openThread =
    typeof api.navigate?.openThread === "function"
      ? (threadId) => {
          try {
            api.navigate.openThread(threadId);
          } catch {
            // ignore navigation errors
          }
        }
      : null;

  const shared = {
    api,
    invoke,
    canFillComposer: true,
    fillComposer: fillActiveComposer,
    openThread,
    getLocale: () => detectLocale(),
    getColorScheme: () => detectWebColorScheme(),
    getState: () => state,
    getSettings: () => settings,
    getActiveCwd: () => activeCwd,
    saveSettingsPatch,
    refreshState,
    onStateChange: (fn) => {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    onSettingsChange: (fn) => {
      settingsListeners.add(fn);
      return () => settingsListeners.delete(fn);
    },
    trackViewMounted: () => {
      visibleViewCount += 1;
      reschedulePoll();
      void refreshState();
      return () => {
        visibleViewCount = Math.max(0, visibleViewCount - 1);
        reschedulePoll();
      };
    },
    openMainPanel: () => {
      try {
        if (typeof api.panels?.open === "function") {
          api.panels.open("a2a-mail");
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    },
  };

  const unregisterPanel = api.panels?.register?.({
    id: "a2a-mail",
    title: PANEL_TITLE,
    placement: "main",
    render: (container, panelSignal) => renderMainPanel(container, panelSignal, shared),
  });
  if (typeof unregisterPanel === "function") cleanups.push(unregisterPanel);

  if (typeof api.rightSidebar?.registerTab === "function") {
    let iconUrl;
    try {
      // api.assets.url is async per official HostExtension API spec; resolve safely for sync & async hosts.
      const candidate = await Promise.resolve(api.assets?.url?.("assets/icon.png"));
      if (typeof candidate === "string" && isSafeIconUrl(candidate)) {
        iconUrl = candidate;
      }
    } catch {
      iconUrl = undefined;
    }
    if (!disposed && !api.signal?.aborted) {
      const unregisterRightTab = api.rightSidebar.registerTab({
        id: "a2a-mail-sidebar",
        title: RIGHT_TAB_TITLE,
        description: RIGHT_TAB_DESC,
        ...(iconUrl ? { icon: iconUrl } : {}),
        showInGuide: true,
        pinInStrip: true,
        render: (container, context) => renderSidebarTab(container, context, shared),
      });
      if (typeof unregisterRightTab === "function") cleanups.push(unregisterRightTab);
    }
  }

  reschedulePoll();
  void refreshState();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    for (const fn of cleanups.splice(0)) {
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    }
    stateListeners.clear();
    settingsListeners.clear();
  };

  api.track?.(dispose);
  return dispose;
}
