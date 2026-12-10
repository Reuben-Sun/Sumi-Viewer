/**
 * 资料库列表的纯逻辑：筛选匹配、文件夹书数、星级统计与排序。
 * 与 React 无关，便于单独测试（LibraryView 只负责取数与渲染）。
 */
import { naturalCompare } from '@sumi/core';
import type { LibraryItem } from './library';
import type { Filter } from './viewState';

export function matchesFilter(it: LibraryItem, f: Filter): boolean {
  switch (f.k) {
    case 'all':
      return true;
    case 'recent':
      return !!it.lastOpenedAt;
    case 'reading':
      return !!it.progress && it.progress.page < it.progress.pageCount - 1;
    case 'fav':
      return !!it.favorite;
    case 'missing':
      return !!it.missing;
    case 'series':
      return it.series === f.v;
    case 'tag':
      return it.tags.includes(f.v) || it.fileTags.includes(f.v);
    case 'folder':
      return inFolder(it.path, f.v);
    case 'kind':
      return it.kind === f.v;
    case 'rating':
      return it.rating === f.v;
  }
}

/**
 * 书是否在这个文件夹里。用分隔符边界比较，避免 /books 把 /books2 也算进来；
 * 子文件夹里的书计入父文件夹（与扫描时 walk 的语义一致）。大小写不敏感。
 */
export function inFolder(path: string, folder: string): boolean {
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const p = norm(path);
  const f = norm(folder);
  if (!f) return false;
  if (p === f) return true;
  return p.startsWith(f.endsWith(':') ? f : `${f}/`);
}

/** 每个文件夹里有多少本书（含子文件夹）。键与传入的 folders 一一对应。 */
export function folderCounts(items: LibraryItem[], folders: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of folders) out[f] = 0;
  for (const it of items) for (const f of folders) if (inFolder(it.path, f)) out[f] += 1;
  return out;
}

export type Star = 1 | 2 | 3 | 4 | 5;
export const STARS: Star[] = [1, 2, 3, 4, 5];

/** 每个星级各有多少本（1–5 全给，便于侧栏稳定显示）。 */
export function ratingCounts(items: LibraryItem[]): Record<Star, number> {
  const out: Record<Star, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const it of items) if (it.rating && it.rating >= 1 && it.rating <= 5) out[it.rating as Star] += 1;
  return out;
}

/** 高星在前，未评分垫底，同星按标题。 */
export function sortByRating(items: LibraryItem[]): LibraryItem[] {
  return [...items].sort(
    (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || naturalCompare(a.title, b.title),
  );
}
