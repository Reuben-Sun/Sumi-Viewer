import { inflateSync } from 'fflate';
import { readExact, type RandomAccessFile, type RandomAccessReader } from './io';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  crc32: number;
  localOffset: number;
  isDir: boolean;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, prev = 0): number {
  let c = ~prev >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function decodeName(b: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    try {
      return new TextDecoder('gbk').decode(b);
    } catch {
      return new TextDecoder('latin1').decode(b);
    }
  }
}

/** ZIP 随机读取：只读中央目录，按需解压单个成员 */
export class ZipReader {
  private constructor(
    private src: RandomAccessReader,
    readonly entries: ZipEntry[],
  ) {}

  static async open(src: RandomAccessReader): Promise<ZipReader> {
    const size = await src.size();
    const tailLen = Math.min(size, 65557);
    const tail = await readExact(src, size - tailLen, tailLen);
    const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('not a zip file');
    let count = tv.getUint16(eocd + 10, true);
    let cdSize = tv.getUint32(eocd + 12, true);
    let cdOff = tv.getUint32(eocd + 16, true);
    // ZIP64
    if (cdOff === 0xffffffff || count === 0xffff) {
      const locPos = eocd - 20;
      if (locPos >= 0 && tv.getUint32(locPos, true) === 0x07064b50) {
        const z64Off = Number(tv.getBigUint64(locPos + 8, true));
        const z = await readExact(src, z64Off, 56);
        const zv = new DataView(z.buffer, z.byteOffset, z.byteLength);
        if (zv.getUint32(0, true) === 0x06064b50) {
          count = Number(zv.getBigUint64(32, true));
          cdSize = Number(zv.getBigUint64(40, true));
          cdOff = Number(zv.getBigUint64(48, true));
        }
      }
    }
    const cd = await readExact(src, cdOff, cdSize);
    const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const entries: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const flags = v.getUint16(p + 8, true);
      const method = v.getUint16(p + 10, true);
      const crc = v.getUint32(p + 16, true);
      let csize = v.getUint32(p + 20, true);
      let usize = v.getUint32(p + 24, true);
      const nlen = v.getUint16(p + 28, true);
      const elen = v.getUint16(p + 30, true);
      const clen = v.getUint16(p + 32, true);
      let loff = v.getUint32(p + 42, true);
      const name = decodeName(cd.subarray(p + 46, p + 46 + nlen), (flags & 0x800) !== 0);
      // ZIP64 extra
      let e = p + 46 + nlen;
      const eend = e + elen;
      while (e + 4 <= eend) {
        const id = v.getUint16(e, true);
        const sz = v.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (usize === 0xffffffff) (usize = Number(v.getBigUint64(q, true))), (q += 8);
          if (csize === 0xffffffff) (csize = Number(v.getBigUint64(q, true))), (q += 8);
          if (loff === 0xffffffff) (loff = Number(v.getBigUint64(q, true))), (q += 8);
        }
        e += 4 + sz;
      }
      entries.push({ name, method, compressedSize: csize, size: usize, crc32: crc, localOffset: loff, isDir: name.endsWith('/') });
      p += 46 + nlen + elen + clen;
    }
    return new ZipReader(src, entries);
  }

  async read(entry: ZipEntry): Promise<Uint8Array> {
    const lh = await readExact(this.src, entry.localOffset, 30);
    const lv = new DataView(lh.buffer, lh.byteOffset, lh.byteLength);
    if (lv.getUint32(0, true) !== 0x04034b50) throw new Error('bad local header');
    const dataOff = entry.localOffset + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
    const data = await readExact(this.src, dataOff, entry.compressedSize);
    if (entry.method === 0) return data;
    if (entry.method === 8) return inflateSync(data, { out: new Uint8Array(entry.size) });
    throw new Error(`unsupported zip method ${entry.method}`);
  }
}

/** 仅存储（store）模式 ZIP 写入器，导出 CBZ 用（图片已压缩，无需 deflate） */
export class ZipStoreWriter {
  private pos = 0;
  private central: Uint8Array[] = [];
  private count = 0;
  constructor(private file: RandomAccessFile) {}

  async add(name: string, data: Uint8Array, date = new Date()): Promise<void> {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    if (this.pos + data.length > 0xfffffff0) throw new Error('CBZ > 4GB not supported');
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    const off = this.pos;
    await this.file.write(this.pos, lh);
    this.pos += lh.length;
    await this.file.write(this.pos, data);
    this.pos += data.length;

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, off, true);
    ch.set(nameBytes, 46);
    this.central.push(ch);
    this.count++;
  }

  async finish(): Promise<void> {
    const cdOff = this.pos;
    for (const c of this.central) {
      await this.file.write(this.pos, c);
      this.pos += c.length;
    }
    const e = new Uint8Array(22);
    const ev = new DataView(e.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, this.count, true);
    ev.setUint16(10, this.count, true);
    ev.setUint32(12, this.pos - cdOff, true);
    ev.setUint32(16, cdOff, true);
    await this.file.write(this.pos, e);
    this.pos += 22;
    await this.file.sync();
  }
}
