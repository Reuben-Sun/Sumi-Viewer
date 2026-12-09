/**
 * 标签聚合与筛选、回收站分组。
 *
 * 单独抽出来是因为这些规则容易写错（大小写、空标签、已删除的要不要算），
 * 而它们又不依赖 UI，用函数测试就能覆盖。
 */

export interface TagCount {
  tag: string;
  count: number;
}

interface HasTags {
  tags?: string[];
  deletedAt?: number;
}

const norm = (s: string) => s.trim().toLowerCase();

/** 统计标签：只看未删除的书；同名不同大小写合并，保留第一次出现的写法 */
export function collectTags(items: readonly HasTags[]): TagCount[] {
  const seen = new Map<string, TagCount>();
  for (const it of items) {
    if (it.deletedAt) continue;
    const added = new Set<string>();
    for (const raw of it.tags ?? []) {
      const tag = raw.trim();
      if (!tag) continue;
      const k = norm(tag);
      if (added.has(k)) continue; // 同一本里重复的只算一次
      added.add(k);
      const hit = seen.get(k);
      if (hit) hit.count++;
      else seen.set(k, { tag, count: 1 });
    }
  }
  // 数量多的在前，同数量按名字
  return [...seen.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh'));
}

/** 一本书是否带某个标签（大小写不敏感） */
export function hasTag(item: HasTags, tag: string): boolean {
  const k = norm(tag);
  return (item.tags ?? []).some((t) => norm(t) === k);
}

/** 未删除的项 / 回收站里的项 */
export function splitTrash<T extends { deletedAt?: number }>(items: readonly T[]): { active: T[]; trashed: T[] } {
  const active: T[] = [];
  const trashed: T[] = [];
  for (const it of items) (it.deletedAt ? trashed : active).push(it);
  return { active, trashed };
}

/** 点同一个标签再点一次 → 取消筛选 */
export function toggleTagFilter(current: string | null, tag: string): string | null {
  return current && norm(current) === norm(tag) ? null : tag;
}

/** 回收站按删除时间倒序（最近删的在最上面） */
export function sortTrashed<T extends { deletedAt?: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

/**
 * 单行标签条要塞下几个：按实际宽度算，别拍脑袋写死 4 个。
 * widths 是各 chip 的渲染宽度，available 是除掉右侧"展开"按钮后的可用宽度。
 */
export function fitCount(widths: readonly number[], available: number, gap = 8): number {
  if (!widths.length || available <= 0) return 0;
  let used = 0;
  let n = 0;
  for (const w of widths) {
    const need = n === 0 ? w : w + gap;
    if (used + need > available) break;
    used += need;
    n++;
  }
  return n;
}

/**
 * 标签条里留给"可变标签"的宽度：总宽扣掉左右内边距、固定按钮（「全部」「+N ▾」）
 * 以及它们与标签之间的间距。slack 给「+N」位数变化留余量（+10 → +9 宽度会变）。
 */
export function tagbarBudget(o: { client: number; padL: number; padR: number; fixed: readonly number[]; gap: number; slack?: number }): number {
  const fixed = o.fixed.reduce((a, b) => a + b, 0) + o.gap * o.fixed.length;
  return Math.max(0, o.client - o.padL - o.padR - fixed - (o.slack ?? 6));
}
