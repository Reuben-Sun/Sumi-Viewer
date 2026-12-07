/**
 * 随行标签文件：`<书文件名>.sumi.json`，和书放在同一目录。
 *
 * 为什么不是把标签写进 CBZ/PDF 本身：
 * 改 CBZ 要重写整个 zip（还得动中央目录），改 PDF 更麻烦，而且会让文件的
 * 大小 / mtime 变化、破坏用户原文件。旁挂一个小 JSON 既能随文件走，
 * 又完全不碰原文件。
 *
 * MCOMIC 不走这条路：它是自有容器，标签直接写进 meta.tags（见 writeback.ts）。
 */
export const SIDECAR_SUFFIX = '.sumi.json';
export const SIDECAR_SCHEMA = 1;

export interface Sidecar {
  tags: string[];
  updatedAt?: string;
}

/** 书的随行标签文件路径 */
export function sidecarPath(bookPath: string): string {
  return `${bookPath}${SIDECAR_SUFFIX}`;
}

/** 去空白、去空项、忽略大小写去重（保留首次出现的写法） */
export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    if (typeof t !== 'string') continue;
    const v = t.trim();
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

/** 容错解析：BOM、裸数组、字段缺失、非 JSON 都按“没有随行标签”处理 */
export function parseSidecar(text: string): Sidecar | null {
  const s = (text ?? '').replace(/^\uFEFF/, '').trim();
  if (!s) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(s);
  } catch {
    return null;
  }
  if (Array.isArray(raw)) return { tags: normalizeTags(raw) };
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { tags?: unknown; updatedAt?: unknown };
  if (o.tags === undefined) return null;
  if (!Array.isArray(o.tags)) return null;
  return {
    tags: normalizeTags(o.tags),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : undefined,
  };
}

export function serializeSidecar(tags: string[], now: Date = new Date()): string {
  return (
    JSON.stringify(
      { schema: SIDECAR_SCHEMA, tags: normalizeTags(tags), updatedAt: now.toISOString() },
      null,
      2,
    ) + '\n'
  );
}
