import { App as CapApp } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';

export type ThemePref = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const KEY = 'sumi:theme';
const MEDIA = '(prefers-color-scheme: light)';

let current: ThemePref = 'system';
let media: MediaQueryList | null = null;

/** 跟随系统时问系统；否则用用户选的 */
export function resolveTheme(pref: ThemePref, system: ResolvedTheme): ResolvedTheme {
  return pref === 'system' ? system : pref;
}

function systemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia(MEDIA).matches ? 'light' : 'dark';
}

/** 把主题落到 DOM（:root[data-theme]）与系统栏；返回实际生效的取值 */
export function applyTheme(pref: ThemePref): ResolvedTheme {
  current = pref;
  const theme = resolveTheme(pref, systemTheme());
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  // 安卓状态栏：浅色背景要配深色图标，否则白底白字看不见
  void SystemBars?.setStyle({ style: theme === 'light' ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => undefined);

  // WebView 里页面边缘由浏览器绘制，主题色跟着改，避免过场闪白/闪黑
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#ffffff' : '#16181c');

  // 让原生层的窗口底色（旋转、启动瞬间）也一致
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* 隐私模式写不了就算了，记在 library 的 kv 里 */
  }
  return theme;
}

/**
 * 系统主题变化时（跟随系统才动）。
 *
 * WebView 的 prefers-color-scheme 在系统切换后可能落后几秒甚至一直是旧值，
 * 所以除了 change 事件，回到前台、页面重新可见时也重算一次。
 */
export function watchSystemTheme(onChange: (t: ResolvedTheme) => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
  media = window.matchMedia(MEDIA);
  const refresh = () => {
    if (current !== 'system') return;
    onChange(applyTheme('system'));
  };
  media.addEventListener('change', refresh);
  const onVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  document.addEventListener('visibilitychange', onVisible);

  let handle: { remove: () => void } | null = null;
  void CapApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive) refresh();
  }).then((h) => {
    handle = h;
  });

  return () => {
    media?.removeEventListener('change', refresh);
    document.removeEventListener('visibilitychange', onVisible);
    handle?.remove();
  };
}

/** 启动时尽早应用，避免先闪一下默认深色 */
export function initialTheme(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') {
      applyTheme(v);
      return v;
    }
  } catch {
    /* 忽略 */
  }
  applyTheme('system');
  return 'system';
}
