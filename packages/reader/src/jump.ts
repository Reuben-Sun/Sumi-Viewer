/**
 * 页码输入解析：把用户在「跳页」框里打的东西变成 0 基下标。
 * 接受 "12"、"12/300"、" 7 "、全角数字、"3.9"；超范围钳到首尾页；无法解析返回 null。
 */
const FULLWIDTH_DIGITS = /[０-９]/g;

function toHalfWidth(s: string): string {
  return s.replace(FULLWIDTH_DIGITS, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/／/g, '/');
}

export function parsePageInput(text: string, pageCount: number): number | null {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return null;
  const s = toHalfWidth(text ?? '').trim();
  if (!s) return null;
  const m = /^-?\d+(?:\.\d+)?/.exec(s);
  if (!m) return null;
  const n = Math.trunc(Number(m[0]));
  if (!Number.isFinite(n)) return null;
  return Math.min(pageCount, Math.max(1, n)) - 1;
}
