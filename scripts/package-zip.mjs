import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(rootDir, "manifest.json"), "utf8"));
const outDir = join(rootDir, "dist");
const outPath = join(outDir, `codexhost-${manifest.id}-v${manifest.version}.zip`);

const STATIC_PACKAGE_FILES = [
  "manifest.json",
  "shared/i18n.mjs",
  "shared/icons.mjs",
  "shared/panel.mjs",
  "page/index.mjs",
  "page/style.css",
  "web/index.mjs",
  "web/composer.mjs",
  "web/sidebar-tab.mjs",
  "web/style.css",
  "assets/icon.png",
  "assets/preview-light.png",
  "assets/preview-dark.png",
  "README.md",
  "LICENSE",
];

const BACKEND_PARTS = [
  "backend/sap.mjs",
  "backend/relay-client.mjs",
  "backend/llm-runner.mjs",
  "backend/local-bridge.mjs",
  "backend/engine.mjs",
  "backend/index.mjs",
];

const LIMITS = {
  icon: 128 * 1024,
  screenshot: 512 * 1024,
  screenshotsTotal: 2 * 1024 * 1024,
  style: 256 * 1024,
  script: 2 * 1024 * 1024,
  zip: 64 * 1024 * 1024,
};

/**
 * Bundle internal backend/*.mjs modules into a single self-contained backend/index.mjs
 * inside the distributable ZIP so only manifest.backend.entry contains `node:*` imports.
 */
export function buildSingleFileBackend(baseDir = rootDir) {
  const nodeImports = new Map(); // specifier -> Set<binding>
  const bodies = [];

  for (const rel of BACKEND_PARTS) {
    let src = readFileSync(join(baseDir, rel), "utf8");
    src = src.replace(
      /^import\s+\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?\s*\r?\n/gm,
      (_match, bindingsRaw, spec) => {
        if (spec.startsWith("node:")) {
          let set = nodeImports.get(spec);
          if (!set) {
            set = new Set();
            nodeImports.set(spec, set);
          }
          for (const item of bindingsRaw.split(",")) {
            const clean = item.replace(/\s+/g, " ").trim();
            if (clean) set.add(clean);
          }
        }
        return "";
      },
    );
    if (rel !== "backend/index.mjs") {
      src = src.replace(/^export\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b)/gm, "");
    }
    bodies.push(`// --- ${rel} ---\n${src.trim()}\n`);
  }

  const headerLines = [];
  for (const [spec, bindings] of nodeImports.entries()) {
    headerLines.push(`import { ${[...bindings].sort().join(", ")} } from "${spec}";`);
  }

  const bundled = `${headerLines.join("\n")}\n\n${bodies.join("\n")}`;

  // Verify bundled ESM parses cleanly with Node before writing into ZIP.
  const tmpDir = mkdtempSync(join(tmpdir(), "ch-a2a-bundle-check-"));
  try {
    const checkFile = join(tmpDir, "backend-index.mjs");
    writeFileSync(checkFile, bundled, "utf8");
    execFileSync(process.execPath, ["--check", checkFile], { stdio: "pipe" });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  return Buffer.from(bundled, "utf8");
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const body = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let screenshotsTotal = 0;
  const entries = STATIC_PACKAGE_FILES.map((relPath) => {
    const data = readFileSync(join(rootDir, relPath));
    if (relPath === manifest.icon && data.length > LIMITS.icon) {
      throw new Error(`Icon exceeds ${LIMITS.icon} bytes: ${data.length}`);
    }
    if (Array.isArray(manifest.screenshots) && manifest.screenshots.includes(relPath)) {
      if (data.length > LIMITS.screenshot) {
        throw new Error(`Screenshot ${relPath} exceeds ${LIMITS.screenshot} bytes: ${data.length}`);
      }
      screenshotsTotal += data.length;
    }
    if (relPath.endsWith(".css") && data.length > LIMITS.style) {
      throw new Error(`Style ${relPath} exceeds ${LIMITS.style} bytes: ${data.length}`);
    }
    if (relPath.endsWith(".mjs") && data.length > LIMITS.script) {
      throw new Error(`Module ${relPath} exceeds ${LIMITS.script} bytes: ${data.length}`);
    }
    return { name: relPath, data };
  });

  if (screenshotsTotal > LIMITS.screenshotsTotal) {
    throw new Error(`Total screenshots size exceeds ${LIMITS.screenshotsTotal} bytes: ${screenshotsTotal}`);
  }

  const bundledBackend = buildSingleFileBackend(rootDir);
  if (bundledBackend.length > LIMITS.script) {
    throw new Error(`Bundled backend/index.mjs exceeds ${LIMITS.script} bytes: ${bundledBackend.length}`);
  }
  entries.push({ name: "backend/index.mjs", data: bundledBackend });

  mkdirSync(outDir, { recursive: true });
  const zip = buildZip(entries);
  if (zip.length > LIMITS.zip) {
    throw new Error(`ZIP exceeds ${LIMITS.zip} bytes: ${zip.length}`);
  }
  writeFileSync(outPath, zip);
  console.log(`Packaged ${outPath} (${zip.length} bytes, ${entries.length} files, bundled backend ${bundledBackend.length} bytes)`);
}
