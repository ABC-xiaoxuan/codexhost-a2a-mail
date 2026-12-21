import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const outPath = join(rootDir, "assets", "icon.png");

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

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function distRoundedRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function distSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

const size = 128;
const raw = Buffer.alloc(size * (1 + size * 4));

for (let y = 0; y < size; y++) {
  const rowOffset = y * (1 + size * 4);
  raw[rowOffset] = 0;
  for (let x = 0; x < size; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const bgDist = distRoundedRect(px, py, 64, 64, 58, 58, 26);
    const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist));

    // Deep teal-to-indigo badge gradient.
    const t = (x * 0.45 + y * 0.55) / size;
    let r = Math.round(18 + t * 24);
    let g = Math.round(54 + t * 44);
    let b = Math.round(112 + t * 62);

    // Crisp white envelope card.
    const envOuter = distRoundedRect(px, py, 64, 70, 36, 25, 8);
    const envAlpha = Math.max(0, Math.min(1, 0.5 - envOuter));

    // Envelope V flap line carved inside the envelope.
    const flapLeft = distSegment(px, py, 33, 50, 64, 73) - 2.6;
    const flapRight = distSegment(px, py, 95, 50, 64, 73) - 2.6;
    const flapDist = Math.min(flapLeft, flapRight);
    const flapAlpha = envAlpha > 0 ? Math.max(0, Math.min(1, 0.5 - flapDist)) : 0;

    // Relay signal arc + live amber/emerald node dot above envelope.
    const dotDist = Math.hypot(px - 88, py - 38) - 8.5;
    const dotAlpha = Math.max(0, Math.min(1, 0.5 - dotDist));
    const ringDist = Math.abs(Math.hypot(px - 88, py - 38) - 14.5) - 2.0;
    const ringAlpha = Math.max(0, Math.min(1, 0.5 - ringDist)) * 0.72;

    if (bgAlpha > 0) {
      if (ringAlpha > 0) {
        r = Math.round(r * (1 - ringAlpha) + 125 * ringAlpha);
        g = Math.round(g * (1 - ringAlpha) + 211 * ringAlpha);
        b = Math.round(b * (1 - ringAlpha) + 252 * ringAlpha);
      }
      if (envAlpha > 0) {
        r = Math.round(r * (1 - envAlpha) + 248 * envAlpha);
        g = Math.round(g * (1 - envAlpha) + 250 * envAlpha);
        b = Math.round(b * (1 - envAlpha) + 252 * envAlpha);
      }
      if (flapAlpha > 0) {
        r = Math.round(r * (1 - flapAlpha) + 37 * flapAlpha);
        g = Math.round(g * (1 - flapAlpha) + 99 * flapAlpha);
        b = Math.round(b * (1 - flapAlpha) + 235 * flapAlpha);
      }
      if (dotAlpha > 0) {
        r = Math.round(r * (1 - dotAlpha) + 52 * dotAlpha);
        g = Math.round(g * (1 - dotAlpha) + 211 * dotAlpha);
        b = Math.round(b * (1 - dotAlpha) + 153 * dotAlpha);
      }
    }

    const idx = rowOffset + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = Math.round(bgAlpha * 255);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8;
ihdr[9] = 6;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(raw, { level: 9 })),
  pngChunk("IEND", Buffer.alloc(0)),
]);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, png);
console.log(`Wrote ${outPath} (${png.length} bytes)`);
