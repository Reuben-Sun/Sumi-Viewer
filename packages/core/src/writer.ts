import { alignUp, BLOCK_AREA_START, BlockType, ContainerCodec, HEADER_SIZE, ImageCodec, PageFlag, SLOT_A_OFF, SLOT_B_OFF } from './constants';
import { encodeBlock, type BlockHeader } from './block';
import { emptyHeader, encodeHeader, type Header } from './header';
import type { RandomAccessFile } from './io';
import { serializeMetadata, type Metadata } from './metadata';
import { encodePageTable, type PageEntry } from './pagetable';
import { probeImage } from './image';
import { xxh3 } from './hash';
import { uuidv4 } from './uuid';
import { MComicError } from './errors';

export interface PageInput {
  bytes: Uint8Array;
  width?: number;
  height?: number;
  icodec?: ImageCodec;
  pageId?: string;
  ccodec?: ContainerCodec;
  flags?: number;
}

export interface CoverInput {
  bytes: Uint8Array;
  icodec?: ImageCodec;
}

export interface BuildOptions {
  /** 相同内容页共用一个块（Header flag bit2） */
  dedup?: boolean;
  metaCodec?: ContainerCodec;
  tableCodec?: ContainerCodec;
}

export interface FinishOptions {
  meta: Metadata;
  cover?: CoverInput | null;
  /** 封面来源页 id（目录 flag bit2） */
  coverSourceId?: string | null;
  headerFlags?: number;
  reserved1?: Uint8Array;
  seq?: bigint;
}

/** 将数据追加写入文件的游标 */
export class Appender {
  constructor(
    readonly file: RandomAccessFile,
    public pos: number,
  ) {}
  async append(bytes: Uint8Array): Promise<number> {
    const off = this.pos;
    await this.file.write(off, bytes);
    this.pos += bytes.length;
    return off;
  }
}

export function entryFromBlock(pageId: string, off: number, h: BlockHeader, width: number, height: number, flags = 0): PageEntry {
  return {
    pageId,
    dataOff: off,
    width,
    height,
    flags,
    ccodec: h.ccodec,
    icodec: h.icodec,
    reserved: 0,
    storedLen: h.storedLen,
    rawLen: h.rawLen,
    xxh3: h.xxh3,
  };
}

export function preparePage(p: PageInput): { icodec: ImageCodec; width: number; height: number } {
  let { width, height, icodec } = p;
  if (!width || !height || icodec === undefined) {
    const info = probeImage(p.bytes);
    width ||= info.width;
    height ||= info.height;
    icodec ??= info.icodec;
  }
  return { icodec: icodec ?? ImageCodec.None, width: width ?? 0, height: height ?? 0 };
}

export async function writePageBlock(app: Appender, p: PageInput): Promise<PageEntry> {
  const { icodec, width, height } = preparePage(p);
  const blk = await encodeBlock(BlockType.Page, p.bytes, { ccodec: p.ccodec ?? ContainerCodec.Raw, icodec, level: 3 });
  const off = await app.append(blk.bytes);
  return entryFromBlock(p.pageId ?? uuidv4(), off, blk.header, width, height, p.flags ?? 0);
}

/**
 * 写入"目录层"（封面、元数据、页表）并提交 Header。
 * 先写块 → sync → 写 header 槽 → sync（§6.3）。
 */
export async function commitDirectory(
  app: Appender,
  pages: PageEntry[],
  o: FinishOptions & BuildOptions & { slotOff: number; clearOtherSlot?: number | null; coverStored?: { off: number; len: number } | null },
): Promise<Header> {
  const h = emptyHeader();
  h.flags = o.headerFlags ?? 0;
  if (o.reserved1) h.reserved1 = o.reserved1.slice(0, 32);
  h.seq = o.seq ?? 1n;

  const entries = pages.map((e) => ({
    ...e,
    flags: o.coverSourceId && e.pageId === o.coverSourceId ? e.flags | PageFlag.CoverSource : e.flags & ~PageFlag.CoverSource,
  }));

  if (o.cover) {
    const info = probeImage(o.cover.bytes);
    const cb = await encodeBlock(BlockType.Cover, o.cover.bytes, { icodec: o.cover.icodec ?? info.icodec });
    h.coverOff = await app.append(cb.bytes);
    h.coverLen = cb.bytes.length;
    h.coverPresent = 1;
  } else if (o.coverStored) {
    h.coverOff = o.coverStored.off;
    h.coverLen = o.coverStored.len;
    h.coverPresent = 1;
  }

  const meta = { ...o.meta, pageCount: entries.length };
  const mb = await encodeBlock(BlockType.Meta, serializeMetadata(meta), { ccodec: o.metaCodec ?? ContainerCodec.Zstd, level: 3 });
  h.metaOff = await app.append(mb.bytes);
  h.metaLen = mb.bytes.length;

  const tb = await encodeBlock(BlockType.PageTable, encodePageTable(entries), { ccodec: o.tableCodec ?? ContainerCodec.Zstd, level: 1 });
  h.tableOff = await app.append(tb.bytes);
  h.tableLen = tb.bytes.length;
  h.pageCount = entries.length;
  h.fileSize = app.pos;

  await app.file.sync();
  await app.file.write(o.slotOff, encodeHeader(h));
  if (o.clearOtherSlot != null) await app.file.write(o.clearOtherSlot, new Uint8Array(HEADER_SIZE));
  await app.file.sync();
  return h;
}

/** 一次成型打包：页面顺序追加，最后写目录与 Header 槽 A */
export class MComicBuilder {
  private pages: PageEntry[] = [];
  private dedupMap = new Map<string, PageEntry>();
  private constructor(
    private app: Appender,
    private opts: BuildOptions,
  ) {}

  static async create(file: RandomAccessFile, opts: BuildOptions = {}): Promise<MComicBuilder> {
    if (file.truncate) await file.truncate(0);
    await file.write(0, new Uint8Array(BLOCK_AREA_START));
    return new MComicBuilder(new Appender(file, BLOCK_AREA_START), opts);
  }

  get pageCount() {
    return this.pages.length;
  }

  get bytesWritten() {
    return this.app.pos;
  }

  async addPage(p: PageInput): Promise<PageEntry> {
    if (this.opts.dedup) {
      const key = `${p.bytes.length}:${xxh3(p.bytes)}`;
      const hit = this.dedupMap.get(key);
      if (hit) {
        const e = { ...hit, pageId: p.pageId ?? uuidv4(), flags: (p.flags ?? 0) | PageFlag.Dedup };
        this.pages.push(e);
        return e;
      }
      const e = await writePageBlock(this.app, p);
      this.dedupMap.set(key, e);
      this.pages.push(e);
      return e;
    }
    const e = await writePageBlock(this.app, p);
    this.pages.push(e);
    return e;
  }

  /** 原样拷贝已编码块（Compact），保留 pageId/尺寸 */
  async addStoredPage(stored: Uint8Array, template: PageEntry, dedupKey?: string): Promise<PageEntry> {
    if (dedupKey) {
      const hit = this.dedupMap.get(dedupKey);
      if (hit) {
        const e = { ...template, dataOff: hit.dataOff, flags: template.flags | PageFlag.Dedup };
        this.pages.push(e);
        return e;
      }
    }
    if (stored.length !== template.storedLen) throw new MComicError('BAD_BLOCK', 'stored length mismatch');
    const off = await this.app.append(stored);
    const e = { ...template, dataOff: off, flags: template.flags & ~PageFlag.Dedup };
    if (dedupKey) this.dedupMap.set(dedupKey, e);
    this.pages.push(e);
    return e;
  }

  async finish(o: FinishOptions): Promise<Header> {
    let flags = o.headerFlags ?? 0;
    if (this.opts.dedup && this.pages.some((p) => p.flags & PageFlag.Dedup)) flags |= 0b100;
    return commitDirectory(this.app, this.pages, {
      ...this.opts,
      ...o,
      headerFlags: flags,
      slotOff: SLOT_A_OFF,
      clearOtherSlot: SLOT_B_OFF,
    });
  }
}

/** 便捷：图片字节数组 → MCOMIC */
export async function pack(file: RandomAccessFile, pages: PageInput[], o: FinishOptions & BuildOptions): Promise<Header> {
  const b = await MComicBuilder.create(file, o);
  for (const p of pages) await b.addPage(p);
  return b.finish(o);
}

export function alignedEnd(n: number): number {
  return alignUp(Math.max(n, BLOCK_AREA_START));
}
