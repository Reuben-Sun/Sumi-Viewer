import { PAGE_ENTRY_SIZE, type ContainerCodec, type ImageCodec } from './constants';
import { dv, getU64, setU64 } from './bytes';
import { MComicError } from './errors';
import { bytesToUuid, uuidToBytes } from './uuid';

export interface PageEntry {
  pageId: string;
  dataOff: number;
  width: number;
  height: number;
  flags: number;
  ccodec: ContainerCodec;
  icodec: ImageCodec;
  reserved: number;
  storedLen: number;
  rawLen: number;
  xxh3: bigint;
}

export function encodePageTable(entries: PageEntry[]): Uint8Array {
  const buf = new Uint8Array(entries.length * PAGE_ENTRY_SIZE);
  const v = dv(buf);
  entries.forEach((e, i) => {
    const o = i * PAGE_ENTRY_SIZE;
    buf.set(uuidToBytes(e.pageId), o);
    setU64(v, o + 16, e.dataOff);
    v.setUint32(o + 24, e.width >>> 0, true);
    v.setUint32(o + 28, e.height >>> 0, true);
    v.setUint32(o + 32, e.flags >>> 0, true);
    buf[o + 36] = e.ccodec;
    buf[o + 37] = e.icodec;
    v.setUint16(o + 38, e.reserved, true);
    setU64(v, o + 40, e.storedLen);
    setU64(v, o + 48, e.rawLen);
    setU64(v, o + 56, e.xxh3);
  });
  return buf;
}

export function decodePageTable(buf: Uint8Array, pageCount: number): PageEntry[] {
  if (buf.length !== pageCount * PAGE_ENTRY_SIZE)
    throw new MComicError('BAD_TABLE', `table size ${buf.length} != page_count ${pageCount} × 64`);
  const v = dv(buf);
  const out: PageEntry[] = [];
  for (let i = 0; i < pageCount; i++) {
    const o = i * PAGE_ENTRY_SIZE;
    out.push({
      pageId: bytesToUuid(buf.subarray(o, o + 16)),
      dataOff: getU64(v, o + 16),
      width: v.getUint32(o + 24, true),
      height: v.getUint32(o + 28, true),
      flags: v.getUint32(o + 32, true),
      ccodec: buf[o + 36],
      icodec: buf[o + 37],
      reserved: v.getUint16(o + 38, true),
      storedLen: getU64(v, o + 40),
      rawLen: getU64(v, o + 48),
      xxh3: v.getBigUint64(o + 56, true),
    });
  }
  return out;
}
