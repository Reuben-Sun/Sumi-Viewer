import { useSyncExternalStore } from 'react';
import { Archive, initCore, readCover, toHex, uuidv4, xxh3, type ReadingDirection } from '@sumi/core';
import { openBook, type ReaderSettings } from '@sumi/reader';
import { IpcFile, statPath, sumi, walk } from './sumi';
import { readSidecarTags } from './writeback';
import { DEFAULT_ENCODE, makeThumb, type EncodeOptions } from './encode';
import { BOOK_EXTS, basename, blobUrl, bookKindOfPath, pool, stem } from './util';
import { rememberTags } from './tags';

export interface Progress {
  page: number;
  pageId: string;
  pageCount: number;
  updatedAt: number;
}

export interface LibraryItem {
  id: string;
  path: string;
  kind: 'mcomic' | 'pdf' | 'cbz' | 'image';
  title: string;
  author: string[];
  series?: string;
  volume?: number | null;
  /** 库层标签（不写回文件） */
  tags: string[];
  /** 文件内元数据标签（只读展示，可在编辑器修改） */
  fileTags: string[];
  direction: ReadingDirection;
  pageCount: number;
  size: number;
  mtime: number;
  ino?: string;
  quickHash: string;
  addedAt: number;
  lastOpenedAt?: number;
  progress?: Progress;
  /** 书签页（page_id，重排后仍指向同一张图） */
  bookmarks?: string[];
  favorite?: boolean;
  missing?: boolean;
  rating?: number;
  note?: string;
  error?: string;
}

export type SortKey = 'added' | 'title' | 'opened' | 'series' | 'size' | 'rating';

export interface LibraryData {
  version: 1;
  items: LibraryItem[];
  folders: string[];
  tagColors: Record<string, string>;
  readerSettings: Partial<ReaderSettings>;
  encode: EncodeOptions;
  thumbSize: number;
  /** 是否在书封下显示星级（默认关闭：评分平时只在右侧详情里看） */
  showStars: boolean;
  sort: SortKey;
  /** 用过的标签（最近在前），打标签时给建议 */
  knownTags: string[];
}

const EMPTY: LibraryData = {
  version: 1,
  items: [],
  folders: [],
  tagColors: {},
  readerSettings: {},
  encode: DEFAULT_ENCODE,
  thumbSize: 170,
  showStars: false,
  sort: 'added',
  knownTags: [],
};

/** 文件指纹：size + 头尾各 64KB 的 XXH3（移动/重命名后重认） */
export async function quickHash(f: IpcFile, size: number): Promise<string> {
  await initCore();
  const n = 64 * 1024;
  const head = await f.read(0, Math.min(n, size));
  const tail = size > n ? await f.read(Math.max(n, size - n), Math.min(n, size - n)) : new Uint8Array(0);
  const sz = new Uint8Array(8);
  new DataView(sz.buffer).setBigUint64(0, BigInt(size), true);
  const h = xxh3(head, tail, sz);
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, h);
  return toHex(b);
}

class LibraryStore {
  data: LibraryData = EMPTY;
  loaded = false;
  private listeners = new Set<() => void>();
  private saveTimer: number | null = null;
  scanning: { done: number; total: number; label: string } | null = null;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  getSnapshot = () => this.data;
  private emit() {
    for (const l of this.listeners) l();
  }

  async load() {
    const json = await sumi.lib.load();
    if (json) {
      try {
        const d = JSON.parse(json) as Partial<LibraryData>;
        const merged: LibraryData = { ...EMPTY, ...d, encode: { ...DEFAULT_ENCODE, ...d.encode } };
        // 老库没有 knownTags：用现有书本上的标签先垫一份，不至于从零开始
        if (!Array.isArray(merged.knownTags) || !merged.knownTags.length) {
          const fromItems = merged.items.flatMap((it) => [...it.tags, ...it.fileTags]);
          merged.knownTags = [...new Set(fromItems)];
        }
        this.data = merged;
      } catch (e) {
        console.error('library.json corrupt', e);
      }
    }
    this.loaded = true;
    this.emit();
  }

  update(fn: (d: LibraryData) => LibraryData) {
    this.data = fn(this.data);
    this.emit();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void sumi.lib.save(JSON.stringify(this.data));
    }, 400);
  }

  async flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await sumi.lib.save(JSON.stringify(this.data));
    }
  }

  /** 记住用过的标签（打标签时调用，供下次一键选择） */
  rememberTags(tags: string[]) {
    if (!tags.length) return;
    this.update((d) => ({ ...d, knownTags: rememberTags(d.knownTags, tags) }));
  }

  patchItem(id: string, patch: Partial<LibraryItem>) {
    this.update((d) => ({ ...d, items: d.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }));
  }

  /** 批量打星（1–5；传 0 清除评分） */
  setRating(ids: string[], rating: number) {
    const set = new Set(ids);
    const value = rating >= 1 && rating <= 5 ? rating : undefined;
    this.update((d) => ({ ...d, items: d.items.map((it) => (set.has(it.id) ? { ...it, rating: value } : it)) }));
  }

  byPath(path: string) {
    const norm = path.toLowerCase();
    return this.data.items.find((i) => i.path.toLowerCase() === norm);
  }

  byId(id: string) {
    return this.data.items.find((i) => i.id === id);
  }

  removeItems(ids: string[]) {
    const set = new Set(ids);
    this.update((d) => ({ ...d, items: d.items.filter((i) => !set.has(i.id)) }));
  }

  /** 读取文件元数据 + 生成封面缩略图 */
  private async index(path: string, prev?: LibraryItem): Promise<LibraryItem> {
    const st = await statPath(path);
    if (!st) throw new Error('文件不存在');
    const f = await IpcFile.open(path, 'r');
    try {
      const qh = await quickHash(f, st.size);
      const kind = bookKindOfPath(path) ?? 'mcomic';
      const base: LibraryItem = {
        id: prev?.id ?? uuidv4(),
        path,
        kind,
        title: stem(path),
        author: [],
        tags: prev?.tags ?? [],
        fileTags: [],
        direction: 'ltr',
        pageCount: 0,
        size: st.size,
        mtime: st.mtime,
        ino: st.ino,
        quickHash: qh,
        addedAt: prev?.addedAt ?? Date.now(),
        lastOpenedAt: prev?.lastOpenedAt,
        progress: prev?.progress,
        bookmarks: prev?.bookmarks,
        favorite: prev?.favorite,
        rating: prev?.rating,
        note: prev?.note,
      };
      let coverBytes: Uint8Array | null = null;
      let coverMime: string | undefined;
      if (kind === 'mcomic') {
        const a = await Archive.open(f);
        base.title = a.meta.title || base.title;
        base.author = a.meta.author ?? [];
        base.series = a.meta.series || undefined;
        base.volume = a.meta.volume ?? null;
        base.fileTags = a.meta.tags ?? [];
        base.direction = a.meta.readingDirection;
        base.pageCount = a.pageCount;
        const c = await readCover(f);
        if (c) {
          coverBytes = c.bytes;
          coverMime = c.mime;
        }
      } else {
        const src = await openBook(f, basename(path));
        base.pageCount = src.pageCount;
        base.direction = src.direction;
        const c = await src.cover().catch(() => null);
        if (c) {
          coverBytes = new Uint8Array(await c.arrayBuffer());
          coverMime = c.type;
        }
        await src.close().catch(() => undefined);
      }
      // 非 MCOMIC：看看有没有随行标签文件（库索引丢失时靠它把标签找回来）
      if (kind !== 'mcomic') {
        const side = await readSidecarTags(path);
        if (side) {
          base.fileTags = side;
          if (!prev?.tags?.length) base.tags = side;
        }
      }
      if (coverBytes && !(await sumi.thumb.get(qh))) {
        try {
          await sumi.thumb.put(qh, await makeThumb(coverBytes, coverMime));
        } catch (e) {
          console.warn('thumb failed', e);
        }
      }
      thumbUrls.delete(qh);
      return base;
    } finally {
      await f.close().catch(() => undefined);
    }
  }

  /** 添加文件（已存在则刷新） */
  async addFiles(paths: string[]): Promise<LibraryItem[]> {
    const out: LibraryItem[] = [];
    const total = paths.length;
    this.scanning = { done: 0, total, label: '正在添加' };
    this.emit();
    await pool(
      paths,
      3,
      async (p) => {
        const prev = this.byPath(p);
        try {
          const it = await this.index(p, prev);
          out.push(it);
          this.upsert(it);
        } catch (e) {
          console.warn('index failed', p, e);
          if (!prev) {
            const bad: LibraryItem = {
              id: uuidv4(),
              path: p,
              kind: bookKindOfPath(p) ?? 'mcomic',
              title: stem(p),
              author: [],
              tags: [],
              fileTags: [],
              direction: 'ltr',
              pageCount: 0,
              size: 0,
              mtime: 0,
              quickHash: '',
              addedAt: Date.now(),
              error: String((e as Error).message ?? e),
            };
            out.push(bad);
            this.upsert(bad);
          }
        }
      },
      (done) => {
        this.scanning = { done, total, label: '正在添加' };
        this.emit();
      },
    );
    this.scanning = null;
    this.emit();
    return out;
  }

  private upsert(it: LibraryItem) {
    this.update((d) => {
      const i = d.items.findIndex((x) => x.id === it.id);
      const items = [...d.items];
      if (i >= 0) items[i] = it;
      else items.push(it);
      return { ...d, items };
    });
  }

  /** 刷新单个文件（编辑保存后） */
  async refresh(path: string) {
    const prev = this.byPath(path);
    try {
      const it = await this.index(path, prev);
      this.upsert(it);
      return it;
    } catch (e) {
      console.warn(e);
      return prev;
    }
  }

  addFolder(dir: string) {
    if (!this.data.folders.includes(dir)) this.update((d) => ({ ...d, folders: [...d.folders, dir] }));
    return this.scan([dir]);
  }

  removeFolder(dir: string) {
    this.update((d) => ({ ...d, folders: d.folders.filter((f) => f !== dir) }));
  }

  /** 扫描监视文件夹：新增文件入库、已变更刷新、缺失标记、按指纹重认移动 */
  async scan(folders = this.data.folders) {
    this.scanning = { done: 0, total: 0, label: '正在扫描' };
    this.emit();
    try {
      const found = (await Promise.all(folders.map((f) => walk(f, BOOK_EXTS)))).flat();
      const foundSet = new Set(found.map((f) => f.path.toLowerCase()));
      // 缺失检测（所有条目）
      const missing: LibraryItem[] = [];
      for (const it of this.data.items) {
        const exists = foundSet.has(it.path.toLowerCase()) || !!(await statPath(it.path));
        if (!exists) missing.push(it);
        if (!!it.missing === exists) this.patchItem(it.id, { missing: !exists });
      }
      const todo = found.filter((f) => {
        const it = this.byPath(f.path);
        return !it || it.size !== f.size || Math.abs(it.mtime - f.mtime) > 1000 || it.error;
      });
      // 移动重认：新文件与缺失条目 size 相同 → 比对指纹
      for (const f of [...todo]) {
        if (this.byPath(f.path)) continue;
        const cand = missing.filter((m) => m.size === f.size);
        if (!cand.length) continue;
        const h = await IpcFile.open(f.path, 'r');
        const qh = await quickHash(h, f.size).finally(() => h.close());
        const m = cand.find((c) => c.quickHash === qh);
        if (m) {
          this.patchItem(m.id, { path: f.path, missing: false, mtime: f.mtime, ino: f.ino });
          todo.splice(todo.indexOf(f), 1);
          missing.splice(missing.indexOf(m), 1);
        }
      }
      if (todo.length) await this.addFiles(todo.map((t) => t.path));
    } finally {
      this.scanning = null;
      this.emit();
    }
  }

  setProgress(id: string, p: Progress) {
    this.patchItem(id, { progress: p, lastOpenedAt: Date.now() });
  }

  setBookmarks(id: string, bookmarks: string[]) {
    this.patchItem(id, { bookmarks });
  }
}

export const library = new LibraryStore();

export function useLibrary(): LibraryData {
  return useSyncExternalStore(library.subscribe, library.getSnapshot);
}

const thumbUrls = new Map<string, Promise<string | null>>();
export function thumbUrl(key: string): Promise<string | null> {
  if (!key) return Promise.resolve(null);
  let p = thumbUrls.get(key);
  if (!p) {
    p = sumi.thumb.get(key).then((b) => (b ? blobUrl(b, 'image/webp') : null));
    thumbUrls.set(key, p);
  }
  return p;
}
