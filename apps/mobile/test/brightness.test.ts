import { describe, expect, it } from 'vitest';
import { brightnessToPercent, percentToBrightness } from '../src/brightness';

describe('亮度换算（-1 = 跟随系统，0.1~1 = 固定亮度）', () => {
  it('百分比转窗口亮度', () => {
    expect(percentToBrightness(50)).toBeCloseTo(0.5);
    expect(percentToBrightness(100)).toBe(1);
  });

  it('下限保护，避免把屏幕拖到全黑', () => {
    expect(percentToBrightness(0)).toBeCloseTo(0.1);
    expect(percentToBrightness(-30)).toBeCloseTo(0.1);
  });

  it('上限钳到 1', () => {
    expect(percentToBrightness(180)).toBe(1);
  });

  it('非法输入回落到「跟随系统」', () => {
    expect(percentToBrightness(Number.NaN)).toBe(-1);
    expect(percentToBrightness(Number.POSITIVE_INFINITY)).toBe(-1);
  });

  it('窗口亮度转百分比', () => {
    expect(brightnessToPercent(0.5)).toBe(50);
    expect(brightnessToPercent(1)).toBe(100);
    expect(brightnessToPercent(0.02)).toBe(10);
  });

  it('跟随系统时没有百分比', () => {
    expect(brightnessToPercent(-1)).toBeNull();
    expect(brightnessToPercent(Number.NaN)).toBeNull();
  });
});
