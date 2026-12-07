import { alignUp, BLOCK_HEADER_SIZE, BlockType, ContainerCodec, ImageCodec } from './constants';
import { dv, getU64, setU64 } from './bytes';
import { decodeContainer, encodeContainer } from './codec';
import { MComicError } from './errors';
import { xxh3 } from './hash';
import { readExact, type RandomAccessReader } from './io';

export interface BlockHeader {
  btype: BlockType;
  ccodec: ContainerCodec;
  icodec: ImageCodec;
  flags: number;
  storedLen: number;
  rawLen: number;
  xxh3: bigint;
  blockId: bigint;
}

export function encodeBlockHeader(h: BlockHeader): Uint8Array {
  const b = new Uint8Array(BLOCK_HEADER_SIZE);
  const v = dv(b);
  v.setUint32(0, h.btype, true);
  b[4] = h.ccodec;
  b[5] = h.icodec;
  v.setUint16(6, h.flags, true);
  setU64(v, 8, h.storedLen);
  setU64(v, 16, h.rawLen);
  setU64(v, 24, h.xxh3);
  setU64(v, 32, h.blockId);
  return b;
}

export function decodeBlockHeader(b: Uint8Array): BlockHeader {
  if (b.length < BLOCK_HEADER_SIZE) throw new MComicError('BAD_BLOCK', 'short block header');
  const v = dv(b);
  const h: BlockHeader = {
    btype: v.getUint32(0, true),
    ccodec: b[4],
    icodec: b[5],
    flags: v.getUint16(6, true),
    storedLen: getU64(v, 8),
    rawLen: getU64(v, 16),
    xxh3: v.getBigUint64(24, true),
    blockId: v.getBigUint64(32, true),
  };
  if (h.btype < 1 || h.btype > 6) throw new MComicError('BAD_BLOCK', `bad block type ${h.btype}`);
  if (h.storedLen < BLOCK_HEADER_SIZE || h.storedLen % 8 !== 0)
    throw new MComicError('BAD_BLOCK', `bad stored_len ${h.storedLen}`);
  return h;
}

export interface EncodedBlock {
  header: BlockHeader;
  /** 完整字节（块头 + 数据 + padding），长度 = header.storedLen */
  bytes: Uint8Array;
}

export interface EncodeBlockOptions {
  ccodec?: ContainerCodec;
  icodec?: ImageCodec;
  level?: number;
  blockId?: bigint;
  flags?: number;
  /** 已知的原始内容哈希（避免重复计算） */
  hash?: bigint;
}

export async function encodeBlock(btype: BlockType, raw: Uint8Array, o: EncodeBlockOptions = {}): Promise<EncodedBlock> {
  const [ccodec, stored] = await encodeContainer(o.ccodec ?? ContainerCodec.Raw, raw, o.level ?? 3);
  const storedLen = alignUp(BLOCK_HEADER_SIZE + stored.length);
  const header: BlockHeader = {
    btype,
    ccodec,
    icodec: o.icodec ?? ImageCodec.None,
    flags: o.flags ?? 0,
    storedLen,
    rawLen: raw.length,
    xxh3: o.hash ?? xxh3(raw),
    blockId: o.blockId ?? 0n,
  };
  const bytes = new Uint8Array(storedLen);
  bytes.set(encodeBlockHeader(header), 0);
  bytes.set(stored, BLOCK_HEADER_SIZE);
  return { header, bytes };
}

export interface ReadBlockOptions {
  expectType?: BlockType;
  verify?: boolean;
  /** 已知 stored_len（来自 Header/目录），一次读完 */
  knownLen?: number;
  /** 文件逻辑尾，越界视为损坏 */
  limit?: number;
}

export interface DecodedBlock {
  header: BlockHeader;
  raw: Uint8Array;
}

export async function readBlock(r: RandomAccessReader, off: number, o: ReadBlockOptions = {}): Promise<DecodedBlock> {
  let first: Uint8Array;
  if (o.knownLen && o.knownLen >= BLOCK_HEADER_SIZE) {
    first = await readExact(r, off, o.knownLen);
  } else {
    first = await readExact(r, off, BLOCK_HEADER_SIZE);
  }
  const header = decodeBlockHeader(first);
  if (o.expectType && header.btype !== o.expectType)
    throw new MComicError('BAD_BLOCK', `expected block type ${o.expectType}, got ${header.btype} @${off}`);
  if (o.limit !== undefined && off + header.storedLen > o.limit)
    throw new MComicError('OUT_OF_RANGE', `block @${off} exceeds file end`);
  let full = first;
  if (first.length < header.storedLen) full = await readExact(r, off, header.storedLen);
  const data = full.subarray(BLOCK_HEADER_SIZE, header.storedLen);
  const raw = decodeContainer(header.ccodec, data, header.rawLen);
  if (o.verify !== false && xxh3(raw) !== header.xxh3)
    throw new MComicError('CHECKSUM', `block @${off} checksum mismatch`);
  return { header, raw };
}

/** 读取完整原始存储字节（Compact 原样拷贝用） */
export async function readBlockStored(r: RandomAccessReader, off: number, storedLen?: number): Promise<{ header: BlockHeader; bytes: Uint8Array }> {
  const len = storedLen ?? decodeBlockHeader(await readExact(r, off, BLOCK_HEADER_SIZE)).storedLen;
  const bytes = await readExact(r, off, len);
  const header = decodeBlockHeader(bytes);
  if (header.storedLen !== len) throw new MComicError('BAD_BLOCK', `stored_len mismatch @${off}`);
  return { header, bytes };
}
