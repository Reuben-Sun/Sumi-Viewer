/**
 * 界面语言：简体中文（默认源语言）、英语、日语。
 *
 * 语言存在 localStorage（与主题一样按机器记，不随资料库走），默认"跟随系统"。
 * 组件里用 `useT()` 拿到 `t`，语言切换会触发重渲染；非组件代码用 `t()`（读当前语言）。
 *
 * 文案键集中放在 `messages/`：`zh-Hans.ts` 是源，`en.ts` / `ja.ts` 必须覆盖同一批键
 * （缺键在测试里会失败，运行时回退到中文）。
 */
import { useEffect, useState } from 'react';

export type Lang = 'zh-Hans' | 'en' | 'ja';
/** 用户选择：具体语言，或跟随系统 */
export type LangPref = Lang | 'system';

export const LANGS: Lang[] = ['zh-Hans', 'en', 'ja'];
export const LANG_NAMES: Record<Lang, string> = { 'zh-Hans': '简体中文', en: 'English', ja: '日本語' };

const KEY = 'sumi.lang';
const listeners = new Set<() => void>();

/** BCP-47 规范化：主语言小写、4 字母脚本首字母大写、地区大写（zh-hans-cn → zh-Hans-CN） */
export function normalizeTag(tag: string): string {
  const parts = tag.replace(/_/g, '-').split('-').filter(Boolean);
  if (!parts.length) return '';
  return parts
    .map((p, i) => {
      if (i === 0) return p.toLowerCase();
      if (p.length === 4) return p[0].toUpperCase() + p.slice(1).toLowerCase();
      if (p.length === 2 || (p.length === 3 && /^\d+$/.test(p))) return p.toUpperCase();
      return p.toLowerCase();
    })
    .join('-');
}

/** 单个 BCP-47 标签 → 支持的界面语言 */
export function detectLang(tag: string | null | undefined): Lang {
  const t = normalizeTag(String(tag ?? ''));
  if (!t) return 'en';
  const [base, ...rest] = t.split('-');
  if (base === 'zh') {
    // 只有简体有译文；繁体讲英语比讲简体更不容易误解
    if (rest[0] === 'Hant' || rest.includes('TW') || rest.includes('HK') || rest.includes('MO')) return 'en';
    return 'zh-Hans';
  }
  if (base === 'ja') return 'ja';
  return 'en';
}

/** 选择 + 系统语言列表 → 实际界面语言 */
export function resolveLang(pref: LangPref, systemTags: string[]): Lang {
  if (pref !== 'system') return pref;
  // 按系统语言优先级找第一个有译文的；都没有就用英语
  for (const tag of systemTags) {
    const t = normalizeTag(tag);
    if (!t) continue;
    const base = t.split('-')[0];
    if (base === 'zh' || base === 'ja') return detectLang(t);
  }
  return 'en';
}

/** 当前系统的语言偏好列表（Electron 下 navigator.languages 即 Chromium 的系统语言） */
export function systemLanguages(): string[] {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const list = nav?.languages?.length ? [...nav.languages] : nav?.language ? [nav.language] : [];
  return list;
}

function stored(): LangPref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'zh-Hans' || v === 'en' || v === 'ja' ? v : 'system';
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
    if (typeof document !== 'undefined') document.documentElement.lang = current;
// 共享阅读器包有自己的词表，语言变化时同步过去
setReaderLang(current);
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

if (typeof document !== 'undefined') document.documentElement.lang = current;
// 共享阅读器包有自己的词表，语言变化时同步过去
setReaderLang(current);

// ───────────── 翻译 ─────────────

import { setReaderLang } from '@sumi/reader';
import { zhHans } from './messages/zh-Hans';
import { en } from './messages/en';
import { ja } from './messages/ja';

export type MessageKey = keyof typeof zhHans;
export type Params = Record<string, string | number>;

const TABLES: Record<Lang, Record<string, string>> = { 'zh-Hans': zhHans, en, ja };

/** `{name}` 占位替换；缺失的参数原样保留，避免把 undefined 写进界面 */
export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** 查词：当前语言 → 中文 → 键名本身 */
export function translate(lang: Lang, key: string, params?: Params): string {
  const text = TABLES[lang]?.[key] ?? TABLES['zh-Hans'][key] ?? key;
  return interpolate(text, params);
}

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
