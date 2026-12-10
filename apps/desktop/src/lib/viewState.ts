/**
 * 书架页面的"视图状态"：当前筛选（文件夹/标签/…）、搜索词、选中项、滚动位置。
 *
 * LibraryView 在打开阅读器/编辑器时会被卸载，组件内 useState 随之丢失，
 * 返回后就跳回"全部"。这里把状态放在模块级内存里，重新挂载时恢复。
 * 侧栏分组的折叠状态另外存 localStorage，重启也保留。
 */
import type { LibraryItem } from './library';

export type Filter =
  | { k: 'all' }
  | { k: 'recent' }
  | { k: 'reading' }
  | { k: 'fav' }
  | { k: 'missing' }
  | { k: 'series'; v: string }
  | { k: 'tag'; v: string }
  | { k: 'folder'; v: string }
  | { k: 'kind'; v: LibraryItem['kind'] }
  | { k: 'rating'; v: number };

export const sameFilter = (a: Filter, b: Filter) =>
  a.k === b.k && (a as { v?: string | number }).v === (b as { v?: string | number }).v;

export interface LibraryViewState {
  filter: Filter;
  query: string;
  sel: string[];
  scrollTop: number;
}

const initial = (): LibraryViewState => ({ filter: { k: 'all' }, query: '', sel: [], scrollTop: 0 });

let state: LibraryViewState = initial();

export const viewState = {
  get: (): LibraryViewState => state,
  set(patch: Partial<LibraryViewState>) {
    state = { ...state, ...patch };
  },
  /** 测试用 */
  reset() {
    state = initial();
  },
};

/**
 * 记住的筛选在返回时是否还有效：文件夹被移除、标签/系列已不存在时退回"全部"，
 * 避免停在一个看不到入口的空页面。
 */
export function validFilter(f: Filter, ctx: { folders: string[]; tags: string[]; series: string[] }): Filter {
  switch (f.k) {
    case 'folder':
      return ctx.folders.includes(f.v) ? f : { k: 'all' };
    case 'tag':
      return ctx.tags.includes(f.v) ? f : { k: 'all' };
    case 'series':
      return ctx.series.includes(f.v) ? f : { k: 'all' };
    default:
      return f;
  }
}

// ---------- 侧栏分组折叠 ----------

export type SectionKey = 'kind' | 'rating' | 'folders' | 'series' | 'tags';

const COLLAPSE_KEY = 'sumi:side-collapsed';
const SECTIONS: SectionKey[] = ['kind', 'rating', 'folders', 'series', 'tags'];

export function parseCollapsed(raw: string | null | undefined): SectionKey[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? SECTIONS.filter((k) => v.includes(k)) : [];
  } catch {
    return [];
  }
}

export function toggleSection(list: SectionKey[], key: SectionKey): SectionKey[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

export function loadCollapsed(): SectionKey[] {
  try {
    return parseCollapsed(localStorage.getItem(COLLAPSE_KEY));
  } catch {
    return [];
  }
}

export function saveCollapsed(list: SectionKey[]) {
  try {
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify(list));
  } catch {
    /* 存不了就只在本次会话有效 */
  }
}

/**
 * 分组里实际显示哪些行。
 * - 折叠：只保留正在筛选的那一行（不然当前位置凭空消失）
 * - 展开但未"显示全部"：取前 limit 行；当前行若在后面也补上
 * - 显示全部：全部
 * `hidden` 是没显示出来的行数，用于"更多 N"按钮。
 */
export function sectionRows<T>(
  rows: T[],
  key: (r: T) => string,
  opts: { collapsed: boolean; showAll: boolean; limit: number; active?: string },
): { shown: T[]; hidden: number } {
  const activeRow = opts.active === undefined ? undefined : rows.find((r) => key(r) === opts.active);
  if (opts.collapsed) {
    const shown = activeRow ? [activeRow] : [];
    return { shown, hidden: rows.length - shown.length };
  }
  if (opts.showAll || rows.length <= opts.limit) return { shown: rows, hidden: 0 };
  const shown = rows.slice(0, opts.limit);
  if (activeRow && !shown.includes(activeRow)) shown.push(activeRow);
  return { shown, hidden: rows.length - shown.length };
}
