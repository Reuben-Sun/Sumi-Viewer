import { describe, expect, it } from 'vitest';
import { resolveTheme, type ThemePref } from '../src/theme';

describe('主题解析', () => {
  it('跟随系统时用系统取值', () => {
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('system', 'dark')).toBe('dark');
  });

  it('显式选择时忽略系统', () => {
    expect(resolveTheme('dark', 'light')).toBe('dark');
    expect(resolveTheme('light', 'dark')).toBe('light');
  });

  it('三种取值都有确定结果，不会返回 undefined', () => {
    for (const p of ['system', 'light', 'dark'] as ThemePref[]) {
      expect(['light', 'dark']).toContain(resolveTheme(p, 'dark'));
    }
  });
});
