import { describe, expect, it } from 'vitest';
import { parsePageInput } from '../src/jump';

describe('parsePageInput：把用户输入的页码变成 0 基下标', () => {
  it('普通数字', () => {
    expect(parsePageInput('1', 100)).toBe(0);
    expect(parsePageInput('42', 100)).toBe(41);
    expect(parsePageInput('100', 100)).toBe(99);
  });

  it('忽略空白', () => {
    expect(parsePageInput('  7 ', 20)).toBe(6);
    expect(parsePageInput('\t12\n', 20)).toBe(11);
  });

  it('全角数字', () => {
    expect(parsePageInput('１２', 20)).toBe(11);
    expect(parsePageInput('５／９', 9)).toBe(4);
  });

  it('带「当前/总数」写法时取第一个数', () => {
    expect(parsePageInput('12/300', 300)).toBe(11);
    expect(parsePageInput('12 / 300', 300)).toBe(11);
  });

  it('超范围钳到首尾页', () => {
    expect(parsePageInput('0', 10)).toBe(0);
    expect(parsePageInput('-5', 10)).toBe(0);
    expect(parsePageInput('999', 10)).toBe(9);
  });

  it('小数取整数部分', () => {
    expect(parsePageInput('3.9', 10)).toBe(2);
  });

  it('无意义输入返回 null', () => {
    for (const bad of ['', '   ', 'abc', '/', 'x/y', '页']) expect(parsePageInput(bad, 10)).toBeNull();
  });

  it('空书（0 页）不返回下标', () => {
    expect(parsePageInput('1', 0)).toBeNull();
  });
});
