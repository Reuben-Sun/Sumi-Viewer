import { describe, expect, it } from 'vitest';
import { toSingleLine } from '../src/lib/util';

describe('toSingleLine', () => {
  it('换行/制表变成单个空格', () => {
    expect(toSingleLine('第一行\n第二行')).toBe('第一行 第二行');
    expect(toSingleLine('a\r\n\r\nb\tc')).toBe('a b c');
  });
  it('普通文本原样', () => {
    expect(toSingleLine('[作者] 很长很长的标题 (C99)')).toBe('[作者] 很长很长的标题 (C99)');
  });
});
