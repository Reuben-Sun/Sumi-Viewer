import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 接线检查：这些能力都是「定义在模块里 + 在交互里调用」两段代码，
 * 只有模块本身被测试覆盖时，漏掉调用点（或调用点被误删）不会被发现。
 * 曾经出过一次：长按连翻的 startHold 定义了却没被调用，打包时被树摇掉，
 * 真机上完全没反应。这里直接读源码盯接线。
 */
const src = readFileSync(new URL('../src/Reader.tsx', import.meta.url), 'utf8');

describe('阅读器交互接线', () => {
  it('长按连翻：startHold 在按下时被调用，只有定义不算', () => {
    expect(src).toMatch(/const startHold\s*=/);
    expect(src).toMatch(/startHold\(e\.clientX\)/);
  });

  it('长按触发后要在抬起时跳过点击处理', () => {
    expect(src).toMatch(/hold\.current\.fired/);
    expect(src).toMatch(/if \(held\) return;/);
  });

  it('长按被移动 / 双指打断时要停表', () => {
    expect(src).toMatch(/g\.moved > 10\) stopHold\(\)/);
    expect(src).toMatch(/if \(g\.pinch && ptrs\.current\.size >= 2\) \{\s*stopHold\(\);/);
  });

  it('跳页输入提交走 parsePageInput', () => {
    expect(src).toMatch(/parsePageInput\(jumpDraft, n\)/);
    expect(src).toMatch(/setJumpOpen\(true\)/);
  });

  it('书签面板与图标状态都由 bookmarks 驱动', () => {
    expect(src).toMatch(/toggleBookmark\(list, currentId\)/);
    expect(src).toMatch(/removeBookmark\(list, id\)/);
    expect(src).toMatch(/isBookmarked\(bookmarks, currentId\)/);
  });

  it('有 onBookmarksChange 才显示书签按钮', () => {
    expect(src).toMatch(/\{onBookmarksChange && \(/);
  });
});
