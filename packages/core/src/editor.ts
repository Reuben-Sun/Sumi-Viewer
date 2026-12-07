import { Archive, type ImageBytes } from './archive';
import { BlockType, HeaderFlag, ImageCodec, PageFlag, SLOT_A_OFF, SLOT_B_OFF, HEADER_SIZE, type ContainerCodec } from './constants';
import { readBlock } from './block';
import { MComicError } from './errors';
import { encodeHeader, type Header } from './header';
import type { FileSystemAdapter, RandomAccessFile } from './io';
import { defaultMetadata, type Metadata } from './metadata';
import type { PageEntry } from './pagetable';
import { mimeForCodec } from './image';
import { uuidv4 } from './uuid';
import { alignedEnd, Appender, commitDirectory, MComicBuilder, preparePage, writePageBlock, type PageInput } from './writer';

export type PageSource =
  | { kind: 'stored'; entry: PageEntry }
  | { kind: 'new'; bytes: Uint8Array; icodec: ImageCodec; width: number; height: number; ccodec?: ContainerCodec };

export interface EditorPage {
  pageId: string;
  src: PageSource;
}

export type CoverState =
  | { kind: 'none' }
  | { kind: 'stored'; off: number; len: number }
  | { kind: 'new'; bytes: Uint8Array; icodec: ImageCodec };

export interface EditorState {
  pages: readonly EditorPage[];
  meta: Metadata;
  cover: CoverState;
  coverSourceId: string | null;
}

export interface SaveReport {
  mode: 'fast' | 'compact';
  bytesAppended: number;
  newPages: number;
  ms: number;
  seq: string;
}

export interface CompactReport {
  path: string;
  before: number;
  after: number;
  reclaimed: number;
  ms: number;
  badPages: number[];
}

export type EditorListener = (e: Editor) => void;

/** 编辑器：内存命令模型 + 撤销栈 + Fast Save / Compact（§4.3、§6.3） */
export class Editor {
  private undoStack: EditorState[] = [];
  private redoStack: EditorState[] = [];
  private savedState: EditorState;
  /** new 页 → 已落盘条目（避免撤销后重复写） */
  private written = new WeakMap<PageSource, PageEntry>();
  private writtenCover = new WeakMap<CoverState, { off: number; len: number }>();
  private listeners = new Set<EditorListener>();
  readonly maxHistory = 200;

  private constructor(
    private fs: FileSystemAdapter | null,
    public path: string | null,
    private file: RandomAccessFile | null,
    public archive: Archive | null,
    public state: EditorState,
  ) {
    this.savedState = state;
  }

  /** 新建（未落盘），需要 saveAs */
  static create(meta: Partial<Metadata> = {}, fs: FileSystemAdapter | null = null): Editor {
    return new Editor(fs, null, null, null, {
      pages: [],
      meta: defaultMetadata(meta),
      cover: { kind: 'none' },
      coverSourceId: null,
    });
  }

  static async open(fs: FileSystemAdapter, path: string): Promise<Editor> {
    const file = await fs.open(path, 'rw');
    try {
      const archive = await Archive.open(file);
      return new Editor(fs, path, file, archive, Editor.stateFromArchive(archive));
    } catch (e) {
      await file.close();
      throw e;
    }
  }

  private static stateFromArchive(a: Archive): EditorState {
    const h = a.header;
    return {
      pages: a.pages.map((entry) => ({ pageId: entry.pageId, src: { kind: 'stored', entry } })),
      meta: a.meta,
      cover: a.hasInlineCover ? { kind: 'stored', off: h.coverOff, len: h.coverLen } : { kind: 'none' },
      coverSourceId: a.pages.find((p) => p.flags & PageFlag.CoverSource)?.pageId ?? null,
    };
  }

  // ───────────── 事件 ─────────────
  subscribe(fn: EditorListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const l of this.listeners) l(this);
  }

  // ───────────── 状态 ─────────────
  get pages() {
    return this.state.pages;
  }
  get meta() {
    return this.state.meta;
  }
  get dirty(): boolean {
    return this.state !== this.savedState;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get readOnly(): boolean {
    return !!this.archive && (this.archive.header.flags & HeaderFlag.ReadOnly) !== 0;
  }

  private apply(next: EditorState) {
    this.undoStack.push(this.state);
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.redoStack = [];
    this.state = next;
    this.emit();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.state);
    this.state = prev;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.state);
    this.state = next;
    this.emit();
    return true;
  }

  /** 清空撤销/重做历史（如导入新建后） */
  clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  // ───────────── 命令 ─────────────
  static newPage(p: PageInput): EditorPage {
    const info = preparePage(p);
    return {
      pageId: p.pageId ?? uuidv4(),
      src: { kind: 'new', bytes: p.bytes, icodec: info.icodec, width: info.width, height: info.height, ccodec: p.ccodec },
    };
  }

  insert(at: number, inputs: (PageInput | EditorPage)[]): EditorPage[] {
    const added = inputs.map((p) => ('src' in p ? p : Editor.newPage(p)));
    const pages = [...this.state.pages];
    pages.splice(Math.max(0, Math.min(at, pages.length)), 0, ...added);
    this.apply({ ...this.state, pages });
    return added;
  }

  remove(indices: number[]): EditorPage[] {
    const set = new Set(indices);
    const removed = this.state.pages.filter((_, i) => set.has(i));
    if (!removed.length) return [];
    this.apply({ ...this.state, pages: this.state.pages.filter((_, i) => !set.has(i)) });
    return removed;
  }

  /** 把 indices 指定的页（保持相对顺序）移动到"原数组中 to 位置之前" */
  move(indices: number[], to: number): void {
    const set = new Set(indices);
    const moving = this.state.pages.filter((_, i) => set.has(i));
    if (!moving.length) return;
    const before = [...set].filter((i) => i < to).length;
    const rest = this.state.pages.filter((_, i) => !set.has(i));
    const at = Math.max(0, Math.min(to - before, rest.length));
    rest.splice(at, 0, ...moving);
    if (rest.every((p, i) => p === this.state.pages[i])) return;
    this.apply({ ...this.state, pages: rest });
  }

  /** 单页移动（设计文档 Move(from,to)：to 为移动后的目标下标） */
  movePage(from: number, to: number): void {
    const pages = [...this.state.pages];
    const [p] = pages.splice(from, 1);
    if (!p) return;
    pages.splice(Math.max(0, Math.min(to, pages.length)), 0, p);
    this.apply({ ...this.state, pages });
  }

  /** 替换页图像；保留 page_id（书签/进度继续指向该页） */
  replace(index: number, input: PageInput): void {
    const old = this.state.pages[index];
    if (!old) throw new MComicError('OUT_OF_RANGE', `page ${index}`);
    const pages = [...this.state.pages];
    pages[index] = Editor.newPage({ ...input, pageId: old.pageId });
    this.apply({ ...this.state, pages });
  }

  reverse(): void {
    this.apply({ ...this.state, pages: [...this.state.pages].reverse() });
  }

  /** 设置封面（调用方负责缩放到 ≤512px）；null = 移除内联封面，回落页 0 */
  setCover(cover: { bytes: Uint8Array; icodec?: ImageCodec } | null, sourcePageId: string | null = null): void {
    this.apply({
      ...this.state,
      cover: cover ? { kind: 'new', bytes: cover.bytes, icodec: cover.icodec ?? preparePage({ bytes: cover.bytes }).icodec } : { kind: 'none' },
      coverSourceId: sourcePageId,
    });
  }

  setMeta(patch: Partial<Metadata>): void {
    this.apply({ ...this.state, meta: { ...this.state.meta, ...patch } });
  }

  // ───────────── 读取 ─────────────
  async pageBytes(i: number): Promise<ImageBytes> {
    const p = this.state.pages[i];
    if (!p) throw new MComicError('OUT_OF_RANGE', `page ${i}`);
    return this.sourceBytes(p.src);
  }

  async sourceBytes(src: PageSource): Promise<ImageBytes> {
    if (src.kind === 'new') return { bytes: src.bytes, icodec: src.icodec, mime: mimeForCodec(src.icodec) };
    if (!this.file) throw new MComicError('IO', 'no file');
    const b = await readBlock(this.file, src.entry.dataOff, { expectType: BlockType.Page, knownLen: src.entry.storedLen });
    return { bytes: b.raw, icodec: b.header.icodec, mime: mimeForCodec(b.header.icodec) };
  }

  async coverBytes(): Promise<ImageBytes | null> {
    const c = this.state.cover;
    if (c.kind === 'new') return { bytes: c.bytes, icodec: c.icodec, mime: mimeForCodec(c.icodec) };
    if (c.kind === 'stored' && this.file) {
      try {
        const b = await readBlock(this.file, c.off, { expectType: BlockType.Cover, knownLen: c.len });
        return { bytes: b.raw, icodec: b.header.icodec, mime: mimeForCodec(b.header.icodec) };
      } catch {
        /* 回落 */
      }
    }
    if (this.state.pages.length) return this.pageBytes(0).catch(() => null);
    return null;
  }

  pageSize(i: number): { width: number; height: number } {
    const s = this.state.pages[i].src;
    return s.kind === 'new' ? { width: s.width, height: s.height } : { width: s.entry.width, height: s.entry.height };
  }

  /** 尚未落盘的新数据字节数 */
  pendingBytes(): number {
    let n = 0;
    for (const p of this.state.pages) if (p.src.kind === 'new' && !this.written.has(p.src)) n += p.src.bytes.length;
    return n;
  }

  stats() {
    return this.archive?.stats() ?? null;
  }

  // ───────────── 保存 ─────────────
  /** Fast Save：只追加新块 + 轮换 Header 槽 */
  async saveFast(opts: { force?: boolean } = {}): Promise<SaveReport> {
    if (!this.file || !this.archive || !this.path) throw new MComicError('IO', 'no file: use saveAs()');
    if (this.readOnly && !opts.force) throw new MComicError('READ_ONLY', 'file is marked read-only');
    const t0 = Date.now();
    const cur = this.archive.header;
    const physical = await this.file.size();
    const start = alignedEnd(Math.max(physical, cur.fileSize));
    if (start > physical) await this.file.write(physical, new Uint8Array(start - physical));
    const app = new Appender(this.file, start);

    let newPages = 0;
    const entries: PageEntry[] = [];
    for (const p of this.state.pages) {
      if (p.src.kind === 'stored') {
        entries.push({ ...p.src.entry, pageId: p.pageId });
        continue;
      }
      let e = this.written.get(p.src);
      if (!e) {
        e = await writePageBlock(app, { bytes: p.src.bytes, icodec: p.src.icodec, width: p.src.width, height: p.src.height, ccodec: p.src.ccodec, pageId: p.pageId });
        this.written.set(p.src, e);
        newPages++;
      }
      entries.push({ ...e, pageId: p.pageId });
    }

    const c = this.state.cover;
    let coverInput: { bytes: Uint8Array; icodec: ImageCodec } | null = null;
    let coverStored: { off: number; len: number } | null = null;
    if (c.kind === 'stored') coverStored = c;
    else if (c.kind === 'new') {
      const w = this.writtenCover.get(c);
      if (w) coverStored = w;
      else coverInput = c;
    }

    const activeSlotOff = this.archive.activeSlot === 0 ? SLOT_A_OFF : SLOT_B_OFF;
    const targetSlot = activeSlotOff === SLOT_A_OFF ? SLOT_B_OFF : SLOT_A_OFF;
    const meta = { ...this.state.meta, modifiedAt: new Date().toISOString() };
    const h = await commitDirectory(app, entries, {
      meta,
      cover: coverInput,
      coverStored,
      coverSourceId: this.state.coverSourceId,
      headerFlags: cur.flags,
      reserved1: cur.reserved1,
      seq: cur.seq + 1n,
      slotOff: targetSlot,
    });
    if (c.kind === 'new' && coverInput) this.writtenCover.set(c, { off: h.coverOff, len: h.coverLen });

    await this.reloadArchive();
    // 保留撤销历史：stored 引用仍有效（块不可变）
    this.state = { ...this.state, meta };
    this.savedState = this.state;
    this.emit();
    return { mode: 'fast', bytesAppended: app.pos - start, newPages, ms: Date.now() - t0, seq: h.seq.toString() };
  }

  private async reloadArchive() {
    if (!this.file) return;
    this.archive = await Archive.open(this.file);
  }

  /**
   * 撤销最近一次保存：把上一版 Header 复制成新的更高 seq 写入当前槽（§6.4）。
   * 内存状态重置为该版本，撤销栈清空。
   */
  async undoLastSave(): Promise<boolean> {
    if (!this.file || !this.archive) return false;
    const other = this.archive.slots[this.archive.activeSlot === 0 ? 1 : 0];
    if (other.status !== 'ok' || !other.header) return false;
    const prev: Header = { ...other.header, seq: this.archive.header.seq + 1n };
    // 先验证旧版本可读
    try {
      await Archive.open({
        size: () => this.file!.size(),
        read: async (off, len) => {
          if (off === 0 && len >= HEADER_SIZE * 2) {
            const b = await this.file!.read(off, len);
            b.set(encodeHeader(prev), 0);
            b.set(new Uint8Array(HEADER_SIZE), HEADER_SIZE);
            return b;
          }
          return this.file!.read(off, len);
        },
      });
    } catch {
      return false;
    }
    const slotOff = this.archive.activeSlot === 0 ? SLOT_A_OFF : SLOT_B_OFF;
    await this.file.write(slotOff, encodeHeader(prev));
    await this.file.sync();
    await this.reloadArchive();
    this.state = Editor.stateFromArchive(this.archive!);
    this.savedState = this.state;
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
    return true;
  }

  /**
   * Compact / 另存为：写入只含可达块的新文件。
   * out 为空或等于当前路径时：临时文件 → sync → rename 覆盖。
   */
  async compact(out?: string, opts: { dedup?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<CompactReport> {
    if (!this.fs) throw new MComicError('IO', 'no filesystem adapter');
    const t0 = Date.now();
    const target = out ?? this.path;
    if (!target) throw new MComicError('INVALID_ARG', 'no output path');
    const inPlace = target === this.path;
    const tmp = inPlace ? `${target}.tmp-${uuidv4()}` : target;
    const before = this.file ? await this.file.size() : 0;
    const f = await this.fs.open(tmp, 'w');
    const badPages: number[] = [];
    try {
      const b = await MComicBuilder.create(f, { dedup: opts.dedup ?? true });
      const total = this.state.pages.length;
      for (let i = 0; i < total; i++) {
        const p = this.state.pages[i];
        if (p.src.kind === 'stored') {
          const e = p.src.entry;
          let ok = true;
          let stored: Uint8Array | null = null;
          try {
            // 校验后原样拷贝，不重新编码
            await readBlock(this.file!, e.dataOff, { expectType: BlockType.Page, knownLen: e.storedLen });
            stored = await this.file!.read(e.dataOff, e.storedLen);
          } catch {
            ok = false;
          }
          if (!ok || !stored) {
            badPages.push(i);
            stored = stored ?? (await this.file!.read(e.dataOff, e.storedLen));
          }
          await b.addStoredPage(stored, { ...e, pageId: p.pageId }, `${e.rawLen}:${e.xxh3}`);
        } else {
          await b.addPage({ bytes: p.src.bytes, icodec: p.src.icodec, width: p.src.width, height: p.src.height, ccodec: p.src.ccodec, pageId: p.pageId });
        }
        opts.onProgress?.(i + 1, total);
      }
      const cover = await this.coverForWrite();
      const meta = { ...this.state.meta, modifiedAt: new Date().toISOString() };
      await b.finish({
        meta,
        cover,
        coverSourceId: this.state.coverSourceId,
        headerFlags: (this.archive?.header.flags ?? 0) & ~HeaderFlag.Dedup,
        reserved1: this.archive?.header.reserved1,
      });
      this.state = { ...this.state, meta };
    } finally {
      await f.close();
    }
    if (inPlace && this.file) {
      await this.file.close();
      this.file = null;
    }
    if (inPlace) await this.fs.rename(tmp, target);
    // 切换到新文件
    if (this.file && !inPlace) await this.file.close();
    this.file = await this.fs.open(target, 'rw');
    this.path = target;
    this.archive = await Archive.open(this.file);
    this.state = Editor.stateFromArchive(this.archive);
    this.savedState = this.state;
    this.undoStack = [];
    this.redoStack = [];
    this.written = new WeakMap();
    this.writtenCover = new WeakMap();
    const after = await this.file.size();
    this.emit();
    return { path: target, before, after, reclaimed: Math.max(0, before - after), ms: Date.now() - t0, badPages };
  }

  saveAs(path: string, opts?: { dedup?: boolean; onProgress?: (done: number, total: number) => void }) {
    return this.compact(path, opts);
  }

  private async coverForWrite(): Promise<{ bytes: Uint8Array; icodec: ImageCodec } | null> {
    const c = this.state.cover;
    if (c.kind === 'new') return c;
    if (c.kind === 'stored' && this.file) {
      try {
        const b = await readBlock(this.file, c.off, { expectType: BlockType.Cover, knownLen: c.len });
        return { bytes: b.raw, icodec: b.header.icodec };
      } catch {
        return null;
      }
    }
    return null;
  }

  async close(): Promise<void> {
    await this.file?.close();
    this.file = null;
    this.listeners.clear();
  }
}
