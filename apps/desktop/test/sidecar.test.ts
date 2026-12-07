import { describe, expect, it } from 'vitest';
import { normalizeTags, parseSidecar, serializeSidecar, sidecarPath, SIDECAR_SUFFIX } from '../src/lib/sidecar';

describe('随行标签文件（<书>.sumi.json）', () => {
  it('路径就是原文件路径加后缀，跨平台都不变', () => {
    expect(sidecarPath('/home/a/书.cbz')).toBe(`/home/a/书.cbz${SIDECAR_SUFFIX}`);
    expect(sidecarPath('C:\\漫画\\书.pdf')).toBe(`C:\\漫画\\书.pdf${SIDECAR_SUFFIX}`);
  });

  it('标签规整：去空白、去空项、忽略大小写去重且保留首次写法', () => {
    expect(normalizeTags([' 科幻 ', '', 'Sci-Fi', 'sci-fi', '   '])).toEqual(['科幻', 'Sci-Fi']);
    expect(normalizeTags(undefined)).toEqual([]);
    expect(normalizeTags('不是数组')).toEqual([]);
    expect(normalizeTags([1, 'a', null] as unknown[])).toEqual(['a']);
  });

  it('序列化后能原样读回', () => {
    const text = serializeSidecar(['科幻', '黑白'], new Date('2026-01-02T03:04:05Z'));
    const back = parseSidecar(text);
    expect(back?.tags).toEqual(['科幻', '黑白']);
    expect(JSON.parse(text)).toMatchObject({ schema: 1, tags: ['科幻', '黑白'], updatedAt: '2026-01-02T03:04:05.000Z' });
  });

  it('读回容错：BOM、裸数组、脏数据', () => {
    expect(parseSidecar('\uFEFF{"tags":["a"]}')?.tags).toEqual(['a']);
    expect(parseSidecar('["a","b"]')?.tags).toEqual(['a', 'b']);
    expect(parseSidecar('{"tags":[]}')?.tags).toEqual([]);
    for (const bad of ['', '   ', '{', 'null', '{"tags":123}', '"字符串"']) expect(parseSidecar(bad)).toBeNull();
  });
});
