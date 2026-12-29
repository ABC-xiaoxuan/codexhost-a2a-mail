import { createA2AEngine } from "./engine.mjs";

export async function activate(ctx) {
  const dataDir =
    ctx && typeof ctx.dataDir === "string" && ctx.dataDir.length > 0 ? ctx.dataDir : "";
  const readHostSettings =
    ctx && typeof ctx.readSettings === "function" ? () => ctx.readSettings() : null;
  const writeHostSettings =
    ctx && typeof ctx.writeSettings === "function" ? (values) => ctx.writeSettings(values) : null;

  const engine = createA2AEngine({
    dataDir,
    readHostSettings,
    writeHostSettings,
  });

  // Load persisted Host settings immediately so background WS + sync start headless without any open UI.
  await engine.ensureReady();

  ctx.handle("updateSettings", async (params) => {
    const obj = params && typeof params === "object" ? params : {};
    const { _persistToHost, ...rest } = obj;
    return engine.updateSettings(rest, { persistToHost: Boolean(_persistToHost) });
  });
  ctx.handle("getState", async () => engine.getState());
  ctx.handle("syncNow", async () => engine.syncNow());
  ctx.handle("listPeers", async () => engine.listPeers());
  ctx.handle("testConnection", async (params) =>
    engine.testConnection(params && typeof params === "object" ? params : null),
  );
  ctx.handle("sendMessage", async (params) =>
    engine.sendMessage(params && typeof params === "object" ? params : {}),
  );
  ctx.handle("draftReply", async (params) =>
    engine.draftReply(String(params?.msgId || "")),
  );
  ctx.handle("prepareHandoff", async (params) =>
    engine.prepareHandoff(String(params?.msgId || ""), String(params?.instruction || "")),
  );
  ctx.handle("launchHandoffThread", async (params) =>
    engine.launchHandoffThread(String(params?.msgId || ""), String(params?.instruction || ""), {
      harness: String(params?.harness || ""),
      cwd: String(params?.cwd || ""),
      autoSend: Boolean(params?.autoSend),
    }),
  );
  ctx.handle("syncHandoffResult", async (params) =>
    engine.syncHandoffResult(String(params?.msgId || ""), {
      allowAutoSend: params?.allowAutoSend === undefined ? true : Boolean(params.allowAutoSend),
    }),
  );
  ctx.handle("markThreadRead", async (params) =>
    engine.markThreadRead(String(params?.threadId || "")),
  );
  ctx.handle("deleteThread", async (params) =>
    engine.deleteThread(String(params?.threadId || "")),
  );
  ctx.handle("updateContact", async (params) =>
    engine.updateContact(String(params?.contactKey || ""), {
      ...(params?.reply_mode !== undefined ? { reply_mode: params.reply_mode } : {}),
      ...(params?.allow_rule !== undefined ? { allow_rule: params.allow_rule } : {}),
      ...(params?.note !== undefined ? { note: params.note } : {}),
    }),
  );
  ctx.handle("probeEngines", async () => engine.probeEngines());
  ctx.handle("importSwarmunityConfig", async () => engine.importSwarmunityConfig());
  ctx.handle("getAgentBridgeInfo", async () => engine.getAgentBridgeInfo());
  ctx.handle("installAgentSkill", async () => engine.installAgentSkill());
  ctx.handle("uninstallAgentSkill", async () => engine.uninstallAgentSkill());

  return () => engine.dispose();
}
