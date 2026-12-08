import { useSyncExternalStore } from 'react';
import { Archive, readCover, type ReadingDirection } from '@sumi/core';
import { openBook, stripExt, type ReaderSettings } from '@sumi/reader';
import { errText } from './err';
import type { ThemePref } from './theme';
import { files, type BookRef } from './platform';
import { idbAll, idbDelete, idbGet, idbPut } from './db';

export interface MobileItem {
  id: string;
  ref: BookRef;
  kind: 'mcomic' | 'pdf' | 'cbz' | 'image';
  title: string;
  author: string[];
  series?: string;
  /** 卷号（MCOMIC 元数据），用于同系列排序 */
  volume?: number | null;
  direction: ReadingDirection;
  /** 文件内置标签（MCOMIC 的 meta.tags），其他格式为空 */
  tags?: string[];
  pageCount: number;
  addedAt: number;
  lastOpenedAt?: number;
  progress?: { page: number; pageId: string; pageCount: number };
  bookmarks?: string[];
  missing?: boolean;
  error?: string;
  /** 在回收站里：保留条目与文件，只是不显示在书架，清空回收站才真删 */
  deletedAt?: number;
}

export type SortKey = 'recent' | 'added' | 'title';

interface State {
  items: MobileItem[];
  loaded: boolean;
  importing: { done: number; total: number } | null;
  readerSettings: Partial<ReaderSettings>;
  /** 阅读亮度：-1 = 跟随系统，0.05~1 = 固定 */
  brightness: number;
  sort: SortKey;
  /** 阅读时音量键翻页 */
  volumeKeys: boolean;
  /** 阅读时屏幕常亮 */
  keepAwake: boolean;
  /** 主题：跟随系统 / 浅色 / 深色 */
  theme: ThemePref;
}

export interface StoredSettings {
  readerSettings?: Partial<ReaderSettings>;
  sort?: SortKey;
  brightness?: number;
  volumeKeys?: boolean;
  keepAwake?: boolean;
  theme?: ThemePref;
}

let state: State = {
  items: [],
  loaded: false,
  importing: null,
  readerSettings: {},
  brightness: -1,
  sort: 'recent',
  volumeKeys: true,
  keepAwake: true,
  theme: 'system',
};
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};

export function useMobileLibrary() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => state,
  );
}

function kindOf(name: string): MobileItem['kind'] {
  const e = name.split('.').pop()?.toLowerCase();
  if (e === 'pdf') return 'pdf';
  if (e === 'cbz' || e === 'zip') return 'cbz';
  if (['png', 'jpg', 'jpeg', 'jfif', 'webp', 'avif', 'jxl', 'gif', 'bmp'].includes(e ?? '')) return 'image';
  return 'mcomic';
}

async function makeThumb(blob: Blob): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, 360 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * s));
    c.height = Math.max(1, Math.round(bmp.height * s));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return await new Promise((r) => c.toBlob(r, 'image/webp', 0.78));
  } catch {
    return null;
  }
}

const thumbCache = new Map<string, Promise<string | null>>();
export function thumbUrl(id: string): Promise<string | null> {
  let p = thumbCache.get(id);
  if (!p) {
    p = idbGet<Blob>('thumbs', id).then((b) => (b ? URL.createObjectURL(b) : null));
    thumbCache.set(id, p);
  }
  return p;
}

export const mobileLibrary = {
  async load() {
    const items = await idbAll<MobileItem>('items');
    const kv = (await idbGet<StoredSettings>('kv', 'settings')) ?? {};
    set({
      items,
      loaded: true,
      readerSettings: kv.readerSettings ?? {},
      brightness: typeof kv.brightness === 'number' ? kv.brightness : -1,
      sort: kv.sort ?? 'recent',
      volumeKeys: kv.volumeKeys ?? true,
      keepAwake: kv.keepAwake ?? true,
      theme: kv.theme ?? 'system',
    });
  },

  get state() {
    return state;
  },

  saveSettings(p: Partial<StoredSettings>) {
    set(p);
    const stored: StoredSettings = {
      readerSettings: state.readerSettings,
      sort: state.sort,
      brightness: state.brightness,
      volumeKeys: state.volumeKeys,
      keepAwake: state.keepAwake,
      theme: state.theme,
    };
    void idbPut('kv', 'settings', stored);
  },

  async put(it: MobileItem) {
    await idbPut('items', it.id, it);
    const items = state.items.filter((x) => x.id !== it.id);
    items.push(it);
    set({ items });
  },

  patch(id: string, p: Partial<MobileItem>) {
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    void this.put({ ...it, ...p });
  },

  /** 移入回收站：只打标记，文件和数据都还在 */
  trash(id: string) {
    this.patch(id, { deletedAt: Date.now() });
  },

  /** 从回收站恢复 */
  restore(id: string) {
    this.patch(id, { deletedAt: undefined });
  },

  /** 真删除：连同拷贝进来的文件一起删 */
  async purge(id: string) {
    await this.remove(id);
  },

  /** 清空回收站 */
  async emptyTrash(): Promise<number> {
    const doomed = state.items.filter((i) => i.deletedAt);
    for (const it of doomed) await this.remove(it.id);
    return doomed.length;
  },

  /**
   * 补读文件内标签。老版本入库时没存 tags，这里对缺少字段的书补一遍；
   * 只改 tags，不碰标题、进度、书签。
   */
  async backfillTags(): Promise<number> {
    const todo = state.items.filter((i) => i.tags === undefined && i.kind === 'mcomic' && !i.missing);
    let n = 0;
    for (const it of todo) {
      let reader;
      try {
        reader = await files.open(it.ref);
        const head = await reader.read(0, 8);
        if (head[0] !== 0x4d || head[1] !== 0x43) continue;
        const a = await Archive.open(reader);
        this.patch(it.id, { tags: a.meta.tags ?? [] });
        n++;
      } catch {
        // 读不出来就留空，下次启动再试
      } finally {
        await reader?.close?.().catch(() => undefined);
      }
    }
    return n;
  },

  async remove(id: string) {
    const it = state.items.find((x) => x.id === id);
    await idbDelete('items', id);
    await idbDelete('thumbs', id);
    thumbCache.delete(id);
    if (it) await files.release(it.ref).catch(() => undefined);
    set({ items: state.items.filter((x) => x.id !== id) });
  },

  byUri(uri: string) {
    return state.items.find((x) => x.ref.uri === uri);
  },

  /** 读取元数据与封面并入库 */
  async add(ref: BookRef): Promise<MobileItem> {
    const prev = this.byUri(ref.uri);
    const it: MobileItem = {
      id: prev?.id ?? crypto.randomUUID(),
      ref,
      kind: kindOf(ref.name),
      title: stripExt(ref.name),
      author: [],
      direction: 'ltr',
      pageCount: 0,
      addedAt: prev?.addedAt ?? Date.now(),
      lastOpenedAt: prev?.lastOpenedAt,
      progress: prev?.progress,
      bookmarks: prev?.bookmarks,
      tags: prev?.tags,
      deletedAt: prev?.deletedAt,
    };
    let reader;
    try {
      reader = await files.open(ref);
      let cover: Blob | null = null;
      const head = await reader.read(0, 8);
      if (head[0] === 0x4d && head[1] === 0x43) {
        it.kind = 'mcomic';
        const a = await Archive.open(reader);
        it.title = a.meta.title || it.title;
        it.author = a.meta.author;
        it.series = a.meta.series;
        it.volume = a.meta.volume ?? null;
        it.direction = a.meta.readingDirection;
        it.tags = a.meta.tags ?? [];
        it.pageCount = a.pageCount;
        const c = await readCover(reader);
        if (c) cover = new Blob([c.bytes as BlobPart], { type: c.mime });
      } else {
        const src = await openBook(reader, ref.name);
        it.kind = src.kind;
        it.pageCount = src.pageCount;
        it.direction = src.direction;
        cover = await src.cover().catch(() => null);
      }
      if (cover) {
        const t = await makeThumb(cover);
        if (t) {
          await idbPut('thumbs', it.id, t);
          thumbCache.delete(it.id);
        }
      }
    } catch (e) {
      console.error('[sumi] index failed', ref.name, e);
      it.error = errText(e);
    } finally {
      await reader?.close?.().catch(() => undefined);
    }
    await this.put(it);
    return it;
  },

  async importPicked(refs: BookRef[]) {
    const out: MobileItem[] = [];
    set({ importing: { done: 0, total: refs.length } });
    for (const [i, r] of refs.entries()) {
      out.push(await this.add(r));
      set({ importing: { done: i + 1, total: refs.length } });
    }
    set({ importing: null });
    return out;
  },

  async checkMissing() {
    for (const it of state.items) {
      const ok = await files.exists(it.ref).catch(() => true);
      if (!!it.missing === ok) this.patch(it.id, { missing: !ok });
    }
  },
};

/**
 * 推断“下一卷”时用的文件定位：`<所在文件夹>/<文件名>`。
 * Android 的 SAF 文档 URI 把路径编码在最后一段（如 `primary%3ADownload%2F漫画%2Fa.mcomic`），
 * 解码后取父目录即可；拿不到目录（复制进私有目录的、Web 回落）时用 uri 前缀兜底，
 * 这样只有确实来自同一文件夹的书才会被当成一套。
 */
export function seriesPath(it: Pick<MobileItem, 'ref'>): string {
  const { uri, name } = it.ref;
  let dir = '';
  try {
    const last = decodeURIComponent(uri.split('/').pop() ?? '');
    const docPath = last.includes(':') ? last.slice(last.indexOf(':') + 1) : '';
    if (docPath.includes('/')) dir = docPath.slice(0, docPath.lastIndexOf('/'));
  } catch {
    /* 非法编码：走兜底 */
  }
  if (!dir) dir = uri.startsWith('file:') ? uri.slice(0, uri.lastIndexOf('/')) : `uri:${uri}`;
  return `${dir}/${name}`;
}
