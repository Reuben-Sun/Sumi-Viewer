/**
 * 阅读亮度：WindowManager.LayoutParams.screenBrightness 的取值是 -1（跟随系统）或 0~1。
 * UI 用百分比，最低 10%，避免把屏幕拖到全黑找不到控件。
 */
export const MIN_BRIGHTNESS_PERCENT = 10;

/** 百分比 → 窗口亮度；非法输入回落到「跟随系统」(-1) */
export function percentToBrightness(percent: number): number {
  if (!Number.isFinite(percent)) return -1;
  const p = Math.min(100, Math.max(MIN_BRIGHTNESS_PERCENT, Math.round(percent)));
  return p / 100;
}

/** 窗口亮度 → 百分比；跟随系统（-1）或非法值返回 null */
export function brightnessToPercent(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const v = Math.min(1, Math.max(MIN_BRIGHTNESS_PERCENT / 100, value));
  return Math.round(v * 100);
}
