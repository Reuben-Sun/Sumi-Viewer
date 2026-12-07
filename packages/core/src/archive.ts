import { BLOCK_AREA_START, BlockType, HEADER_SIZE, ImageCodec, PAGE_ENTRY_SIZE } from './constants';
import { readBlock, readBlockStored } from './block';
import { MComicError } from './errors';
import { rankSlots, readSlots, type Header, type SlotInfo } from './header';
import type { RandomAccessReader } from './io';
import { defaultMetadata, parseMetadata, type Metadata } from './metadata';
import { decodePageTable, type PageEntry } from './pagetable';
import { mimeForCodec, probeImage } from './image';
import { xxh3 } from './hash';

export interface ImageBytes {
  bytes: Uint8Array;
  icodec: ImageCodec;
  mime: string;
}

export type VerifyLevel = 'header' | 'table' | 'blocks' | 'full';

export interface VerifyReport {
  ok: boolean;
  level: VerifyLevel;
  activeSlot: 0 | 1;
  slots: { slot: 0 | 1; status: string; seq?: string }[];
  pageCount: number;
  badPages: number[];
  coverOk: boolean | null;
  metaOk: boolean;
  errors: string[];
  warnings: string[];
}

export interface OpenOptions {
  /** 读取即校验 B 级（默认 true） */
  verifyBlocks?: boolean;
}

export interface ArchiveStats {
  physicalSize: number;
  fileSize: number;
  reachableBytes: number;
  garbageBytes: number;
  garbageRatio: number;
}

/** 校验目录一致性（D 级），返回错误列表 */
function checkTable(h: Header, entries: PageEntry[], physicalSize: number): string[] {
  const errs: string[] = [];
  const end = Math.min(h.fileSize, physicalSize);
  const byOff = new Map<number, number>();
  entries.forEach((e, i) => {
    if (e.dataOff < BLOCK_AREA_START || e.dataOff + e.storedLen > end) errs.push(`page ${i}: data_off out of range`);
    if (e.dataOff % 8 !== 0) errs.push(`page ${i}: data_off not aligned`);
    const prev = byOff.get(e.dataOff);
    if (prev !== undefined && entries[prev].storedLen !== e.storedLen) errs.push(`page ${i}: conflicting dedup block`);
    byOff.set(e.dataOff, i);
  });
  const offs = [...byOff.keys()].sort((a, b) => a - b);
  for (let k = 1; k < offs.length; k++) {
    const p = entries[byOff.get(offs[k - 1])!];
    if (p.dataOff + p.storedLen > offs[k]) errs.push(`page blocks overlap at ${offs[k]}`);
  }
  return errs;
}

export class Archive {
  private constructor(
    readonly source: RandomAccessReader,
    readonly header: Header,
    readonly activeSlot: 0 | 1,
    readonly slots: [SlotInfo, SlotInfo],
    readonly meta: Metadata,
    readonly pages: PageEntry[],
    readonly physicalSize: number,
    readonly warnings: string[],
    private verifyBlocks: boolean,
  ) {}

  /** 打开文件：读两个槽 → 选 seq 最大的有效槽 → 读元数据与目录；目录失败回退另一槽 */
  static async open(source: RandomAccessReader, opts: OpenOptions = {}): Promise<Archive> {
    const physicalSize = await source.size();
    if (physicalSize < BLOCK_AREA_START) throw new MComicError('NO_VALID_HEADER', 'file too small');
    const slots = await readSlots(source);
    const ranked = rankSlots(slots);
    if (ranked.length === 0) {
      const st = slots.map((s) => s.status);
      if (st.every((s) => s === 'bad_magic' || s === 'empty')) throw new MComicError('BAD_MAGIC', 'not an MCOMIC file');
      if (st.includes('unsupported_version')) throw new MComicError('UNSUPPORTED_VERSION', 'unsupported MCOMIC version');
      throw new MComicError('NO_VALID_HEADER', 'both header slots invalid');
    }
    const warnings: string[] = [];
    let lastErr: unknown;
    for (const s of ranked) {
      const h = s.header!;
      try {
        if (h.tableLen === 0 && h.pageCount !== 0) throw new MComicError('BAD_TABLE', 'missing table');
        let pages: PageEntry[] = [];
        if (h.pageCount > 0 || h.tableLen > 0) {
          const tb = await readBlock(source, h.tableOff, {
            expectType: BlockType.PageTable,
            knownLen: h.tableLen,
            limit: Math.max(h.fileSize, physicalSize),
          });
          if (tb.raw.length / PAGE_ENTRY_SIZE !== h.pageCount)
            throw new MComicError('BAD_TABLE', 'page_count != table_len/64');
          pages = decodePageTable(tb.raw, h.pageCount);
          const errs = checkTable(h, pages, physicalSize);
          if (errs.length) throw new MComicError('BAD_TABLE', errs.slice(0, 5).join('; '));
        }
        let meta: Metadata;
        try {
          if (!h.metaLen) throw new Error('no metadata block');
          const mb = await readBlock(source, h.metaOff, { expectType: BlockType.Meta, knownLen: h.metaLen });
          meta = parseMetadata(mb.raw);
        } catch (e) {
          warnings.push(`metadata unreadable: ${(e as Error).message}`);
          meta = defaultMetadata({ pageCount: h.pageCount });
        }
        if (s !== ranked[0]) warnings.push(`active slot fell back to ${s.slot === 0 ? 'A' : 'B'}: ${(lastErr as Error)?.message}`);
        return new Archive(source, h, s.slot, slots, meta, pages, physicalSize, warnings, opts.verifyBlocks !== false);
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr instanceof MComicError ? lastErr : new MComicError('BAD_TABLE', String(lastErr));
  }

  get pageCount(): number {
    return this.pages.length;
  }

  get readingDirection() {
    return this.meta.readingDirection;
  }

  /** 单页原始图像字节（B 级校验） */
  async pageBytes(i: number): Promise<ImageBytes> {
    const e = this.pages[i];
    if (!e) throw new MComicError('OUT_OF_RANGE', `page ${i} out of range`);
    const b = await readBlock(this.source, e.dataOff, {
      expectType: BlockType.Page,
      knownLen: e.storedLen,
      verify: this.verifyBlocks,
    });
    const icodec = b.header.icodec || probeImage(b.raw).icodec;
    return { bytes: b.raw, icodec, mime: icodec ? mimeForCodec(icodec) : probeImage(b.raw).mime };
  }

  /** 原始存储字节（含块头），Compact 拷贝用 */
  async pageStored(i: number): Promise<Uint8Array> {
    const e = this.pages[i];
    return (await readBlockStored(this.source, e.dataOff, e.storedLen)).bytes;
  }

  /** 封面：独立 Cover 块 → 回落页 0 → null */
  async cover(): Promise<ImageBytes | null> {
    const h = this.header;
    if (h.coverPresent === 1 && h.coverLen > 0 && h.coverLayer === 0) {
      try {
        const b = await readBlock(this.source, h.coverOff, { expectType: BlockType.Cover, knownLen: h.coverLen });
        const icodec = b.header.icodec || probeImage(b.raw).icodec;
        return { bytes: b.raw, icodec, mime: mimeForCodec(icodec) };
      } catch {
        /* 回落 */
      }
    }
    if (this.pages.length === 0) return null;
    try {
      return await this.pageBytes(0);
    } catch {
      return null;
    }
  }

  get hasInlineCover(): boolean {
    return this.header.coverPresent === 1 && this.header.coverLen > 0 && this.header.coverLayer === 0;
  }

  /** 可达字节统计（用于 garbage_ratio / 整理空间提示） */
  stats(): ArchiveStats {
    const h = this.header;
    let reachable = HEADER_SIZE * 2 + h.metaLen + h.tableLen + (this.hasInlineCover ? h.coverLen : 0);
    const seen = new Set<number>();
    for (const p of this.pages) {
      if (seen.has(p.dataOff)) continue;
      seen.add(p.dataOff);
      reachable += p.storedLen;
    }
    const size = Math.max(this.physicalSize, h.fileSize);
    const garbage = Math.max(0, size - reachable);
    return {
      physicalSize: this.physicalSize,
      fileSize: h.fileSize,
      reachableBytes: reachable,
      garbageBytes: garbage,
      garbageRatio: size ? garbage / size : 0,
    };
  }

  /** 是否建议后台 Compact（>25% 且 >8MB） */
  shouldCompact(): boolean {
    const s = this.stats();
    return s.garbageRatio > 0.25 && s.garbageBytes > 8 * 1024 * 1024;
  }

  async verify(level: VerifyLevel = 'blocks', onProgress?: (done: number, total: number) => void): Promise<VerifyReport> {
    const r: VerifyReport = {
      ok: true,
      level,
      activeSlot: this.activeSlot,
      slots: this.slots.map((s) => ({ slot: s.slot, status: s.status, seq: s.header?.seq.toString() })),
      pageCount: this.pages.length,
      badPages: [],
      coverOk: null,
      metaOk: !this.warnings.some((w) => w.startsWith('metadata')),
      errors: [],
      warnings: [...this.warnings],
    };
    if (!r.metaOk) r.errors.push('metadata block damaged');
    if (this.meta.pageCount !== undefined && this.meta.pageCount !== this.pages.length)
      r.warnings.push(`metadata.pageCount (${this.meta.pageCount}) != page_count (${this.pages.length})`);
    if (this.header.fileSize > this.physicalSize) r.errors.push('file truncated (file_size > physical size)');
    if (level === 'blocks' || level === 'full') {
      if (this.hasInlineCover) {
        try {
          await readBlock(this.source, this.header.coverOff, { expectType: BlockType.Cover, knownLen: this.header.coverLen });
          r.coverOk = true;
        } catch {
          r.coverOk = false;
          r.errors.push('cover block damaged');
        }
      }
      for (let i = 0; i < this.pages.length; i++) {
        const e = this.pages[i];
        try {
          const b = await readBlock(this.source, e.dataOff, { expectType: BlockType.Page, knownLen: e.storedLen });
          if (b.header.xxh3 !== e.xxh3 || b.header.rawLen !== e.rawLen) throw new Error('table/block mismatch');
          if (level === 'full' && xxh3(b.raw) !== e.xxh3) throw new Error('hash');
        } catch {
          r.badPages.push(i);
        }
        onProgress?.(i + 1, this.pages.length);
      }
      if (r.badPages.length) r.errors.push(`${r.badPages.length} damaged page(s): ${r.badPages.map((x) => x + 1).join(', ')}`);
    }
    r.ok = r.errors.length === 0;
    return r;
  }
}

/** 轻量封面路径（缩略图扩展/库视图）：只读头部 + 封面块，失败回落页 0 */
export async function readCover(source: RandomAccessReader): Promise<ImageBytes | null> {
  try {
    const slots = await readSlots(source);
    for (const s of rankSlots(slots)) {
      const h = s.header!;
      if (h.coverPresent === 1 && h.coverLen > 0 && h.coverLayer === 0) {
        try {
          const b = await readBlock(source, h.coverOff, { expectType: BlockType.Cover, knownLen: h.coverLen });
          const icodec = b.header.icodec || probeImage(b.raw).icodec;
          return { bytes: b.raw, icodec, mime: mimeForCodec(icodec) };
        } catch {
          /* fallthrough */
        }
      }
      try {
        const a = await Archive.open(source);
        return await a.cover();
      } catch {
        return null;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}
