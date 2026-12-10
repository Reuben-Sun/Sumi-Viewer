/**
 * 界面语言的核心逻辑：语言标签规范化、系统语言 → 支持语言、插值、查词。
 *
 * 这里只有纯函数，没有 React 与浏览器存储 —— 桌面端和移动端各自管自己的偏好存储，
 * 共用同一份词表（`messages/`），这样两端的同一句话永远译得一致。
 */

export type Lang = 'zh-Hans' | 'en' | 'ja';
/** 用户选择：具体语言，或跟随系统 */
export type LangPref = Lang | 'system';

export const LANGS: Lang[] = ['zh-Hans', 'en', 'ja'];
/** 语言名用它自己的语言写，下拉里一眼能认出来，不跟着界面语言变 */
export const LANG_NAMES: Record<Lang, string> = { 'zh-Hans': '简体中文', en: 'English', ja: '日本語' };

export type Params = Record<string, string | number>;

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
export function resolveLang(pref: LangPref, systemTags: readonly string[]): Lang {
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

/** `{name}` 占位替换；缺失的参数原样保留，避免把 undefined 写进界面 */
export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

export function isLangPref(v: unknown): v is LangPref {
  return v === 'system' || v === 'zh-Hans' || v === 'en' || v === 'ja';
}
