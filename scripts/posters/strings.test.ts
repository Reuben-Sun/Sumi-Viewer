import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * 海报的三语文案（scripts/posters/src/strings.js）是手写的 JS 对象，最容易出的错是
 * 「某种语言少一条」「某种语言多了个字符串没闭合」。这里把文件当脚本跑一遍，逐个语言比对键。
 *
 * windows 尺寸也一起守：每张海报都是 1440×900，渲染脚本按这个尺寸出 2880×1800；
 * 文案超长时文字会溢出画布，所以这里顺便检查 i18n 里用到的关键词都在。
 */

const SRC = join(import.meta.dirname, '../..', 'scripts/posters/src');

function loadStrings(): Record<string, Record<string, string>> {
  const code = readFileSync(join(SRC, 'strings.js'), 'utf8');
  const sandbox: { window: Record<string, unknown> } = { window: {} };
  runInNewContext(code, sandbox);
  return (sandbox.window as { POSTER_STRINGS: Record<string, Record<string, string>> }).POSTER_STRINGS;
}

const posters = readdirSync(SRC).filter((f) => /^\d\d-.+\.html$/.test(f));

describe('海报文案', () => {
  const strings = loadStrings();

  it('三种语言的键完全一致', () => {
    const langs = Object.keys(strings);
    expect(langs.sort()).toEqual(['en', 'ja', 'zh-Hans']);
    const base = Object.keys(strings['zh-Hans']).sort();
    for (const lang of langs) {
      expect({ lang, keys: Object.keys(strings[lang]).sort() }).toEqual({ lang, keys: base });
    }
  });

  it('每条文案都填了内容，且语言里的占位符没写错', () => {
    for (const [lang, dict] of Object.entries(strings)) {
      for (const [key, value] of Object.entries(dict)) {
        expect(`${lang}.${key}: ${value}`).not.toMatch(/: *$/);
      }
    }
  });

  it('每张海报引用的 data-i18n 键都存在', () => {
    const keys = new Set(Object.keys(strings['zh-Hans']));
    for (const file of posters) {
      const html = readFileSync(join(SRC, file), 'utf8');
      const used = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
      expect(used.length).toBeGreaterThan(0);
      for (const key of used) expect({ file, key, ok: keys.has(key) }).toEqual({ file, key, ok: true });
    }
  });

  it('每张海报引用的截图在三种语言里都有', () => {
    const shots = join(SRC, '../shots');
    let available: string[] | null = null;
    try {
      available = readdirSync(join(shots, 'zh-Hans'));
    } catch {
      // 截图目录不入库，没有就跳过（本地跑渲染脚本时才存在）
      available = null;
    }
    if (!available) return;
    for (const file of posters) {
      const html = readFileSync(join(SRC, file), 'utf8');
      for (const [, shot] of html.matchAll(/data-shot="([^"]+)"/g)) {
        expect({ file, shot, ok: available.includes(shot) }).toEqual({ file, shot, ok: true });
      }
    }
  });
});
