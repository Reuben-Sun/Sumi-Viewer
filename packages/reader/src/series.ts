import { naturalCompare } from '@sumi/core';

const basename = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const dirname = (p: string) => {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i <= 0 ? p.slice(0, i + 1) : p.slice(0, i);
};

/** 推断“下一卷”所需的最小字段（桌面 / 移动端库条目的公共子集） */
export interface SeriesItem {
  id: string;
  /**
   * 文件定位：桌面端是文件路径；移动端 content:// URI 不能表示目录，
   * 传 `<分组键>/<文件名>`（同一来源的书分组键相同）。
   */
  path: string;
  title: string;
  series?: string;
  volume?: number | null;
  missing?: boolean;
  pageCount?: number;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * 文件名去掉卷号后的“套名”：
 *   "渲染之夜 第1卷.mcomic" / "渲染之夜 第02卷" / "渲染之夜 Vol.3" → "渲染之夜"
 * 只用于没有系列元数据时，判断同一文件夹里的几本是不是一套。
 */
export function seriesStem(fileName: string): string {
  return basename(fileName)
    .replace(/\.(mcomic|pdf|cbz|zip)$/i, '')
    .replace(/[（(\[【].*?[)）\]】]/g, ' ') // 括号里的说明（汉化组、版本）不算
    .replace(/第?\s*[0-9０-９一二三四五六七八九十百]+\s*[卷巻册冊话話集部回章]/g, ' ')
    .replace(/\b(vol|volume|v|ch|chapter|ep|episode|#)\.?\s*\d+/gi, ' ')
    .replace(/[0-9０-９]+/g, ' ')
    .replace(/[\s_\-–—·.]+/g, ' ')
    .trim()
    .toLowerCase();
}

const readable = (it: SeriesItem) => !it.missing && (it.pageCount ?? 1) > 0;

/**
 * 同系列的下一卷：
 * 1) 有系列元数据：同系列按卷号升序（无卷号排后），同卷按标题自然排序
 * 2) 否则：同一文件夹、套名相同的文件，按文件名自然排序
 * 找不到返回 null。
 */
export function nextInSeries<T extends SeriesItem>(items: T[], current: T): T | null {
  if (current.series && norm(current.series)) {
    const key = norm(current.series);
    const group = items.filter((it) => it.id === current.id || (it.series && norm(it.series) === key && readable(it)));
    group.sort(
      (a, b) =>
        (a.volume ?? Number.POSITIVE_INFINITY) - (b.volume ?? Number.POSITIVE_INFINITY) ||
        naturalCompare(a.title, b.title) ||
        naturalCompare(a.path, b.path),
    );
    const i = group.findIndex((it) => it.id === current.id);
    if (i >= 0 && i + 1 < group.length) return group[i + 1];
    // 系列里已是最后一卷：不再用文件名猜，避免跳到无关的书
    return null;
  }
  const stem = seriesStem(current.path);
  if (!stem) return null;
  const dir = dirname(current.path);
  const group = items.filter(
    (it) => it.id === current.id || (dirname(it.path) === dir && readable(it) && seriesStem(it.path) === stem),
  );
  if (group.length < 2) return null;
  group.sort((a, b) => naturalCompare(basename(a.path), basename(b.path)));
  const i = group.findIndex((it) => it.id === current.id);
  return i >= 0 && i + 1 < group.length ? group[i + 1] : null;
}
