import { describe, expect, it } from 'vitest';
import { SUGGEST_LIMIT, mergeTagPool, parseTagInput, rememberTags, tagSuggestions } from '../src/lib/tags';

describe('标签记忆', () => {
  it('新用的排前面', () => {
    expect(rememberTags(['a', 'b'], ['c'])).toEqual(['c', 'a', 'b']);
  });

  it('重复的移到最前，不产生第二条', () => {
    expect(rememberTags(['a', 'b', 'c'], ['b'])).toEqual(['b', 'a', 'c']);
  });

  it('大小写不敏感去重（保留最新写法）', () => {
    expect(rememberTags(['Manga'], ['manga'])).toEqual(['manga']);
  });

  it('空白与空串被忽略', () => {
    expect(rememberTags(['a'], ['  ', '', ' b '])).toEqual(['b', 'a']);
  });

  it('数量有上限，不会无限涨', () => {
    const known = Array.from({ length: 320 }, (_, i) => `t${i}`);
    expect(rememberTags(known, ['new']).length).toBe(300);
    expect(rememberTags(known, ['new'])[0]).toBe('new');
  });

  it('不改动传入的数组', () => {
    const known = ['a'];
    rememberTags(known, ['b']);
    expect(known).toEqual(['a']);
  });
});

describe('标签建议', () => {
  const known = ['漫画', '漢化', '線稿', 'manga', 'Manga Extra'];

  it('空输入给最近用的几个', () => {
    expect(tagSuggestions(known, '', [], 2)).toEqual(['漫画', '漢化']);
  });

  it('前缀匹配优先于包含匹配', () => {
    const r = tagSuggestions(['abc', 'xab', 'ab'], 'ab', []);
    expect(r).toEqual(['ab', 'abc', 'xab']);
  });

  it('已在本条上的标签不再建议', () => {
    expect(tagSuggestions(known, '漫', ['漫画'])).toEqual([]);
  });

  it('大小写不敏感匹配', () => {
    expect(tagSuggestions(known, 'MANGA', [])).toEqual(['manga', 'Manga Extra']);
  });

  it('没有匹配时返回空数组', () => {
    expect(tagSuggestions(known, 'zzz', [])).toEqual([]);
  });

  it('遵守条数上限', () => {
    expect(tagSuggestions(Array.from({ length: 20 }, (_, i) => `t${i}`), 't', [], 3)).toHaveLength(3);
  });
});

describe('输入解析', () => {
  it('中英文逗号与换行都能拆', () => {
    expect(parseTagInput('a, b，c\nd')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('去重并去空白', () => {
    expect(parseTagInput(' a , a ,  ')).toEqual(['a']);
  });

  it('空输入得到空数组', () => {
    expect(parseTagInput('   ')).toEqual([]);
  });
});

describe('首次迁移合并', () => {
  it('把书上现有的标签并进记忆，且不重复', () => {
    const r = mergeTagPool(['漫画'], ['漫画', '漢化']);
    expect(new Set(r)).toEqual(new Set(['漫画', '漢化']));
    expect(r.length).toBe(2);
  });
});

describe('建议数量', () => {
  const known = Array.from({ length: 40 }, (_, i) => `标签${i}`);
  it('空输入时给出 16 个最近用过的', () => {
    expect(tagSuggestions(known, '', [])).toEqual(known.slice(0, 16));
    expect(SUGGEST_LIMIT).toBe(16);
  });
  it('已有的标签不占名额', () => {
    const got = tagSuggestions(known, '', ['标签0', '标签1']);
    expect(got).toHaveLength(16);
    expect(got[0]).toBe('标签2');
  });
  it('输入匹配时同样最多 16 个', () => {
    expect(tagSuggestions(known, '标签', [])).toHaveLength(16);
  });
});
