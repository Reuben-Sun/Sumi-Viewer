/**
 * 共享词表与查词。桌面端 / 移动端各自实现语言存储（localStorage vs Preferences），
 * 但用的是同一份 `messages`，保证两端同一句话译得一致。
 */
export * from './core';
export * from './site';
export { zhHans } from './messages/zh-Hans';
export { en } from './messages/en';
export { ja } from './messages/ja';

import type { Lang, Params } from './core';
import { zhHans } from './messages/zh-Hans';
import { en } from './messages/en';
import { ja } from './messages/ja';

export type MessageKey = keyof typeof zhHans;

const TABLES: Record<Lang, Record<string, string>> = { 'zh-Hans': zhHans, en, ja };

/** `{name}` 占位替换（见 core.interpolate） */
export { interpolate } from './core';

/** 查词：指定语言 → 中文 → 键名本身 */
export function translate(lang: Lang, key: MessageKey | (string & {}), params?: Params): string {
  const text = TABLES[lang]?.[key] ?? TABLES['zh-Hans'][key] ?? key;
  return interpolateText(text, params);
}

import { interpolate as interpolateText } from './core';
