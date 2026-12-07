import { describe, expect, it } from 'vitest';
import { addBookmark, isBookmarked, removeBookmark, toggleBookmark } from '../src/bookmarks';

const A = 'page-a';
const B = 'page-b';

describe('书签：以 page_id 为键', () => {
  it('新增保持在末尾且不重复', () => {
    const l = addBookmark([], A);
    expect(l).toEqual([A]);
    expect(addBookmark(l, A)).toEqual([A]);
    expect(addBookmark(l, B)).toEqual([A, B]);
  });

  it('不修改传入数组', () => {
    const src = [A];
    addBookmark(src, B);
    removeBookmark(src, A);
    expect(src).toEqual([A]);
  });

  it('删除', () => {
    expect(removeBookmark([A, B], A)).toEqual([B]);
    expect(removeBookmark([A], 'nope')).toEqual([A]);
  });

  it('切换', () => {
    expect(toggleBookmark([], A)).toEqual([A]);
    expect(toggleBookmark([A], A)).toEqual([]);
  });

  it('查询', () => {
    expect(isBookmarked([A], A)).toBe(true);
    expect(isBookmarked([A], B)).toBe(false);
    expect(isBookmarked(undefined, A)).toBe(false);
  });
});
