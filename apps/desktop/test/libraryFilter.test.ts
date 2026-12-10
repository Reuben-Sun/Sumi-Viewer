import { describe, expect, it } from 'vitest';
import { folderCounts, matchesFilter, ratingCounts, sortByRating } from '../src/lib/libraryFilter';

const item = (over: Partial<{ path: string; rating: number; favorite: boolean; title: string }> = {}) =>
  ({
    id: over.path ?? Math.random().toString(36),
    path: over.path ?? '/a/x.mcomic',
    kind: 'mcomic' as const,
    title: over.title ?? 'x',
    author: [],
    tags: [],
    fileTags: [],
    direction: 'ltr' as const,
    pageCount: 10,
    size: 1,
    mtime: 0,
    quickHash: '',
    addedAt: 0,
    rating: over.rating,
    favorite: over.favorite,
  }) as never;

describe('folderCounts', () => {
  it('统计直接位于该文件夹中的书', () => {
    const items = [item({ path: '/books/a.mcomic' }), item({ path: '/books/b.pdf' }), item({ path: '/other/c.pdf' })];
    expect(folderCounts(items, ['/books', '/other'])).toEqual({ '/books': 2, '/other': 1 });
  });

  it('书在子文件夹里也算进父文件夹', () => {
    const items = [item({ path: '/books/sub/a.mcomic' }), item({ path: '/books/b.mcomic' })];
    expect(folderCounts(items, ['/books'])).toEqual({ '/books': 2 });
  });

  it('名字前缀相同的兄弟文件夹不会被算进来', () => {
    const items = [item({ path: '/books2/a.mcomic' }), item({ path: '/books/a.mcomic' })];
    expect(folderCounts(items, ['/books'])).toEqual({ '/books': 1 });
  });

  it('区分大小写与末尾斜杠', () => {
    const items = [item({ path: '/Books/a.mcomic' }), item({ path: '/books/b.mcomic' })];
    expect(folderCounts(items, ['/books/'])).toEqual({ '/books/': 2 });
  });

  it('空资料库给出 0', () => {
    expect(folderCounts([], ['/books'])).toEqual({ '/books': 0 });
  });
});

describe('ratingCounts', () => {
  it('按每个星级分别统计', () => {
    const items = [item({ rating: 5 }), item({ rating: 5 }), item({ rating: 3 }), item({ rating: 0 }), item({})];
    expect(ratingCounts(items)).toEqual({ 1: 0, 2: 0, 3: 1, 4: 0, 5: 2 });
  });

  it('忽略越界与未评分', () => {
    expect(ratingCounts([item({ rating: 9 }), item({ rating: -1 }), item({})])).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  });
});

describe('matchesFilter 星级', () => {
  it('只匹配该星级', () => {
    expect(matchesFilter(item({ rating: 4 }), { k: 'rating', v: 4 })).toBe(true);
    expect(matchesFilter(item({ rating: 4 }), { k: 'rating', v: 5 })).toBe(false);
    expect(matchesFilter(item({}), { k: 'rating', v: 4 })).toBe(false);
  });
});

describe('sortByRating', () => {
  it('高星在前，未评分垫底，同星按标题', () => {
    const items = [item({ rating: undefined, title: 'z' }), item({ rating: 5, title: 'b' }), item({ rating: 5, title: 'a' }), item({ rating: 2, title: 'c' })];
    expect(sortByRating(items).map((i) => i.title)).toEqual(['a', 'b', 'c', 'z']);
  });
});
