import { ImageCodec, IMAGE_MIME } from './constants';

export type ImageKind = 'webp' | 'png' | 'jpeg' | 'avif' | 'jxl' | 'gif' | 'bmp' | 'unknown';

export interface ImageInfo {
  kind: ImageKind;
  mime: string;
  icodec: ImageCodec;
  width: number;
  height: number;
}

const KIND_TO_CODEC: Record<ImageKind, ImageCodec> = {
  webp: ImageCodec.WebP,
  png: ImageCodec.Png,
  jpeg: ImageCodec.Jpeg,
  avif: ImageCodec.Avif,
  jxl: ImageCodec.Jxl,
  gif: ImageCodec.None,
  bmp: ImageCodec.None,
  unknown: ImageCodec.None,
};

const KIND_MIME: Record<ImageKind, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
  jxl: 'image/jxl',
  gif: 'image/gif',
  bmp: 'image/bmp',
  unknown: 'application/octet-stream',
};

export function mimeForCodec(c: ImageCodec): string {
  return IMAGE_MIME[c] ?? 'application/octet-stream';
}

export function sniffImage(b: Uint8Array): ImageKind {
  if (b.length < 12) return 'unknown';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return 'webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if (b[0] === 0xff && b[1] === 0x0a) return 'jxl';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') return 'avif';
  }
  if (b.length >= 12 && b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x0c && b[4] === 0x4a && b[5] === 0x58 && b[6] === 0x4c) return 'jxl';
  return 'unknown';
}

function be16(b: Uint8Array, o: number) {
  return (b[o] << 8) | b[o + 1];
}
function be32(b: Uint8Array, o: number) {
  return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}
function le16(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8);
}
function le24(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
}
function le32(b: Uint8Array, o: number) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
}

function dims(kind: ImageKind, b: Uint8Array): [number, number] {
  try {
    switch (kind) {
      case 'png':
        return [be32(b, 16), be32(b, 20)];
      case 'gif':
        return [le16(b, 6), le16(b, 8)];
      case 'bmp':
        return [le32(b, 18), Math.abs(new DataView(b.buffer, b.byteOffset).getInt32(22, true))];
      case 'webp': {
        const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
        if (chunk === 'VP8X') return [le24(b, 24) + 1, le24(b, 27) + 1];
        if (chunk === 'VP8L') {
          const bits = le32(b, 21);
          return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
        }
        if (chunk === 'VP8 ') return [le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff];
        return [0, 0];
      }
      case 'jpeg': {
        let o = 2;
        while (o + 9 < b.length) {
          if (b[o] !== 0xff) {
            o++;
            continue;
          }
          const m = b[o + 1];
          if (m === 0xff) {
            o++;
            continue;
          }
          if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
            o += 2;
            continue;
          }
          const len = be16(b, o + 2);
          if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
            return [be16(b, o + 7), be16(b, o + 5)];
          }
          o += 2 + len;
        }
        return [0, 0];
      }
      case 'avif': {
        // 查找 ispe box
        for (let i = 0; i + 20 < Math.min(b.length, 4096); i++) {
          if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) {
            return [be32(b, i + 8), be32(b, i + 12)];
          }
        }
        return [0, 0];
      }
      default:
        return [0, 0];
    }
  } catch {
    return [0, 0];
  }
}

export function probeImage(b: Uint8Array): ImageInfo {
  const kind = sniffImage(b);
  const [width, height] = dims(kind, b);
  return { kind, mime: KIND_MIME[kind], icodec: KIND_TO_CODEC[kind], width, height };
}

/** 可直接存入 MCOMIC 的原图格式 */
export function isStorableKind(k: ImageKind): boolean {
  return k === 'webp' || k === 'png' || k === 'jpeg' || k === 'avif' || k === 'jxl';
}

export const IMAGE_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg', 'jfif', 'avif', 'jxl', 'gif', 'bmp'];

export function isImageFileName(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTENSIONS.includes(ext);
}
