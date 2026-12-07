import {
  Archive,
  ZipReader,
  initCore,
  isImageFileName,
  naturalCompare,
  probeImage,
  type RandomAccessReader,
  type ReadingDirection,
  type ZipEntry,
} from '@sumi/core';
import { openPdf, type PdfDoc } from './pdf';

export type BookKind = 'mcomic' | 'pdf' | 'cbz' | 'image';

export interface PageSize {
  width: number;
  height: number;
}

export interface LoadedPage {
  blob: Blob;
  width: number;
  height: number;
}

export interface LoadOptions {
  /** 目标渲染宽度（像素，PDF 用于决定栅格化分辨率） */
  targetWidth?: number;
  signal?: AbortSignal;
}

export interface BookSource {
  readonly kind: BookKind;
  readonly title: string;
  readonly pageCount: number;
  readonly direction: ReadingDirection;
  /** 跨端稳定页 ID（进度/书签以此为键） */
  readonly pageIds: string[];
  /** 已知尺寸（MCOMIC 目录冗余字段；PDF 打开时读取；CBZ 加载后补全） */
  pageSize(i: number): PageSize | null;
  loadPage(i: number, opts?: LoadOptions): Promise<LoadedPage>;
  cover(): Promise<Blob | null>;
  close(): Promise<void>;
  /** 尺寸更新通知（CBZ 懒探测） */
  onSizeChange?: (i: number) => void;
}

/** 解码一次拿像素尺寸；环境不支持时返回 null（渲染端会按字节解码显示） */
async function decodeSize(blob: Blob): Promise<PageSize | null> {
  const g = globalThis as { createImageBitmap?: (b: Blob) => Promise<ImageBitmap> };
  if (typeof g.createImageBitmap === 'function') {
    const bmp = await g.createImageBitmap(blob).catch(() => null);
    if (bmp) {
      const s = { width: bmp.width, height: bmp.height };
      bmp.close();
      return s;
    }
  }
  if (typeof document !== 'undefined') {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        resolve(null);
        URL.revokeObjectURL(url);
      };
      img.src = url;
    });
  }
  return null;
}

function toBlob(bytes: Uint8Array, mime: string): Blob {
  return new Blob([bytes as BlobPart], { type: mime });
}

export class MComicSource implements BookSource {
  readonly kind = 'mcomic';
  readonly pageIds: string[];
  constructor(
    readonly archive: Archive,
    private reader: RandomAccessReader,
    private fallbackTitle: string,
  ) {
    this.pageIds = archive.pages.map((p) => p.pageId);
  }
  get title() {
    return this.archive.meta.title || this.fallbackTitle;
  }
  get pageCount() {
    return this.archive.pageCount;
  }
  get direction() {
    return this.archive.meta.readingDirection;
  }
  pageSize(i: number) {
    const p = this.archive.pages[i];
    return p && p.width && p.height ? { width: p.width, height: p.height } : null;
  }
  async loadPage(i: number): Promise<LoadedPage> {
    const b = await this.archive.pageBytes(i);
    const s = this.pageSize(i) ?? probeImage(b.bytes);
    return { blob: toBlob(b.bytes, b.mime), width: s.width, height: s.height };
  }
  async cover() {
    const c = await this.archive.cover();
    return c ? toBlob(c.bytes, c.mime) : null;
  }
  async close() {
    await this.reader.close?.();
  }
}

export class CbzSource implements BookSource {
  readonly kind = 'cbz';
  readonly direction: ReadingDirection = 'ltr';
  readonly pageIds: string[];
  private sizes: (PageSize | null)[];
  onSizeChange?: (i: number) => void;
  constructor(
    private zip: ZipReader,
    private entries: ZipEntry[],
    private reader: RandomAccessReader,
    readonly title: string,
  ) {
    this.pageIds = entries.map((e) => `zip:${e.name}`);
    this.sizes = entries.map(() => null);
  }
  static async open(reader: RandomAccessReader, title: string) {
    const zip = await ZipReader.open(reader);
    const entries = zip.entries
      .filter((e) => !e.isDir && isImageFileName(e.name) && !e.name.startsWith('__MACOSX') && !/(^|\/)\./.test(e.name))
      .sort((a, b) => naturalCompare(a.name, b.name));
    return new CbzSource(zip, entries, reader, title);
  }
  get pageCount() {
    return this.entries.length;
  }
  pageSize(i: number) {
    return this.sizes[i];
  }
  async loadPage(i: number): Promise<LoadedPage> {
    const bytes = await this.zip.read(this.entries[i]);
    const info = probeImage(bytes);
    if (!this.sizes[i] && info.width) {
      this.sizes[i] = { width: info.width, height: info.height };
      this.onSizeChange?.(i);
    }
    return { blob: toBlob(bytes, info.mime), width: info.width, height: info.height };
  }
  async cover() {
    if (!this.entries.length) return null;
    return (await this.loadPage(0)).blob;
  }
  async close() {
    await this.reader.close?.();
  }
}

export class PdfSource implements BookSource {
  readonly kind = 'pdf';
  readonly direction: ReadingDirection = 'ltr';
  readonly pageIds: string[];
  constructor(
    private doc: PdfDoc,
    private reader: RandomAccessReader,
    readonly title: string,
  ) {
    this.pageIds = doc.sizes.map((_, i) => `pdf:${i}`);
  }
  get pageCount() {
    return this.doc.sizes.length;
  }
  pageSize(i: number) {
    return this.doc.sizes[i] ?? null;
  }
  async loadPage(i: number, opts: LoadOptions = {}): Promise<LoadedPage> {
    return this.doc.render(i, opts.targetWidth ?? 1600);
  }
  async cover() {
    if (!this.pageCount) return null;
    return (await this.doc.render(0, 512)).blob;
  }
  async close() {
    await this.doc.destroy();
    await this.reader.close?.();
  }
}

export function detectKind(head: Uint8Array, name = ''): BookKind | null {
  if (head[0] === 0x4d && head[1] === 0x43 && head[2] === 0x4f && head[3] === 0x4d && head[4] === 0x49 && head[5] === 0x43) return 'mcomic';
  // %PDF 可能不在第 0 字节（前置垃圾），查找前 1KB
  for (let i = 0; i < Math.min(head.length - 4, 1024); i++)
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b) return 'cbz';
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'mcomic') return 'mcomic';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'cbz' || ext === 'zip') return 'cbz';
  if (isImageFileName(name) || probeImage(head).kind !== 'unknown') return 'image';
  return null;
}

export function stripExt(name: string) {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/\.(mcomic|pdf|cbz|zip|png|jpe?g|jfif|webp|avif|jxl|gif|bmp)$/i, '');
}

/** 打开任意支持的书籍文件 */
export async function openBook(reader: RandomAccessReader, name: string): Promise<BookSource> {
  await initCore();
  const head = await reader.read(0, 1024);
  const kind = detectKind(head, name);
  const title = stripExt(name);
  switch (kind) {
    case 'mcomic':
      return new MComicSource(await Archive.open(reader), reader, title);
    case 'pdf':
      return new PdfSource(await openPdf(reader), reader, title);
    case 'cbz':
      return CbzSource.open(reader, title);
    case 'image':
      return new SingleImageSource(reader, name);
    default:
      throw new Error('不支持的文件格式');
  }
}

/**
 * 单张 / 多张图片：一页 = 一个图片文件。
 * - 单张图片：打开即读这一张
 * - 多张图片或文件夹：按自然排序，标签页式阅读（不落盘，需要收藏请另存为 MCOMIC）
 */
export interface ImageEntry {
  /** 稳定页 ID（文件路径 / URI），进度以此为键 */
  id: string;
  name: string;
  /** 懒加载原始字节；仅当前页及其预取页会被读取 */
  load: () => Promise<Uint8Array>;
}

export class ImageSource implements BookSource {
  readonly kind = 'image';
  readonly direction: ReadingDirection = 'ltr';
  readonly pageIds: string[];
  private sizes: (PageSize | null)[];
  private cache = new Map<number, Uint8Array>();
  onSizeChange?: (i: number) => void;

  constructor(
    private entries: ImageEntry[],
    readonly title: string,
  ) {
    this.pageIds = entries.map((e) => `img:${e.id}`);
    this.sizes = entries.map(() => null);
  }

  get pageCount() {
    return this.entries.length;
  }

  pageSize(i: number) {
    return this.sizes[i] ?? null;
  }

  async loadPage(i: number): Promise<LoadedPage> {
    const e = this.entries[i];
    if (!e) throw new Error(`page ${i} out of range`);
    let bytes = this.cache.get(i);
    if (!bytes) {
      bytes = await e.load();
      this.cache.set(i, bytes);
      // 只保留少量（大图内存）；PageCache 已做 LRU，这里只是避免重复读盘
      if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value as number);
    }
    const info = probeImage(bytes);
    let { width, height } = info;
    if (!width || !height) {
      // GIF/BMP 等嗅探不到尺寸的格式：解码一次拿尺寸（无 createImageBitmap 时用 <img>）
      const dims = await decodeSize(new Blob([bytes as BlobPart], { type: info.mime }));
      if (dims) {
        width = dims.width;
        height = dims.height;
      }
    }
    if (!this.sizes[i] && width) {
      this.sizes[i] = { width, height };
      this.onSizeChange?.(i);
    }
    return { blob: new Blob([bytes as BlobPart], { type: info.mime }), width, height };
  }

  async cover() {
    if (!this.entries.length) return null;
    return (await this.loadPage(0)).blob;
  }

  async close() {
    this.cache.clear();
  }
}

/** 单张图片（复用已打开的 reader；只读一次，之后走内存） */
export class SingleImageSource extends ImageSource {
  private once: Promise<Uint8Array> | null = null;
  constructor(
    private reader: RandomAccessReader,
    name: string,
  ) {
    super([{ id: name, name, load: () => this.bytes() }], stripExt(name));
  }
  private bytes(): Promise<Uint8Array> {
    this.once ??= (async () => {
      const size = await this.reader.size();
      return this.reader.read(0, size);
    })();
    return this.once;
  }
  override async close() {
    await super.close();
    await this.reader.close?.();
  }
}

/** 多张图片（每个文件打开一次、读完即关） */
export function openImageList(paths: string[], open: (path: string) => Promise<RandomAccessReader>, title?: string): ImageSource {
  const sorted = [...paths].sort(naturalCompare);
  return new ImageSource(
    sorted.map((p) => ({
      id: p,
      name: p,
      load: async () => {
        const r = await open(p);
        try {
          const size = await r.size();
          return await r.read(0, size);
        } finally {
          await r.close?.();
        }
      },
    })),
    title ?? (sorted.length === 1 ? stripExt(sorted[0]) : `${stripExt(sorted[0])} 等 ${sorted.length} 张`),
  );
}
