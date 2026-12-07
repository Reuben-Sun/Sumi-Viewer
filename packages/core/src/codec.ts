import { decompress as fzstdDecompress } from 'fzstd';
import { ContainerCodec } from './constants';
import { MComicError } from './errors';

export type ZstdCompressor = (data: Uint8Array, level: number) => Promise<Uint8Array> | Uint8Array;

let zstdCompressor: ZstdCompressor | null = null;

/**
 * 注入 zstd 压缩器（Node: zlib.zstdCompressSync；Electron 渲染进程: 经 IPC 调主进程）。
 * 未注入时写入端自动回落为 raw（仍是合法文件）。
 */
export function setZstdCompressor(fn: ZstdCompressor | null): void {
  zstdCompressor = fn;
}

export function hasZstdCompressor(): boolean {
  return zstdCompressor !== null;
}

/**
 * 计算 data 开头第一个 zstd 帧（及其前置 skippable 帧）的精确长度。
 * Block 数据后有 8 字节对齐 padding，解压前必须裁掉。
 */
export function zstdFrameLength(data: Uint8Array): number {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let p = 0;
  for (;;) {
    if (p + 4 > data.length) throw new MComicError('CODEC', 'zstd: truncated frame');
    const magic = v.getUint32(p, true);
    if ((magic & 0xfffffff0) === 0x184d2a50) {
      const size = v.getUint32(p + 4, true);
      p += 8 + size;
      continue;
    }
    if (magic !== 0xfd2fb528) throw new MComicError('CODEC', 'zstd: bad magic');
    p += 4;
    const fhd = data[p++];
    const fcsFlag = fhd >> 6;
    const single = (fhd >> 5) & 1;
    const checksum = (fhd >> 2) & 1;
    const dictFlag = fhd & 3;
    if (!single) p += 1;
    p += [0, 1, 2, 4][dictFlag];
    p += fcsFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
    for (;;) {
      if (p + 3 > data.length) throw new MComicError('CODEC', 'zstd: truncated block');
      const bh = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16);
      p += 3;
      const last = bh & 1;
      const type = (bh >> 1) & 3;
      const size = bh >>> 3;
      if (type === 3) throw new MComicError('CODEC', 'zstd: reserved block type');
      p += type === 1 ? 1 : size;
      if (last) break;
    }
    if (checksum) p += 4;
    if (p > data.length) throw new MComicError('CODEC', 'zstd: truncated');
    return p;
  }
}

/** LZ4 block 格式解压（输出达到 rawLen 即停，天然忽略尾部 padding） */
export function lz4DecompressBlock(src: Uint8Array, rawLen: number): Uint8Array {
  const dst = new Uint8Array(rawLen);
  let s = 0;
  let d = 0;
  while (s < src.length && d < rawLen) {
    const token = src[s++];
    let lit = token >> 4;
    if (lit === 15) {
      let b: number;
      do {
        b = src[s++];
        lit += b;
      } while (b === 255);
    }
    if (d + lit > rawLen || s + lit > src.length) throw new MComicError('CODEC', 'lz4: literal overflow');
    dst.set(src.subarray(s, s + lit), d);
    s += lit;
    d += lit;
    if (d >= rawLen) break;
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d) throw new MComicError('CODEC', 'lz4: bad offset');
    let mlen = token & 15;
    if (mlen === 15) {
      let b: number;
      do {
        b = src[s++];
        mlen += b;
      } while (b === 255);
    }
    mlen += 4;
    if (d + mlen > rawLen) throw new MComicError('CODEC', 'lz4: match overflow');
    let m = d - offset;
    for (let i = 0; i < mlen; i++) dst[d++] = dst[m++];
  }
  if (d !== rawLen) throw new MComicError('CODEC', 'lz4: short output');
  return dst;
}

export function decodeContainer(ccodec: number, data: Uint8Array, rawLen: number): Uint8Array {
  switch (ccodec) {
    case ContainerCodec.Raw:
      if (data.length < rawLen) throw new MComicError('CODEC', 'raw: truncated');
      return data.subarray(0, rawLen);
    case ContainerCodec.Zstd: {
      const len = zstdFrameLength(data);
      const out = fzstdDecompress(data.subarray(0, len), new Uint8Array(rawLen));
      if (out.length !== rawLen) throw new MComicError('CODEC', 'zstd: length mismatch');
      return out;
    }
    case ContainerCodec.Lz4:
      return lz4DecompressBlock(data, rawLen);
    default:
      throw new MComicError('CODEC', `unknown container codec ${ccodec}`);
  }
}

/** 返回 [实际使用的 ccodec, 存储字节] */
export async function encodeContainer(
  ccodec: ContainerCodec,
  raw: Uint8Array,
  level = 3,
): Promise<[ContainerCodec, Uint8Array]> {
  if (ccodec === ContainerCodec.Zstd && zstdCompressor) {
    const out = await zstdCompressor(raw, level);
    // 压缩无收益时存 raw
    if (out.length < raw.length) return [ContainerCodec.Zstd, out];
  }
  return [ContainerCodec.Raw, raw];
}
