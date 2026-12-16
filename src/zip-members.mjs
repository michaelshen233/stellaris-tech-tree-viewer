import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);
async function bytesAt(handle, offset, size) {
  const bytes = Buffer.allocUnsafe(size);
  let cursor = 0;
  while (cursor < size) {
    const { bytesRead } = await handle.read(bytes, cursor, size - cursor, offset + cursor);
    if (!bytesRead) throw Error('ZIP 文件不完整');
    cursor += bytesRead;
  }
  return bytes;
}

// Index once and read individual members on demand, including for large Workshop packages.
// Virtual paths are used only for lookup. No archive member is extracted onto disk.
export async function indexModArchive(file) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const end = await bytesAt(handle, Math.max(0, size - 65557), Math.min(65557, size));
    let eocd = end.length - 22;
    while (eocd >= 0 && (end.readUInt32LE(eocd) !== 0x06054b50 ||
      eocd + 22 + end.readUInt16LE(eocd + 20) !== end.length)) eocd--;
    if (eocd < 0 || end.readUInt32LE(eocd + 4) !== 0) throw Error('不支持的 ZIP 目录格式');
    const offset = end.readUInt32LE(eocd + 16), length = end.readUInt32LE(eocd + 12);
    if (length > 64 * 1024 * 1024 || offset + length > size) throw Error('不支持的 ZIP 索引大小');
    const index = await bytesAt(handle, offset, length);
    const entries = new Map();
    for (let i = 0; i < index.length;) {
      if (i + 46 > index.length || index.readUInt32LE(i) !== 0x02014b50) throw Error('ZIP 索引不完整');
      const nameLen = index.readUInt16LE(i + 28);
      const next = i + 46 + nameLen + index.readUInt16LE(i + 30) + index.readUInt16LE(i + 32);
      if (next > index.length) throw Error('ZIP 条目不完整');
      const name = index.toString('utf8', i + 46, i + 46 + nameLen).replaceAll('\\', '/').replace(/^\.\//, '');
      if (name && !name.endsWith('/')) {
        entries.set(name.toLowerCase(), { name, file, offset: index.readUInt32LE(i + 42),
          packed: index.readUInt32LE(i + 20), size: index.readUInt32LE(i + 24),
          method: index.readUInt16LE(i + 10), flags: index.readUInt16LE(i + 8),
          crc: index.readUInt32LE(i + 16), end: offset });
      }
      i = next;
    }
    return entries;
  } finally { await handle.close(); }
}

export async function readModMember(entry) {
  if (entry.flags & 1 || ![0, 8].includes(entry.method) || Math.max(entry.packed, entry.size) > 128 * 1024 * 1024)
    throw Error('模组 ZIP 条目使用了不支持的压缩方式或大小');
  const handle = await open(entry.file, 'r');
  try {
    const header = await bytesAt(handle, entry.offset, 30);
    if (header.readUInt32LE(0) !== 0x04034b50) throw Error('模组 ZIP 正在更新');
    const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (start + entry.packed > entry.end) throw Error('模组 ZIP 条目不完整');
    const bytes = await bytesAt(handle, start, entry.packed);
    const value = entry.method === 8 ? await inflate(bytes, { maxOutputLength: Math.max(1, entry.size) }) : bytes;
    if (value.length !== entry.size || crc32(value) !== entry.crc) throw Error('模组 ZIP 条目校验失败');
    return value;
  } finally { await handle.close(); }
}
