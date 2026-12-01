/**
 * Zero-dependency streaming ZIP (STORE method + data descriptors) generator.
 * Uses constant memory (< 1 MB) regardless of total archive size so 500 MB+
 * photo/video archives stream cleanly from Node.js or Cloudflare Workers.
 */

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32Update(crc: number, chunk: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.length; i++) {
    c = CRC_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

export interface ZipStreamEntry {
  name: string;
  openStream: () => AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  mtime?: Date;
}

interface CentralEntry {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  dosTime: number;
  dosDate: number;
}

const textEncoder = new TextEncoder();

/**
 * Yields Uint8Array chunks forming a valid ZIP archive using STORE (method 0)
 * and UTF-8 filenames (general purpose bit 11) + streaming data descriptors (bit 3).
 */
export async function* generateZipStream(
  entries: Iterable<ZipStreamEntry> | AsyncIterable<ZipStreamEntry>,
): AsyncGenerator<Uint8Array> {
  const centralEntries: CentralEntry[] = [];
  let offset = 0;

  for await (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = textEncoder.encode(cleanName);
    const { dosTime, dosDate } = dosDateTime(entry.mtime ?? new Date());
    const localOffset = offset;

    // Local file header (30 bytes + filename)
    // Flags: bit 3 (0x0008 = data descriptor follows) | bit 11 (0x0800 = UTF-8 filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(localHeader.buffer);
    lhv.setUint32(0, 0x04034b50, true); // Local file header signature
    lhv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lhv.setUint16(6, 0x0808, true); // Flags: UTF-8 + data descriptor
    lhv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lhv.setUint16(10, dosTime, true);
    lhv.setUint16(12, dosDate, true);
    lhv.setUint32(14, 0, true); // CRC32 (in data descriptor)
    lhv.setUint32(18, 0, true); // Compressed size (in data descriptor)
    lhv.setUint32(22, 0, true); // Uncompressed size (in data descriptor)
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    yield localHeader;
    offset += localHeader.length;

    let crc = 0;
    let size = 0;
    for await (const rawChunk of entry.openStream()) {
      const chunk = rawChunk instanceof Uint8Array ? rawChunk : new Uint8Array(rawChunk);
      if (chunk.length === 0) continue;
      crc = crc32Update(crc, chunk);
      size += chunk.length;
      yield chunk;
      offset += chunk.length;
    }

    // Data descriptor (16 bytes with optional signature 0x08074b50)
    const descriptor = new Uint8Array(16);
    const dv = new DataView(descriptor.buffer);
    dv.setUint32(0, 0x08074b50, true);
    dv.setUint32(4, crc >>> 0, true);
    dv.setUint32(8, size >>> 0, true);
    dv.setUint32(12, size >>> 0, true);
    yield descriptor;
    offset += descriptor.length;

    centralEntries.push({
      nameBytes,
      crc: crc >>> 0,
      size: size >>> 0,
      offset: localOffset >>> 0,
      dosTime,
      dosDate,
    });
  }

  // Central directory records
  const centralStart = offset;
  let centralSize = 0;
  for (const rec of centralEntries) {
    const cd = new Uint8Array(46 + rec.nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true); // Central directory file header signature
    cdv.setUint16(4, 20, true); // Version made by
    cdv.setUint16(6, 20, true); // Version needed to extract
    cdv.setUint16(8, 0x0808, true); // Flags: UTF-8 + data descriptor
    cdv.setUint16(10, 0, true); // Compression method: STORE
    cdv.setUint16(12, rec.dosTime, true);
    cdv.setUint16(14, rec.dosDate, true);
    cdv.setUint32(16, rec.crc, true);
    cdv.setUint32(20, rec.size, true);
    cdv.setUint32(24, rec.size, true);
    cdv.setUint16(28, rec.nameBytes.length, true);
    cdv.setUint16(30, 0, true); // Extra field length
    cdv.setUint16(32, 0, true); // Comment length
    cdv.setUint16(34, 0, true); // Disk number start
    cdv.setUint16(36, 0, true); // Internal file attributes
    cdv.setUint32(38, 0, true); // External file attributes
    cdv.setUint32(42, rec.offset, true); // Relative offset of local header
    cd.set(rec.nameBytes, 46);

    yield cd;
    centralSize += cd.length;
    offset += cd.length;
  }

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Disk with central directory
  ev.setUint16(8, centralEntries.length, true);
  ev.setUint16(10, centralEntries.length, true);
  ev.setUint32(12, centralSize >>> 0, true);
  ev.setUint32(16, centralStart >>> 0, true);
  ev.setUint16(20, 0, true); // Comment length
  yield eocd;
}
