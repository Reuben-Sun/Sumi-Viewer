/**
 * 自然排序：数字段按数值比较（第2页 < 第10页），其余按 locale 比较。
 * 支持全角数字。
 */
const FULLWIDTH = /[\uff10-\uff19]/g;

function normalize(s: string): string {
  return s.replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
}

function tokenize(s: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = /(\d+)|(\D+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? Number(m[1]) : m[2]);
  return out;
}

export function naturalCompare(a: string, b: string): number {
  const ta = tokenize(normalize(a));
  const tb = tokenize(normalize(b));
  const n = Math.min(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x = ta[i];
    const y = tb[i];
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x - y;
    } else if (typeof x === 'number') {
      return -1;
    } else if (typeof y === 'number') {
      return 1;
    } else {
      // 码点比较：跨平台/跨 locale 结果一致
      if (x !== y) return x < y ? -1 : 1;
    }
  }
  if (ta.length !== tb.length) return ta.length - tb.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function naturalSort<T>(items: T[], key: (t: T) => string): T[] {
  return [...items].sort((a, b) => naturalCompare(key(a), key(b)));
}
