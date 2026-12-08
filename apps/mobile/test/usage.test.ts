import { describe, expect, it } from 'vitest';
import { byteSize, fmtBytes, sumBytes } from '../src/usage';

/** 只测纯函数：measureUsage 依赖 IndexedDB，真机/浏览器里验证 */

describe('占用统计', () => {
  it('Blob / ArrayBuffer / 字符串按字节算', () => {
    expect(byteSize(new Blob(['abc']))).toBe(3);
    expect(byteSize(new Uint8Array([1, 2, 3, 4]))).toBe(4);
    expect(byteSize('abc')).toBe(3);
    // 中文 UTF-8 是 3 字节
    expect(byteSize('漫画')).toBe(6);
  });

  it('对象/数组按 JSON 字节算，含中文', () => {
    expect(byteSize({ a: 1 })).toBe(7); // {"a":1}
    expect(byteSize(['漫'])).toBe(7); // ["漫"] → 方括号引号 4 + 中文 3 字节
    expect(byteSize(null)).toBe(0);
    expect(byteSize(undefined)).toBe(0);
  });

  it('数不出来时给 0，不抛错', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(byteSize(cyclic)).toBe(0);
  });

  it('累加', () => {
    expect(sumBytes([1, 2, 3])).toBe(6);
    expect(sumBytes([])).toBe(0);
  });

  it('格式化：B / KB / MB / GB 与小数位', () => {
    expect(fmtBytes(0)).toBe('0 B');
    expect(fmtBytes(999)).toBe('999 B');
    expect(fmtBytes(1024)).toBe('1.0 KB');
    expect(fmtBytes(1536)).toBe('1.5 KB');
    expect(fmtBytes(1024 ** 2)).toBe('1.0 MB');
    expect(fmtBytes(5 * 1024 ** 2)).toBe('5.0 MB');
    expect(fmtBytes(1024 ** 3)).toBe('1.00 GB');
    expect(fmtBytes(5.37 * 1024 ** 3)).toBe('5.37 GB');
  });

  it('负值/NaN 不炸', () => {
    expect(fmtBytes(-1)).toBe('0 B');
    expect(fmtBytes(Number.NaN)).toBe('0 B');
  });
});
