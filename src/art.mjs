import { deflateSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readModMember } from './zip-members.mjs';

// Stellaris ships a mixture of uncompressed DDS and BC1/2/3 textures.
// Convert the local installation's art on demand, without shipping game files.
function rgba565(value) {
  return [
    Math.round(((value >>> 11) * 255) / 31),
    Math.round((((value >> 5) & 63) * 255) / 63),
    Math.round(((value & 31) * 255) / 31),
    255
  ];
}

function decompress(data, width, height, format, offset) {
  const output = Buffer.alloc(width * height * 4);
  const stride = format === 'DXT1' ? 8 : 16;
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4, offset += stride) {
      const colorsAt = offset + stride - 8;
      const first = data.readUInt16LE(colorsAt);
      const second = data.readUInt16LE(colorsAt + 2);
      const a = rgba565(first),
        b = rgba565(second);
      const mix = (k, n) =>
        a.map((v, i) => Math.round((k * v + (n - k) * b[i]) / n));
      const colors =
        first > second || format !== 'DXT1'
          ? [a, b, mix(2, 3), mix(1, 3)]
          : [a, b, mix(1, 2), [0, 0, 0, 0]];
      const indices = data.readUInt32LE(colorsAt + 4);
      const alphas = [data[offset], data[offset + 1]];
      if (format === 'DXT5') {
        const steps = alphas[0] > alphas[1] ? 7 : 5;
        for (let i = 1; i < steps; i++)
          alphas.push(
            Math.round(((steps - i) * alphas[0] + i * alphas[1]) / steps)
          );
        if (steps === 5) alphas.push(0, 255);
      }
      for (let k = 0; k < 16; k++) {
        const px = x + (k % 4),
          py = y + (k >> 2);
        if (px >= width || py >= height) continue;
        const dst = (py * width + px) * 4;
        const color = colors[(indices >>> (2 * k)) & 3];
        for (let c = 0; c < 4; c++) output[dst + c] = color[c];
        if (format === 'DXT3')
          output[dst + 3] =
            ((data[offset + (k >> 1)] >> (4 * (k % 2))) & 15) * 17;
        if (format === 'DXT5') {
          const bit = k * 3,
            byte = offset + 2 + (bit >> 3);
          output[dst + 3] = alphas[(data.readUInt16LE(byte) >> bit % 8) & 7];
        }
      }
    }
  }
  return output;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++)
    n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function pngChecksum(payload) {
  let crc = 0xffffffff;
  for (const b of payload) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(tag, bytes) {
  const payload = Buffer.concat([Buffer.from(tag), bytes]);
  const header = Buffer.alloc(4),
    tail = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length);
  tail.writeUInt32BE(pngChecksum(payload));
  return Buffer.concat([header, payload, tail]);
}
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function hasPngImageData(bytes) {
  if (!bytes.subarray(0, 8).equals(pngSignature)) return false;
  let offset = 8, hasData = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const checksumAt = offset + 8 + length;
    if (checksumAt + 4 > bytes.length) return false;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13 || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) return false;
    } else if (type === 'IHDR') return false;
    if (pngChecksum(bytes.subarray(offset + 4, checksumAt)) !== bytes.readUInt32BE(checksumAt)) return false;
    offset = checksumAt + 4;
    if (type === 'IDAT' && length > 0) hasData = true;
    if (type === 'IEND') return hasData && length === 0 && offset === bytes.length;
  }
  return false;
}
export function decodeDds(data) {
  if (data.toString('ascii', 0, 4) !== 'DDS ') throw Error('Invalid DDS');
  const h = data.readUInt32LE(12),
    w = data.readUInt32LE(16);
  if (!w || !h || w * h > 16777216) throw Error('Unsupported texture size');
  const format = data.toString('latin1', 84, 88);
  let pixels;
  if (['DXT1', 'DXT3', 'DXT5'].includes(format))
    pixels = decompress(data, w, h, format, 128);
  else {
    const step = data.readUInt32LE(88) / 8;
    if (![3, 4].includes(step)) throw Error('Unsupported pixel format');
    const masks = Array.from({ length: 4 }, (_, i) =>
      data.readUInt32LE(92 + 4 * i)
    );
    const channels = masks.map((mask) =>
      mask ? (31 - Math.clz32(mask & -mask)) >> 3 : -1
    );
    // dwPitchOrLinearSize can hold the byte size of the entire texture.
    const hasPitch = Boolean(data.readUInt32LE(8) & 8);
    const pitch = hasPitch
      ? Math.max(w * step, data.readUInt32LE(20))
      : w * step;
    if (128 + (h - 1) * pitch + w * step > data.length)
      throw Error('Truncated texture');
    pixels = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const src = 128 + y * pitch + x * step,
          dst = (y * w + x) * 4;
        for (let c = 0; c < 4; c++)
          pixels[dst + c] =
            channels[c] >= 0 ? data[src + channels[c]] : c === 3 ? 255 : 0;
      }
  }
  return {width:w, height:h, pixels};
}

export function ddsToPng(data, maxWidth = Infinity) {
  return encodePng(decodeDds(data), maxWidth);
}

export function encodePng({width:w, height:h, pixels}, maxWidth = Infinity) {
  const width = Math.min(w, maxWidth),
    height = Math.max(1, Math.round((width * h) / w));
  const scan = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1) + 1;
    if (width === w) pixels.copy(scan, start, y * w * 4, (y + 1) * w * 4);
    else
      for (let x = 0; x < width; x++) {
        const from =
          (Math.floor((y * h) / height) * w + Math.floor((x * w) / width)) * 4;
        pixels.copy(scan, start + 4 * x, from, from + 4);
      }
  }
  const hdr = Buffer.alloc(13);
  hdr.writeUInt32BE(width);
  hdr.writeUInt32BE(height, 4);
  hdr[8] = 8;
  hdr[9] = 6;
  return Buffer.concat([
    pngSignature,
    chunk('IHDR', hdr),
    chunk('IDAT', deflateSync(scan, { level: 3 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
export async function getArt(roots, id, hero = false) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
  const sub = hero ? 'gfx/loadingscreens' : 'gfx/interface/icons/technologies';
  for (const root of roots) {
    try {
      const relative = sub + '/' + id + '.dds';
      const member = root.archive?.get(relative.toLowerCase());
      if (root.archive && !member) continue;
      return ddsToPng(
        member ? await readModMember(member) : await readFile(path.join(root.dir ?? root, relative)),
        hero ? 1440 : 96
      );
    } catch {
      /* A mod can override a texture; try the next data layer. */
    }
  }
  return null;
}

// Only catalog-indexed files reach here. The web view selects the requested
// frame from a horizontal sprite sheet, so retain enough pixels per frame.
export async function readUnlockIcon({ file, relative, frames, maxWidth = 128 }) {
  try {
    const bytes = typeof file === 'string' ? await readFile(file) : await readModMember(file);
    if (relative.toLowerCase().endsWith('.png'))
      return bytes.subarray(0, pngSignature.length).equals(pngSignature) ? bytes : null;
    return ddsToPng(bytes, maxWidth * (frames || 1));
  } catch {
    // A missing or unsupported texture leaves the unlock description usable.
    return null;
  }
}
