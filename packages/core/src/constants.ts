/** MCOMIC v1 常量（设计文档附录 A） */
export const MAGIC = new Uint8Array([0x4d, 0x43, 0x4f, 0x4d, 0x49, 0x43, 0x00, 0x01]); // "MCOMIC\0\x01"
export const FORMAT_VERSION = 1;
export const HEADER_SIZE = 128;
export const SLOT_A_OFF = 0x000;
export const SLOT_B_OFF = 0x080;
export const BLOCK_AREA_START = 0x100;
export const BLOCK_HEADER_SIZE = 40;
export const PAGE_ENTRY_SIZE = 64;
export const ALIGN = 8;

export enum BlockType {
  Meta = 1,
  Cover = 2,
  PageTable = 3,
  Page = 4,
  Trailer = 5,
  ThumbCache = 6,
}

export enum ContainerCodec {
  Raw = 0,
  Zstd = 1,
  Lz4 = 2,
}

export enum ImageCodec {
  None = 0,
  WebP = 1,
  Png = 2,
  Jpeg = 3,
  Avif = 4,
  Jxl = 5,
}

/** Header flags（§3.4） */
export const HeaderFlag = {
  Encrypted: 1 << 0,
  HasTrailer: 1 << 1,
  Dedup: 1 << 2,
  TableSortedByLen: 1 << 3,
  ReadOnly: 1 << 4,
  AvifPrimary: 1 << 5,
} as const;

/** Block flags（§3.3） */
export const BlockFlag = {
  Encrypted: 1 << 0,
} as const;

/** Page entry flags（§3.6） */
export const PageFlag = {
  Encrypted: 1 << 0,
  Dedup: 1 << 1,
  CoverSource: 1 << 2,
} as const;

export const IMAGE_MIME: Record<ImageCodec, string> = {
  [ImageCodec.None]: 'application/octet-stream',
  [ImageCodec.WebP]: 'image/webp',
  [ImageCodec.Png]: 'image/png',
  [ImageCodec.Jpeg]: 'image/jpeg',
  [ImageCodec.Avif]: 'image/avif',
  [ImageCodec.Jxl]: 'image/jxl',
};

export const IMAGE_EXT: Record<ImageCodec, string> = {
  [ImageCodec.None]: 'bin',
  [ImageCodec.WebP]: 'webp',
  [ImageCodec.Png]: 'png',
  [ImageCodec.Jpeg]: 'jpg',
  [ImageCodec.Avif]: 'avif',
  [ImageCodec.Jxl]: 'jxl',
};

export function alignUp(n: number, a = ALIGN): number {
  const r = n % a;
  return r === 0 ? n : n + (a - r);
}
