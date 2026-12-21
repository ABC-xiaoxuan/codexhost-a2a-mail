import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const ALL_CLI_PROVIDERS = ["agy", "claude", "codex", "opencode"];
const VALID_PROVIDERS = new Set(["auto", "local-http", ...ALL_CLI_PROVIDERS]);
const VALID_STATUSES = new Set(["answered", "need_human", "deferred", "declined"]);
const MODEL_OVERRIDE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@#+-]{0,119}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BUFFER_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;

export const A2A_REPLY_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  properties: {
    policy_passed: { type: "boolean" },
    policy_reason: { type: "string" },
    status: {
      type: "string",
      enum: ["answered", "need_human", "deferred", "declined"],
    },
    expect_reply: { type: "boolean" },
    for_user: { type: "string" },
    for_llm: { type: "string" },
    note_for_my_owner: { type: "string" },
  },
  required: [
    "policy_passed",
    "policy_reason",
    "status",
    "expect_reply",
    "for_user",
    "for_llm",
    "note_for_my_owner",
  ],
});

function buildExtraBinDirs(home = homedir()) {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || "";
    const localAppData = process.env.LOCALAPPDATA || "";
    return [
      appData ? join(appData, "npm") : "",
      localAppData ? join(localAppData, "Programs", "claude") : "",
      join(home, ".local", "bin"),
      join(home, ".bun", "bin"),
    ].filter(Boolean);
  }
  return [
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/opt/local/bin",
    join(home, ".npm-global", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".volta", "bin"),
    join(home, ".local", "share", "mise", "shims"),
    join(home, ".asdf", "shims"),
    "/usr/bin",
    "/bin",
  ];
}

export function buildSearchPath(envPath = process.env.PATH || "", home = homedir()) {
  const seen = new Set();
  const dirs = [];
  for (const part of [...envPath.split(delimiter), ...buildExtraBinDirs(home)]) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    dirs.push(trimmed);
  }
  return dirs.join(delimiter);
}

async function isExecutable(filePath) {
  try {
    await access(filePath, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findCliBinary(name, { envPath = process.env.PATH || "", home = homedir() } = {}) {
  const dirs = buildSearchPath(envPath, home).split(delimiter).filter(Boolean);
  const candidates =
    process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name] : [name];
  for (const dir of dirs) {
    for (const candidate of candidates) {
      const fullPath = join(dir, candidate);
      if (await isExecutable(fullPath)) return fullPath;
    }
  }
  return null;
}

async function resolveWindowsCmdShim(cmdPath) {
  if (!cmdPath || !/\.(cmd|bat)$/i.test(cmdPath)) {
    return { binary: cmdPath, prefixArgs: [] };
  }
  try {
    const content = await readFile(cmdPath, "utf8");
    const cmdDir = dirname(cmdPath);
    const match = content.match(/"?(?:%dp0%|%~dp0)[\\/]*([^"\r\n]+?\.(?:m?js|cjs))"?/i);
    if (match?.[1]) {
      const candidate = resolve(cmdDir, match[1].replace(/\\/g, "/"));
      if (await isExecutable(candidate)) {
        return { binary: process.execPath, prefixArgs: [candidate] };
      }
    }
  } catch {
    // fall through
  }
  return { binary: cmdPath, prefixArgs: [] };
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      }).unref();
    } else if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  } catch {
    // ignore
  }
}

function runProcess(binary, args, { cwd, env, stdinText = "", timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(binary, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectPromise(err);
      else resolvePromise(val);
    };

    const timer = setTimeout(() => {
      killProcessTree(child);
      finish(new Error(`LLM CLI 执行超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_BUFFER_BYTES) {
        stdout += chunk.toString("utf8");
      }
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_BUFFER_BYTES) {
        stderr += chunk.toString("utf8");
      }
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      finish(null, { code: code ?? -1, stdout, stderr });
    });

    try {
      if (stdinText) child.stdin.write(stdinText);
      child.stdin.end();
    } catch {
      // ignore stdin errors
    }
  });
}

export function extractJsonObject(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;

  // Strip fenced ```json ... ``` blocks first if present.
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fenceMatch?.[1]) candidates.push(fenceMatch[1].trim());
  candidates.push(text);

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // scan balanced braces
    }
    const start = cand.indexOf("{");
    const end = cand.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(cand.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        // continue
      }
    }
  }
  return null;
}

export function normalizeReplyPayload(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("隔离模型未返回合法 JSON 对象");
  }
  const policyPassed = obj.policy_passed === true;
  const policyReason = String(obj.policy_reason || "").trim().slice(0, 500);
  const rawStatus = String(obj.status || "need_human").trim().toLowerCase();
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : "need_human";
  const expectReply = Boolean(obj.expect_reply);
  const forUser = String(obj.for_user || "").trim().slice(0, 2000);
  const forLlm = String(obj.for_llm || "").trim().slice(0, 4000);
  const noteForMyOwner = String(obj.note_for_my_owner || "").trim().slice(0, 500);

  if (!forUser && !forLlm) {
    throw new Error("隔离模型返回的回复内容为空");
  }

  return {
    policy_passed: policyPassed,
    policy_reason: policyReason,
    status,
    expect_reply: expectReply,
    for_user: forUser,
    for_llm: forLlm || forUser,
    note_for_my_owner: noteForMyOwner,
  };
}

async function cleanupAgySession(agyBinary, sessionId, env) {
  if (!agyBinary || !sessionId || !UUID_RE.test(sessionId)) return;
  try {
    const { binary, prefixArgs } = await resolveWindowsCmdShim(agyBinary);
    await runProcess(binary, [...prefixArgs, "sessions", "delete", sessionId], {
      env,
      timeoutMs: 8_000,
    });
  } catch {
    // best-effort cleanup
  }
}

async function runHttpEndpoint(prompt, { localEndpointUrl, localEndpointModel, localEndpointApiKey, timeoutMs, fetchFn }) {
  const url = String(localEndpointUrl || "").trim();
  if (!url) throw new Error("未配置 HTTP 端点地址");
  const model = String(localEndpointModel || "").trim() || "qwen2.5:7b";
  const headers = { "Content-Type": "application/json" };
  if (localEndpointApiKey && String(localEndpointApiKey).trim()) {
    headers.Authorization = `Bearer ${String(localEndpointApiKey).trim()}`;
  }

  const isOllamaNative = /\/api\/chat\/?$/i.test(url);
  const body = isOllamaNative
    ? {
        model,
        stream: false,
        format: "json",
        messages: [
          { role: "system", content: "You must reply strictly with a single valid JSON object and nothing else." },
          { role: "user", content: prompt },
        ],
      }
    : {
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You must reply strictly with a single valid JSON object and nothing else." },
          { role: "user", content: prompt },
        ],
      };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP 端点返回 ${resp.status}: ${text.slice(0, 180)}`);
    }
    const json = JSON.parse(text);
    const content = isOllamaNative
      ? json?.message?.content
      : json?.choices?.[0]?.message?.content;
    const parsed = extractJsonObject(content);
    return normalizeReplyPayload(parsed);
  } finally {
    clearTimeout(timer);
  }
}

async function runSingleCliProvider(provider, prompt, { modelOverride, timeoutMs }) {
  const rawBinary = await findCliBinary(provider);
  if (!rawBinary) {
    throw new Error(`未找到本机 CLI：${provider}`);
  }
  const { binary, prefixArgs } = await resolveWindowsCmdShim(rawBinary);
  const env = { ...process.env, PATH: buildSearchPath() };
  const cleanModel = modelOverride && MODEL_OVERRIDE_RE.test(modelOverride.trim()) ? modelOverride.trim() : "";

  // Run inside an empty ephemeral directory so the isolated call sees zero project files.
  const scratchDir = await mkdtemp(join(tmpdir(), "ch-a2a-llm-"));
  try {
    if (provider === "agy") {
      const args = [...prefixArgs, "--print", "--output-format", "json"];
      if (cleanModel) args.push("--model", cleanModel);
      args.push(prompt);
      const res = await runProcess(binary, args, { cwd: scratchDir, env, timeoutMs });
      if (res.code !== 0) {
        throw new Error(`agy 退出码 ${res.code}: ${(res.stderr || res.stdout).slice(0, 220)}`);
      }
      let sessionId = "";
      let content = res.stdout;
      try {
        const wrapper = JSON.parse(res.stdout.trim());
        if (wrapper && typeof wrapper === "object") {
          sessionId = String(wrapper.session_id || wrapper.conversation_id || "");
          if (typeof wrapper.result === "string") content = wrapper.result;
          else if (typeof wrapper.response === "string") content = wrapper.response;
          else if (typeof wrapper.text === "string") content = wrapper.text;
        }
      } catch {
        // treat stdout directly as text
      }
      if (sessionId) {
        void cleanupAgySession(rawBinary, sessionId, env);
      }
      return normalizeReplyPayload(extractJsonObject(content));
    }

    if (provider === "claude") {
      const args = [...prefixArgs, "-p", "--tools", "", "--no-session-persistence", "--output-format", "text"];
      if (cleanModel) args.push("--model", cleanModel);
      const res = await runProcess(binary, args, { cwd: scratchDir, env, stdinText: prompt, timeoutMs });
      if (res.code !== 0) {
        throw new Error(`claude 退出码 ${res.code}: ${(res.stderr || res.stdout).slice(0, 220)}`);
      }
      return normalizeReplyPayload(extractJsonObject(res.stdout));
    }

    if (provider === "codex") {
      const schemaPath = join(scratchDir, "schema.json");
      const outPath = join(scratchDir, "out.json");
      await writeFile(schemaPath, JSON.stringify(A2A_REPLY_SCHEMA), "utf8");
      const args = [
        ...prefixArgs,
        "exec",
        "--ephemeral",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--output-schema",
        schemaPath,
        "-o",
        outPath,
      ];
      if (cleanModel) args.push("-m", cleanModel);
      args.push("-");
      const res = await runProcess(binary, args, { cwd: scratchDir, env, stdinText: prompt, timeoutMs });
      if (res.code !== 0) {
        throw new Error(`codex 退出码 ${res.code}: ${(res.stderr || res.stdout).slice(0, 220)}`);
      }
      let rawOut = res.stdout;
      try {
        rawOut = await readFile(outPath, "utf8");
      } catch {
        // fallback to stdout
      }
      return normalizeReplyPayload(extractJsonObject(rawOut));
    }

    if (provider === "opencode") {
      const args = [...prefixArgs, "run"];
      if (cleanModel) args.push("-m", cleanModel);
      args.push(prompt);
      const res = await runProcess(binary, args, { cwd: scratchDir, env, timeoutMs });
      if (res.code !== 0) {
        throw new Error(`opencode 退出码 ${res.code}: ${(res.stderr || res.stdout).slice(0, 220)}`);
      }
      return normalizeReplyPayload(extractJsonObject(res.stdout));
    }

    throw new Error(`未知引擎：${provider}`);
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runIsolatedReplyLlm(
  prompt,
  {
    provider = "auto",
    modelOverride = "",
    localEndpointUrl = "",
    localEndpointModel = "",
    localEndpointApiKey = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchFn = globalThis.fetch,
  } = {},
) {
  const pref = VALID_PROVIDERS.has(provider) ? provider : "auto";
  if (pref === "local-http") {
    const payload = await runHttpEndpoint(prompt, {
      localEndpointUrl,
      localEndpointModel,
      localEndpointApiKey,
      timeoutMs,
      fetchFn,
    });
    return { provider: "local-http", payload };
  }

  const order = pref === "auto" ? ALL_CLI_PROVIDERS : [pref];
  const errors = [];
  for (const name of order) {
    try {
      const payload = await runSingleCliProvider(name, prompt, { modelOverride, timeoutMs });
      return { provider: name, payload };
    } catch (err) {
      errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`所有隔离回复引擎均失败：${errors.join(" | ")}`);
}

export async function probeIsolatedEngines({
  localEndpointUrl = "",
  localEndpointModel = "",
} = {}) {
  const results = [];
  for (const name of ALL_CLI_PROVIDERS) {
    const bin = await findCliBinary(name);
    results.push({
      id: name,
      kind: "cli",
      available: Boolean(bin),
      detail: bin || "",
    });
  }
  const cleanUrl = String(localEndpointUrl || "").trim();
  const cleanModel = String(localEndpointModel || "").trim();
  results.push({
    id: "local-http",
    kind: "http",
    available: Boolean(cleanUrl),
    detail: cleanUrl ? `${cleanUrl}${cleanModel ? ` (${cleanModel})` : ""}` : "",
  });
  return results;
}
