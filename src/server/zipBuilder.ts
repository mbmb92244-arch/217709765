import zlib from 'zlib';

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  name: string;
  content: Buffer | string;
}

export function createZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const createdDirs = new Set<string>();
  let offset = 0;

  // Build valid DOS timestamp from current UTC date/time
  const now = new Date();
  const dosTime =
    ((now.getUTCHours() & 0x1f) << 11) |
    ((now.getUTCMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getUTCSeconds() / 2)) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getUTCFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getUTCMonth() + 1) & 0x0f) << 5) |
    (now.getUTCDate() & 0x1f);

  const appendEntry = (name: string, dataBuf: Buffer, isDir: boolean) => {
    const cleanName = isDir ? (name.endsWith('/') ? name : `${name}/`) : name;
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const isAscii = nameBuf.every((b) => b < 0x80);
    const flags = isAscii ? 0x0000 : 0x0800;

    const crc = isDir ? 0 : crc32(dataBuf);
    const uncompSize = isDir ? 0 : dataBuf.length;

    let compMethod = 0; // STORE
    let payload = isDir ? Buffer.alloc(0) : dataBuf;
    if (!isDir && dataBuf.length > 0) {
      const deflated = zlib.deflateRawSync(dataBuf, { level: 6 });
      if (deflated.length < dataBuf.length) {
        compMethod = 8; // DEFLATE
        payload = deflated;
      }
    }
    const compSize = payload.length;
    const versionNeeded = compMethod === 8 ? 20 : 10;
    const externalAttr = isDir ? 0x10 : 0x20; // DOS directory / archive attribute

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(versionNeeded, 4); // version needed to extract
    localHeader.writeUInt16LE(flags, 6); // general purpose bit flag
    localHeader.writeUInt16LE(compMethod, 8); // compression method
    localHeader.writeUInt16LE(dosTime, 10); // mod time
    localHeader.writeUInt16LE(dosDate, 12); // mod date
    localHeader.writeUInt32LE(crc, 14); // crc-32
    localHeader.writeUInt32LE(compSize, 18); // compressed size
    localHeader.writeUInt32LE(uncompSize, 22); // uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26); // file name length
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by (MS-DOS / 2.0)
    centralHeader.writeUInt16LE(versionNeeded, 6); // version needed to extract
    centralHeader.writeUInt16LE(flags, 8); // general purpose bit flag
    centralHeader.writeUInt16LE(compMethod, 10); // compression method
    centralHeader.writeUInt16LE(dosTime, 12); // mod time
    centralHeader.writeUInt16LE(dosDate, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16); // crc-32
    centralHeader.writeUInt32LE(compSize, 20); // compressed size
    centralHeader.writeUInt32LE(uncompSize, 24); // uncompressed size
    centralHeader.writeUInt16LE(nameBuf.length, 28); // file name length
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(externalAttr, 38); // external file attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  };

  let entryCount = 0;
  for (const entry of entries) {
    const normalized = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const slashParts = normalized.split('/');
    if (slashParts.length > 1) {
      let dirAcc = '';
      for (let i = 0; i < slashParts.length - 1; i++) {
        dirAcc += `${slashParts[i]}/`;
        if (!createdDirs.has(dirAcc)) {
          createdDirs.add(dirAcc);
          appendEntry(dirAcc, Buffer.alloc(0), true);
          entryCount++;
        }
      }
    }

    const dataBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, 'utf8');
    appendEntry(normalized, dataBuf, false);
    entryCount++;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Generate crisp rounded-red play-triangle PNG icons without external image libs
export function createPlayIconPng(size: number): Buffer {
  const rowSize = 1 + size * 4;
  const raw = Buffer.alloc(rowSize * size);

  const radius = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;

      // Rounded rect distance
      const dx = Math.max(0, Math.abs(x + 0.5 - cx) - (cx - radius));
      const dy = Math.max(0, Math.abs(y + 0.5 - cy) - (cy - radius));
      const dist = Math.hypot(dx, dy);

      if (dist > radius) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // White play triangle centered slightly right
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const left = 0.36;
      const right = 0.72;
      const progress = (nx - left) / (right - left);
      const inTriangle =
        nx >= left &&
        nx <= right &&
        Math.abs(ny - 0.5) <= 0.24 * (1 - progress);

      if (inTriangle) {
        raw[px] = 255;
        raw[px + 1] = 255;
        raw[px + 2] = 255;
        raw[px + 3] = 255;
      } else {
        raw[px] = 220;
        raw[px + 1] = 38;
        raw[px + 2] = 38;
        raw[px + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}
