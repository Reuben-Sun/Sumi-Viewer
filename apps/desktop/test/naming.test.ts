import { describe, expect, it } from 'vitest';
import { reserveUnique, uniqueName } from '../src/lib/naming';

describe('转换产物命名', () => {
  it('没冲突就用原名', () => {
    expect(uniqueName(new Set(), '书', '.mcomic')).toBe('书.mcomic');
  });

  it('冲突时加序号，从 (1) 开始', () => {
    expect(uniqueName(new Set(['书.mcomic']), '书', '.mcomic')).toBe('书 (1).mcomic');
    expect(uniqueName(new Set(['书.mcomic', '书 (1).mcomic']), '书', '.mcomic')).toBe('书 (2).mcomic');
  });

  it('序号有空洞时取第一个空位', () => {
    expect(uniqueName(new Set(['书.mcomic', '书 (2).mcomic']), '书', '.mcomic')).toBe('书 (1).mcomic');
  });

  it('大小写不敏感（Windows 文件名）', () => {
    expect(uniqueName(new Set(['BOOK.MCOMIC']), 'book', '.mcomic')).toBe('book (1).mcomic');
  });

  it('保留带点、带括号的原名', () => {
    expect(uniqueName(new Set(), 'Vol.1 (修正)', '.mcomic')).toBe('Vol.1 (修正).mcomic');
  });
});

describe('并行分配名字', () => {
  it('同一批里连续分配不会撞名', () => {
    const taken = new Set<string>();
    expect(reserveUnique(taken, '书', '.mcomic')).toBe('书.mcomic');
    expect(reserveUnique(taken, '书', '.mcomic')).toBe('书 (1).mcomic');
    expect(reserveUnique(taken, '书', '.mcomic')).toBe('书 (2).mcomic');
  });

  it('分配过的名字会留在 taken 里（目录里已有文件也不撞）', () => {
    const taken = new Set(['a.mcomic']);
    expect(reserveUnique(taken, 'a', '.mcomic')).toBe('a (1).mcomic');
    expect(taken.has('a (1).mcomic')).toBe(true);
  });

  it('大小写不敏感', () => {
    const taken = new Set<string>();
    expect(reserveUnique(taken, 'A', '.mcomic')).toBe('A.mcomic');
    expect(reserveUnique(taken, 'a', '.mcomic')).toBe('a (1).mcomic');
  });
});
