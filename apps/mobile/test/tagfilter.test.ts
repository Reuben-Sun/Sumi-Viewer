import { describe, expect, it } from 'vitest';
import { collectTags, fitCount, hasTag, sortTrashed, splitTrash, tagbarBudget, toggleTagFilter } from '../src/tagfilter';

const book = (tags?: string[], deletedAt?: number) => ({ tags, deletedAt });

describe('标签统计', () => {
  it('按数量排序，同数量按名字', () => {
    const r = collectTags([book(['a', 'b']), book(['b']), book(['c'])]);
    expect(r).toEqual([
      { tag: 'b', count: 2 },
      { tag: 'a', count: 1 },
      { tag: 'c', count: 1 },
    ]);
  });

  it('已删除的书不计入', () => {
    expect(collectTags([book(['a']), book(['a'], Date.now())])).toEqual([{ tag: 'a', count: 1 }]);
  });

  it('同一本里重复标签只算一次（大小写不敏感）', () => {
    expect(collectTags([book(['Manga', 'manga', ' manga '])])).toEqual([{ tag: 'Manga', count: 1 }]);
  });

  it('空标签与空数组被忽略', () => {
    expect(collectTags([book(['', '  ']), book(undefined), book([])])).toEqual([]);
  });

  it('没有标签时返回空', () => {
    expect(collectTags([])).toEqual([]);
  });
});

describe('标签匹配', () => {
  it('大小写不敏感', () => {
    expect(hasTag(book(['Manga']), 'manga')).toBe(true);
  });

  it('没有标签时是 false', () => {
    expect(hasTag(book(), 'a')).toBe(false);
    expect(hasTag(book([]), 'a')).toBe(false);
  });

  it('部分匹配不算命中（避免 "漫" 匹配到 "漫画"）', () => {
    expect(hasTag(book(['漫画']), '漫')).toBe(false);
  });
});

describe('回收站分组', () => {
  it('按 deletedAt 拆成两堆', () => {
    const r = splitTrash([book(['a']), book(['b'], 1), book(['c'])]);
    expect(r.active.map((x) => x.tags?.[0])).toEqual(['a', 'c']);
    expect(r.trashed.map((x) => x.tags?.[0])).toEqual(['b']);
  });

  it('deletedAt 为 0 视为未删除', () => {
    expect(splitTrash([book([], 0)]).active).toHaveLength(1);
    expect(splitTrash([book([], 0)]).trashed).toHaveLength(0);
  });

  it('回收站按删除时间倒序', () => {
    const r = sortTrashed([book([], 100), book([], 300), book([], 200)]);
    expect(r.map((x) => x.deletedAt)).toEqual([300, 200, 100]);
  });
});

describe('筛选开关', () => {
  it('点新标签就切换过去', () => {
    expect(toggleTagFilter(null, 'a')).toBe('a');
    expect(toggleTagFilter('b', 'a')).toBe('a');
  });

  it('点同一个标签取消筛选', () => {
    expect(toggleTagFilter('a', 'a')).toBeNull();
    expect(toggleTagFilter('Manga', 'manga')).toBeNull();
  });
});

describe('单行标签条能放几个', () => {
  it('按宽度累加，放不下就停', () => {
    expect(fitCount([60, 60, 60], 200, 8)).toBe(3);
    expect(fitCount([60, 60, 60], 130, 8)).toBe(2);
    expect(fitCount([60, 60, 60], 60, 8)).toBe(1);
  });

  it('第一个都放不下就是 0', () => {
    expect(fitCount([60, 60], 40, 8)).toBe(0);
  });

  it('空列表 / 没有可用宽度返回 0', () => {
    expect(fitCount([], 200)).toBe(0);
    expect(fitCount([60], 0)).toBe(0);
    expect(fitCount([60], -10)).toBe(0);
  });

  it('不计入间隔也能放完', () => {
    expect(fitCount([50, 50, 50, 50], 200, 0)).toBe(4);
  });

  it('宽度恰好等于可用宽度时算放得下', () => {
    expect(fitCount([100], 100)).toBe(1);
    expect(fitCount([100, 50], 158, 8)).toBe(2);
  });
});

describe('tagbarBudget', () => {
  it('扣掉内边距、固定按钮和间距（手机 369 宽实测数据）', () => {
    // 369 宽，左右各 16 内边距，「全部」42，「+10 ▾」54，间距 4
    const b = tagbarBudget({ client: 369, padL: 16, padR: 16, fixed: [42, 54], gap: 4, slack: 0 });
    expect(b).toBe(369 - 32 - 96 - 8);
    // 每个标签 52 宽：只能放 4 个（原算法放了 6 个，导致「+N」被裁掉）
    expect(fitCount(Array(15).fill(52), b, 4)).toBe(4);
  });
  it('放得下的标签加固定按钮不会超过总宽', () => {
    for (const client of [320, 369, 412, 711]) {
      const fixed = [42, 54];
      const b = tagbarBudget({ client, padL: 16, padR: 16, fixed, gap: 4 });
      const n = fitCount(Array(30).fill(52), b, 4);
      const used = 32 + 42 + 54 + n * 52 + (n + 1) * 4;
      expect(used).toBeLessThanOrEqual(client);
    }
  });
  it('宽度不足时为 0', () => {
    expect(tagbarBudget({ client: 100, padL: 16, padR: 16, fixed: [42, 54], gap: 4 })).toBe(0);
  });
});
