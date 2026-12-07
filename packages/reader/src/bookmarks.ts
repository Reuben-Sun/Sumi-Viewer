/**
 * 书签：以 page_id 为键（重排 / 替换页后仍指向同一张图），不存页码。
 * 全部是纯函数，返回新数组，不修改入参。
 */
export function isBookmarked(list: readonly string[] | undefined, pageId: string): boolean {
  return !!list && list.includes(pageId);
}

export function addBookmark(list: readonly string[], pageId: string): string[] {
  return list.includes(pageId) ? [...list] : [...list, pageId];
}

export function removeBookmark(list: readonly string[], pageId: string): string[] {
  return list.filter((id) => id !== pageId);
}

export function toggleBookmark(list: readonly string[], pageId: string): string[] {
  return list.includes(pageId) ? removeBookmark(list, pageId) : addBookmark(list, pageId);
}
