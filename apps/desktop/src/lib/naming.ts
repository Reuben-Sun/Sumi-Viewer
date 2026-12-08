/** 转成 MCOMIC 时给产物找名字：`书.mcomic`，冲突就 `书 (1).mcomic`。 */
export function uniqueName(taken: ReadonlySet<string>, base: string, ext: string): string {
  const lower = new Set([...taken].map((t) => t.toLowerCase()));
  const first = `${base}${ext}`;
  if (!lower.has(first.toLowerCase())) return first;
  for (let i = 1; ; i++) {
    const name = `${base} (${i})${ext}`;
    if (!lower.has(name.toLowerCase())) return name;
  }
}

/**
 * 并行转换时分配名字：把分到的名字立刻记进 taken，下一本就不会拿到同一个。
 * 串行的 `uniqueName` 做不到这点——两个转换任务同时读目录、同时算出 `书.mcomic`。
 */
export function reserveUnique(taken: Set<string>, base: string, ext: string): string {
  const name = uniqueName(taken, base, ext);
  taken.add(name);
  return name;
}
