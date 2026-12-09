import { beforeEach, describe, expect, it } from 'vitest';
import { parseCollapsed, sameFilter, sectionRows, toggleSection, validFilter, viewState } from '../src/lib/viewState';

describe('viewState', () => {
  beforeEach(() => viewState.reset());

  it('默认是"全部"', () => {
    expect(viewState.get().filter).toEqual({ k: 'all' });
  });

  it('跨卸载保留：写入后再读还是文件夹筛选', () => {
    viewState.set({ filter: { k: 'folder', v: '/books/a' }, query: 'x', sel: ['1'], scrollTop: 420 });
    viewState.set({ scrollTop: 10 });
    expect(viewState.get()).toEqual({ filter: { k: 'folder', v: '/books/a' }, query: 'x', sel: ['1'], scrollTop: 10 });
  });
});

describe('validFilter', () => {
  const ctx = { folders: ['/a'], tags: ['t'], series: ['s'] };
  it('文件夹仍在 → 保留', () => {
    expect(validFilter({ k: 'folder', v: '/a' }, ctx)).toEqual({ k: 'folder', v: '/a' });
  });
  it('文件夹/标签/系列已不存在 → 退回全部', () => {
    expect(validFilter({ k: 'folder', v: '/gone' }, ctx)).toEqual({ k: 'all' });
    expect(validFilter({ k: 'tag', v: 'x' }, ctx)).toEqual({ k: 'all' });
    expect(validFilter({ k: 'series', v: 'x' }, ctx)).toEqual({ k: 'all' });
  });
  it('其他筛选原样', () => {
    expect(validFilter({ k: 'fav' }, ctx)).toEqual({ k: 'fav' });
  });
});

describe('sameFilter', () => {
  it('比较种类与值', () => {
    expect(sameFilter({ k: 'tag', v: 'a' }, { k: 'tag', v: 'a' })).toBe(true);
    expect(sameFilter({ k: 'tag', v: 'a' }, { k: 'tag', v: 'b' })).toBe(false);
    expect(sameFilter({ k: 'all' }, { k: 'fav' })).toBe(false);
  });
});

describe('折叠状态', () => {
  it('解析容错并只认已知分组', () => {
    expect(parseCollapsed(null)).toEqual([]);
    expect(parseCollapsed('{bad')).toEqual([]);
    expect(parseCollapsed('{"a":1}')).toEqual([]);
    expect(parseCollapsed('["tags","nope","series"]')).toEqual(['series', 'tags']);
  });
  it('切换', () => {
    expect(toggleSection([], 'tags')).toEqual(['tags']);
    expect(toggleSection(['tags', 'series'], 'tags')).toEqual(['series']);
  });
});

describe('sectionRows', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'];
  const id = (r: string) => r;
  it('折叠时只留当前行', () => {
    expect(sectionRows(rows, id, { collapsed: true, showAll: false, limit: 3, active: 'd' })).toEqual({ shown: ['d'], hidden: 4 });
    expect(sectionRows(rows, id, { collapsed: true, showAll: false, limit: 3 })).toEqual({ shown: [], hidden: 5 });
  });
  it('展开时取前 limit 行，当前行靠后则补上', () => {
    expect(sectionRows(rows, id, { collapsed: false, showAll: false, limit: 3 })).toEqual({ shown: ['a', 'b', 'c'], hidden: 2 });
    expect(sectionRows(rows, id, { collapsed: false, showAll: false, limit: 3, active: 'e' })).toEqual({ shown: ['a', 'b', 'c', 'e'], hidden: 1 });
  });
  it('显示全部或不超过上限时全部显示', () => {
    expect(sectionRows(rows, id, { collapsed: false, showAll: true, limit: 3 }).hidden).toBe(0);
    expect(sectionRows(rows, id, { collapsed: false, showAll: false, limit: 9 }).shown).toEqual(rows);
  });
});
