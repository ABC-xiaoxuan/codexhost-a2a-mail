import { renderMainPanel } from "../shared/panel.mjs";

const POLL_MS = 6_000;

export async function mount(root, api) {
  let disposed = false;
  let settings = {};
  let state = null;
  let locale = api?.locale || "";
  let colorScheme = api?.colorScheme || "";
  let pollTimer = null;

  const stateListeners = new Set();
  const settingsListeners = new Set();
  const localeListeners = new Set();
  const schemeListeners = new Set();
  const cleanups = [];

  function emit(set, val) {
    for (const fn of set) {
      try {
        fn(val);
      } catch {
        // isolate view listener errors
      }
    }
  }

  async function invoke(method, params = {}) {
    if (!api?.backend || typeof api.backend.invoke !== "function") {
      throw new Error("CodexHost 扩展后端未就绪");
    }
    return api.backend.invoke(method, params);
  }

  async function syncSettingsToBackend(nextSettings) {
    settings = nextSettings && typeof nextSettings === "object" ? { ...nextSettings } : {};
    emit(settingsListeners, settings);
    try {
      await invoke("updateSettings", settings);
    } catch {
      // backend may still be starting
    }
  }

  async function saveSettingsPatch(patch) {
    const merged = { ...settings, ...(patch && typeof patch === "object" ? patch : {}) };
    if (typeof api?.storage?.set === "function") {
      await api.storage.set(merged);
    }
    await syncSettingsToBackend(merged);
    await refreshState();
  }

  async function refreshState() {
    if (disposed || api?.signal?.aborted) return state;
    try {
      const next = await invoke("getState", {});
      if (disposed || api?.signal?.aborted) return state;
      state = next;
      emit(stateListeners, state);
    } catch {
      // keep previous state on transient IPC error
    }
    return state;
  }

  try {
    const stored = await api?.storage?.get?.();
    await syncSettingsToBackend(stored || {});
  } catch {
    await syncSettingsToBackend({});
  }

  if (api?.signal?.aborted) return () => {};

  if (typeof api?.storage?.onChange === "function") {
    const stop = api.storage.onChange((next) => {
      void syncSettingsToBackend(next || {}).then(() => refreshState());
    });
    if (typeof stop === "function") cleanups.push(stop);
  }

  if (typeof api?.onLocaleChange === "function") {
    const stop = api.onLocaleChange((next) => {
      locale = next || "";
      emit(localeListeners, locale);
    });
    if (typeof stop === "function") cleanups.push(stop);
  }

  if (typeof api?.onColorSchemeChange === "function") {
    const stop = api.onColorSchemeChange((next) => {
      colorScheme = next || "";
      emit(schemeListeners, colorScheme);
    });
    if (typeof stop === "function") cleanups.push(stop);
  }

  const shared = {
    invoke,
    canFillComposer: false,
    getState: () => state,
    getSettings: () => settings,
    getLocale: () => locale,
    getColorScheme: () => colorScheme,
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
    onLocaleChange: (fn) => {
      localeListeners.add(fn);
      return () => localeListeners.delete(fn);
    },
    onColorSchemeChange: (fn) => {
      schemeListeners.add(fn);
      return () => schemeListeners.delete(fn);
    },
  };

  const stopPanel = renderMainPanel(root, api?.signal, shared);
  if (typeof stopPanel === "function") cleanups.push(stopPanel);

  pollTimer = setInterval(() => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    void refreshState();
  }, POLL_MS);

  await refreshState();

  const cleanup = () => {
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
        // ignore cleanup errors
      }
    }
    stateListeners.clear();
    settingsListeners.clear();
    localeListeners.clear();
    schemeListeners.clear();
    root.replaceChildren?.();
  };

  api?.signal?.addEventListener?.("abort", cleanup, { once: true });
  return cleanup;
}
