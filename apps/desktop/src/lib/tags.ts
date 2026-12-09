/**
 * 标签记忆。
 *
 * 打标签最费事的是每次重新敲一遍，所以除了从现有书本里收集，
 * 还单独记一份"用过的标签"（按最近使用排序），输入时给建议。
 */

const MAX_KNOWN = 300;

const norm = (s: string) => s.trim().toLowerCase();

/** 加进记忆：去重（大小写不敏感）、新用的排前面、超量截断 */
export function rememberTags(known: readonly string[], added: readonly string[]): string[] {
  const out = [...known];
  for (const raw of added) {
    const t = raw.trim();
    if (!t) continue;
    const i = out.findIndex((k) => norm(k) === norm(t));
    if (i >= 0) out.splice(i, 1);
    out.unshift(t);
  }
  return out.slice(0, MAX_KNOWN);
}

/**
 * 输入框给什么建议：
 * - 有输入时：前缀/包含匹配，短的排前面
 * - 没输入时：最近用过的几个
 * 已经在书上的标签不再建议。
 */
/** 输入框下方最多给出的建议标签数（原先 8 个太少，翻倍） */
export const SUGGEST_LIMIT = 16;

export function tagSuggestions(known: readonly string[], query: string, existing: readonly string[], limit = SUGGEST_LIMIT): string[] {
  const q = norm(query);
  const has = new Set(existing.map(norm));
  const pool = known.filter((k) => !has.has(norm(k)));
  if (!q) return pool.slice(0, limit);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const k of pool) {
    const n = norm(k);
    if (n.startsWith(q)) starts.push(k);
    else if (n.includes(q)) contains.push(k);
  }
  // 前缀组里短的更贴近输入，排前面
  const byLen = (a: string, b: string) => a.length - b.length;
  return [...starts.sort(byLen), ...contains.sort(byLen)].slice(0, limit);
}

/** 把输入框内容拆成标签（支持中英文逗号、空格分隔的整段粘贴） */
export function parseTagInput(raw: string): string[] {
  return [...new Set(raw.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean))];
}

/** 合并"用过的"与"书上现有的"，用于首次迁移 */
export function mergeTagPool(a: readonly string[], b: readonly string[]): string[] {
  return rememberTags([...a], [...b].reverse());
}
