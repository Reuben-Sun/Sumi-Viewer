import { describe, expect, it } from 'vitest';
import { detectLang, interpolate, normalizeTag, resolveLang, translate } from '../src/lib/i18n';

describe('detectLang', () => {
  it('简体中文系 → zh-Hans', () => {
    for (const t of ['zh', 'zh-CN', 'zh-Hans', 'zh-Hans-CN', 'zh-SG', 'zh-MY']) expect(detectLang(t)).toBe('zh-Hans');
  });
  it('日文 → ja', () => {
    for (const t of ['ja', 'ja-JP', 'JA-jp']) expect(detectLang(t)).toBe('ja');
  });
  it('繁体中文目前没有译文 → en（比给简体更合适）', () => {
    expect(detectLang('zh-Hant-TW')).toBe('en');
  });
  it('其他语言 → en', () => {
    for (const t of ['en', 'en-US', 'de-DE', 'fr', 'ko-KR', 'ru-RU']) expect(detectLang(t)).toBe('en');
  });
  it('空值/异常值不崩，回退 en', () => {
    for (const t of ['', undefined, null, 'x', 'zh-Hant']) expect(detectLang(t as string)).toBe('en');
  });
});

describe('resolveLang', () => {
  it('显式选择优先于系统', () => {
    expect(resolveLang('ja', ['zh-CN'])).toBe('ja');
    expect(resolveLang('zh-Hans', ['ja-JP'])).toBe('zh-Hans');
    expect(resolveLang('en', ['zh-Hans'])).toBe('en');
  });
  it('system 取系统语言列表里第一个能识别的', () => {
    expect(resolveLang('system', ['de-DE', 'ja-JP', 'zh-CN'])).toBe('ja');
    expect(resolveLang('system', ['fr-FR', 'zh-TW'])).toBe('en');
  });
  it('系统语言为空 → en', () => {
    expect(resolveLang('system', [])).toBe('en');
    expect(resolveLang('system', [''])).toBe('en');
  });
});

describe('normalizeTag', () => {
  it('BCP-47 主标签小写、地区大写', () => {
    expect(normalizeTag('ZH-hans-cn')).toBe('zh-Hans-CN');
    expect(normalizeTag('ja')).toBe('ja');
    expect(normalizeTag('en_US')).toBe('en-US');
  });
});

describe('interpolate', () => {
  it('按名字替换', () => {
    expect(interpolate('已导入 {n} 页', { n: 3 })).toBe('已导入 3 页');
    expect(interpolate('{a} / {b}', { a: 'x', b: 2 })).toBe('x / 2');
  });
  it('缺少的参数原样保留，不写 undefined', () => {
    expect(interpolate('{a} {b}', { a: 1 })).toBe('1 {b}');
  });
  it('重复占位符全部替换', () => {
    expect(interpolate('{n}+{n}', { n: 7 })).toBe('7+7');
  });
  it('没有占位符时原样返回', () => {
    expect(interpolate('纯文本', { a: 1 })).toBe('纯文本');
  });
});

describe('translate', () => {
  it('三种语言都取到对应文案', () => {
    expect(translate('zh-Hans', 'lib.all')).toBe('全部');
    expect(translate('en', 'lib.all')).toBe('All');
    expect(translate('ja', 'lib.all')).toBe('すべて');
  });
  it('带参数', () => {
    expect(translate('en', 'lib.pageCount', { n: 12 })).toBe('12 pages');
    expect(translate('ja', 'lib.pageCount', { n: 1 })).toBe('1 ページ');
    expect(translate('zh-Hans', 'lib.pageCount', { n: 12 })).toBe('12 页');
  });
  it('缺键时回退到中文，再没有就返回键名', () => {
    const t = translate as (l: string, k: string, p?: Record<string, unknown>) => string;
    expect(t('en', 'lib.all')).toBe('All');
    expect(t('en', 'no.such.key')).toBe('no.such.key');
  });
});

describe('字典完整性', () => {
  it('三种语言的键完全一致', async () => {
    const { zhHans } = await import('../src/lib/messages/zh-Hans');
    const { en } = await import('../src/lib/messages/en');
    const { ja } = await import('../src/lib/messages/ja');
    const keys = Object.keys(zhHans).sort();
    expect(Object.keys(en).sort()).toEqual(keys);
    expect(Object.keys(ja).sort()).toEqual(keys);
  });

  it('译文非空，且占位符与源语言一致', async () => {
    const { zhHans } = await import('../src/lib/messages/zh-Hans');
    const { en } = await import('../src/lib/messages/en');
    const { ja } = await import('../src/lib/messages/ja');
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    const problems: string[] = [];
    for (const key of Object.keys(zhHans) as (keyof typeof zhHans)[]) {
      const zh = zhHans[key];
      for (const [name, table] of [['en', en], ['ja', ja]] as const) {
        const v = table[key];
        if (!v?.trim()) problems.push(`${name}: ${key} 为空`);
        else if (slots(v) !== slots(zh)) problems.push(`${name}: ${key} 占位符 ${slots(v)} ≠ ${slots(zh)}`);
        else if (name === 'en' && /[\u4e00-\u9fff]/.test(v)) problems.push(`${name}: ${key} 含中文「${v}」`);
        // 日语里本就通用的英文缩写（OK / JSON / WebP / 数字比例）不算漏翻
        else if (
          name === 'ja' &&
          !/[\u3040-\u30ff\u4e00-\u9fff]/.test(v) &&
          v === en[key] &&
          // 去掉占位符与产品名后还有真词的，才算没翻
          v.replace(/\{\w+\}/g, '').replace(/Sumi Viewer/g, '').replace(/^OK$/, '').search(/[A-Za-z]{2,}/) >= 0
        )
          problems.push(`${name}: ${key} 与英文相同，疑似漏翻「${v}」`);
      }
    }
    expect(problems).toEqual([]);
  });
});
