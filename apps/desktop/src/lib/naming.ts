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
