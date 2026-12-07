import { useSyncExternalStore } from 'react';
import { Archive, readCover, type ReadingDirection } from '@sumi/core';
import { openBook, stripExt, type ReaderSettings } from '@sumi/reader';
import { errText } from './err';
import { files, type BookRef } from './platform';
import { idbAll, idbDelete, idbGet, idbPut } from './db';

export interface MobileItem {
  id: string;
  ref: BookRef;
  kind: 'mcomic' | 'pdf' | 'cbz' | 'image';
  title: string;
  author: string[];
  series?: string;
  direction: ReadingDirection;
  pageCount: number;
  addedAt: number;
  lastOpenedAt?: number;
  progress?: { page: number; pageId: string; pageCount: number };
  bookmarks?: string[];
  missing?: boolean;
  error?: string;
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
}

let state: State = { items: [], loaded: false, importing: null, readerSettings: {}, brightness: -1, sort: 'recent' };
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
    const kv = (await idbGet<{ readerSettings?: Partial<ReaderSettings>; sort?: SortKey; brightness?: number }>('kv', 'settings')) ?? {};
    set({
      items,
      loaded: true,
      readerSettings: kv.readerSettings ?? {},
      brightness: typeof kv.brightness === 'number' ? kv.brightness : -1,
      sort: kv.sort ?? 'recent',
    });
  },

  get state() {
    return state;
  },

  saveSettings(p: { readerSettings?: Partial<ReaderSettings>; sort?: SortKey; brightness?: number }) {
    set(p);
    void idbPut('kv', 'settings', { readerSettings: state.readerSettings, sort: state.sort, brightness: state.brightness });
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
        it.direction = a.meta.readingDirection;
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
