import { useEffect, useSyncExternalStore } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';

const KEY = 'sumi.theme';

function stored(): ThemeMode {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

let mode: ThemeMode = stored();
const listeners = new Set<() => void>();
const mq = window.matchMedia?.('(prefers-color-scheme: light)');

function resolved(): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  return mq?.matches ? 'light' : 'dark';
}

function apply() {
  document.documentElement.dataset.theme = resolved();
  // 原生控件（滚动条、下拉）跟随
  document.documentElement.style.colorScheme = resolved();
}

export const theme = {
  get mode() {
    return mode;
  },
  get resolved() {
    return resolved();
  },
  set(m: ThemeMode) {
    mode = m;
    localStorage.setItem(KEY, m);
    apply();
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

apply();
mq?.addEventListener('change', () => {
  if (mode === 'system') {
    apply();
    listeners.forEach((l) => l());
  }
});

/** 组件内使用当前主题模式 */
export function useTheme(): ThemeMode {
  const m = useSyncExternalStore(
    (l) => theme.subscribe(l),
    () => mode,
  );
  useEffect(() => {
    if (document.documentElement.dataset.theme !== resolved()) apply();
  }, [m]);
  return m;
}
