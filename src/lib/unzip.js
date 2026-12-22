// Reads ZIP files: Refboard's own exports (stored) and ZIPs made or re-packed by
// other tools (deflate: macOS "Compress", Windows "Send to → Compressed folder",
// zip -r). Uses the platform's DecompressionStream, so it works in extension
// pages and in Node 18+ with no dependencies. ZIP64 (over 4 GB) isn't supported.

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

// input: a Blob/File, an ArrayBuffer or a Uint8Array.
export async function readZip(input) {
  const buf = input instanceof ArrayBuffer ? input : ArrayBuffer.isView(input) ? input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) : await input.arrayBuffer();
  const view = new DataView(buf);
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('This file is not a ZIP');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new Error('ZIP files over 4 GB are not supported');
  const utf8 = new TextDecoder();
  const legacy = new TextDecoder('latin1');
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.byteLength || view.getUint32(p, true) !== CENTRAL) throw new Error('This ZIP file is damaged');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressed = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = (flags & 0x800 ? utf8 : legacy).decode(new Uint8Array(buf, p + 46, nameLength)).replace(/\\/g, '/');
    p += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // folder
    if (compressed === 0xffffffff || offset === 0xffffffff) throw new Error('ZIP files over 4 GB are not supported');
    if (view.getUint32(offset, true) !== LOCAL) throw new Error('This ZIP file is damaged');
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (start + compressed > buf.byteLength) throw new Error('This ZIP file is damaged');
    entries.set(name, { method, size, data: new Uint8Array(buf, start, compressed) });
  }

  async function blob(name, type = '') {
    const e = entries.get(name);
    if (!e) return null;
    if (e.method === 0) return new Blob([e.data], { type });
    if (e.method === 8) {
      const out = await new Response(new Blob([e.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      return type ? new Blob([out], { type }) : out;
    }
    throw new Error(`${name} uses a compression method Refboard can't read (${e.method})`);
  }

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    blob,
    text: async (name) => (await blob(name))?.text() ?? null,
  };
}
