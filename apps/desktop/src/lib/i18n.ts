/**
 * 界面语言：简体中文（源语言）、英语、日语。默认跟随系统。
 *
 * 语言存在 localStorage（与主题一样按机器记，不随资料库走）。
 * 组件里用 `useT()` 拿到 `t`，语言切换会触发重渲染；非组件代码用 `t()`（读当前语言）。
 * 词表与查词来自 `@sumi/i18n`，与移动端共用，保证两端同一句话译得一致。
 */
import { useEffect, useState } from 'react';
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
const listeners = new Set<() => void>();

/** 当前系统的语言偏好列表（Electron 下 navigator.languages 即 Chromium 的系统语言） */
export function systemLanguages(): string[] {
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
let current: Lang = resolveLang(pref, systemLanguages());

export const i18n = {
  get pref(): LangPref {
    return pref;
  },
  get lang(): Lang {
    return current;
  },
  set(next: LangPref) {
    pref = next;
    current = resolveLang(pref, systemLanguages());
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      /* 存不了只在本次会话有效 */
    }
    applyGlobals();
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

function applyGlobals() {
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  // 共享阅读器包有自己的小词表，语言变化时同步过去
  setReaderLang(current);
}

applyGlobals();

/** 非组件代码用（读模块级当前语言） */
export function t(key: MessageKey, params?: Params): string {
  return translate(current, key, params);
}

/** 组件里用：语言切换时重渲染 */
export function useT(): { t: (key: MessageKey, params?: Params) => string; lang: Lang } {
  const [, force] = useState(0);
  useEffect(() => i18n.subscribe(() => force((x) => x + 1)), []);
  return { t: (key, params) => translate(current, key, params), lang: current };
}
