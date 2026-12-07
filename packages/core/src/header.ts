import { FORMAT_VERSION, HEADER_SIZE, MAGIC, SLOT_A_OFF, SLOT_B_OFF } from './constants';
import { dv, getU64, setU64 } from './bytes';
import { xxh3 } from './hash';
import type { RandomAccessReader } from './io';

export interface Header {
  version: number;
  flags: number;
  seq: bigint;
  fileSize: number;
  metaOff: number;
  metaLen: number;
  coverOff: number;
  coverLen: number;
  tableOff: number;
  tableLen: number;
  pageCount: number;
  coverPresent: number;
  coverLayer: number;
  reserved0: number;
  /** 32 字节保留区，未知内容原样回写（§10） */
  reserved1: Uint8Array;
}

export function emptyHeader(): Header {
  return {
    version: FORMAT_VERSION,
    flags: 0,
    seq: 0n,
    fileSize: 0,
    metaOff: 0,
    metaLen: 0,
    coverOff: 0,
    coverLen: 0,
    tableOff: 0,
    tableLen: 0,
    pageCount: 0,
    coverPresent: 0,
    coverLayer: 0,
    reserved0: 0,
    reserved1: new Uint8Array(32),
  };
}

function headerHash(buf: Uint8Array): bigint {
  return xxh3(buf.subarray(0, 24), buf.subarray(32, 128));
}

export function encodeHeader(h: Header): Uint8Array {
  const buf = new Uint8Array(HEADER_SIZE);
  const v = dv(buf);
  buf.set(MAGIC, 0);
  v.setUint16(8, h.version, true);
  v.setUint16(10, HEADER_SIZE, true);
  v.setUint32(12, h.flags >>> 0, true);
  setU64(v, 16, h.seq);
  setU64(v, 32, h.fileSize);
  setU64(v, 40, h.metaOff);
  setU64(v, 48, h.metaLen);
  setU64(v, 56, h.coverOff);
  setU64(v, 64, h.coverLen);
  setU64(v, 72, h.tableOff);
  setU64(v, 80, h.tableLen);
  v.setUint32(88, h.pageCount, true);
  buf[92] = h.coverPresent;
  buf[93] = h.coverLayer;
  v.setUint16(94, h.reserved0, true);
  buf.set(h.reserved1.subarray(0, 32), 96);
  setU64(v, 24, headerHash(buf));
  return buf;
}

export type HeaderStatus = 'ok' | 'empty' | 'bad_magic' | 'bad_hash' | 'bad_size' | 'unsupported_version';

export function decodeHeader(buf: Uint8Array): { status: HeaderStatus; header?: Header } {
  if (buf.length < HEADER_SIZE) return { status: 'empty' };
  if (buf.every((b) => b === 0)) return { status: 'empty' };
  for (let i = 0; i < 8; i++) if (buf[i] !== MAGIC[i]) return { status: 'bad_magic' };
  const v = dv(buf);
  if (v.getUint16(10, true) !== HEADER_SIZE) return { status: 'bad_size' };
  if (v.getBigUint64(24, true) !== headerHash(buf)) return { status: 'bad_hash' };
  const version = v.getUint16(8, true);
  if (version !== FORMAT_VERSION) return { status: 'unsupported_version' };
  try {
    return {
      status: 'ok',
      header: {
        version,
        flags: v.getUint32(12, true),
        seq: v.getBigUint64(16, true),
        fileSize: getU64(v, 32),
        metaOff: getU64(v, 40),
        metaLen: getU64(v, 48),
        coverOff: getU64(v, 56),
        coverLen: getU64(v, 64),
        tableOff: getU64(v, 72),
        tableLen: getU64(v, 80),
        pageCount: v.getUint32(88, true),
        coverPresent: buf[92],
        coverLayer: buf[93],
        reserved0: v.getUint16(94, true),
        reserved1: buf.slice(96, 128),
      },
    };
  } catch {
    return { status: 'bad_size' };
  }
}

export interface SlotInfo {
  slot: 0 | 1;
  offset: number;
  status: HeaderStatus;
  header?: Header;
}

export async function readSlots(r: RandomAccessReader): Promise<[SlotInfo, SlotInfo]> {
  const buf = await r.read(0, HEADER_SIZE * 2);
  const a = decodeHeader(buf.subarray(SLOT_A_OFF, SLOT_A_OFF + HEADER_SIZE));
  const b = decodeHeader(buf.subarray(SLOT_B_OFF, SLOT_B_OFF + HEADER_SIZE));
  return [
    { slot: 0, offset: SLOT_A_OFF, ...a },
    { slot: 1, offset: SLOT_B_OFF, ...b },
  ];
}

/** 按 seq 降序返回所有有效槽 */
export function rankSlots(slots: SlotInfo[]): SlotInfo[] {
  return slots
    .filter((s) => s.status === 'ok' && s.header)
    .sort((x, y) => (x.header!.seq > y.header!.seq ? -1 : x.header!.seq < y.header!.seq ? 1 : x.slot - y.slot));
}

export function slotOffset(slot: 0 | 1): number {
  return slot === 0 ? SLOT_A_OFF : SLOT_B_OFF;
}
