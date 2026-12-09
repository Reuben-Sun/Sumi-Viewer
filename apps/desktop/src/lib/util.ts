export function fmtBytes(n: number): string {
  if (!isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export const sepOf = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
export function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}
export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i <= 0 ? p.slice(0, i + 1) : p.slice(0, i);
}
export function joinPath(dir: string, name: string): string {
  const s = sepOf(dir);
  return dir.endsWith('/') || dir.endsWith('\\') ? dir + name : dir + s + name;
}
export function extOf(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i < 0 ? '' : b.slice(i + 1).toLowerCase();
}
export function stem(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? b : b.slice(0, i);
}
export function fmtDate(ms?: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export type BookKind = 'mcomic' | 'pdf' | 'cbz' | 'image';

export function bookKindOfPath(p: string): BookKind | null {
  const e = extOf(p);
  if (e === 'mcomic') return 'mcomic';
  if (e === 'pdf') return 'pdf';
  if (e === 'cbz' || e === 'zip') return 'cbz';
  if (['png', 'jpg', 'jpeg', 'jfif', 'webp', 'avif', 'jxl', 'gif', 'bmp'].includes(e)) return 'image';
  return null;
}
export const BOOK_EXTS = ['.mcomic', '.pdf', '.cbz', '.zip'];
export const IMAGE_EXTS = ['.webp', '.png', '.jpg', '.jpeg', '.jfif', '.avif', '.jxl', '.gif', '.bmp'];

export function blobUrl(bytes: Uint8Array, mime: string) {
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
}

/** 简单并发池 */
export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>, onDone?: (done: number) => void): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      onDone?.(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** 标题这类字段不允许真的换行：粘贴进来的换行/制表统一变成一个空格 */
export const toSingleLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ');
