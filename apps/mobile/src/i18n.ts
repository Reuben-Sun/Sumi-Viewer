/**
 * 移动端界面语言：简体中文（源语言）、英语、日语，默认跟随系统。
 *
 * 词表与桌面端共用 `@sumi/i18n`；偏好存在 localStorage（安卓 WebView 里与 Capacitor 的
 * Preferences 等价，重启保留）。
 */
import { useSyncExternalStore } from 'react';
import { setReaderLang } from '@sumi/reader';
import {
  isLangPref,
  resolveLang,
  translate,
  type Lang,
  type LangPref,
  type MessageKey,
  type Params,
} from '@sumi/i18n';

export type { Lang, LangPref, MessageKey, Params };
export { LANGS, LANG_NAMES } from '@sumi/i18n';

const KEY = 'sumi.lang';

function systemLanguages(): string[] {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return nav?.languages?.length ? [...nav.languages] : nav?.language ? [nav.language] : [];
}

function stored(): LangPref {
  try {
    const v = localStorage.getItem(KEY);
    return isLangPref(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

let pref: LangPref = stored();
let lang: Lang = resolveLang(pref, systemLanguages());
const listeners = new Set<() => void>();

function apply() {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  setReaderLang(lang);
}
apply();

export const i18n = {
  get pref(): LangPref {
    return pref;
  },
  get lang(): Lang {
    return lang;
  },
  set(next: LangPref) {
    pref = next;
    lang = resolveLang(pref, systemLanguages());
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      /* 存不了只在本次会话有效 */
    }
    apply();
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  getSnapshot: () => lang,
};

export function t(key: MessageKey, params?: Params): string {
  return translate(lang, key, params);
}

/** 组件里用：语言切换时重渲染 */
export function useT(): { t: (key: MessageKey, params?: Params) => string; lang: Lang } {
  const current = useSyncExternalStore(i18n.subscribe, i18n.getSnapshot);
  return { t: (key, params) => translate(current, key, params), lang: current };
}
