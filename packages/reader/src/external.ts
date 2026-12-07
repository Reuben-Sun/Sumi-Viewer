/**
 * 外部翻页通道：宿主（Android 音量键 / 遥控器、Electron 媒体键）拿不到阅读器内部
 * 的 navigate 函数，通过这里转发翻页意图。阅读器挂载时注册，卸载时注销。
 *
 * 增量为逻辑页序：+1 下一页，-1 上一页（RTL 的视觉方向由阅读器内部处理）。
 */
export type ExternalNav = (delta: number) => void;

let current: ExternalNav | null = null;

export function setExternalNav(handler: ExternalNav | null): void {
  current = handler;
}

export function externalNav(delta: number): void {
  current?.(delta);
}
