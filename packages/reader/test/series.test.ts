import { describe, expect, it } from 'vitest';
import { nextInSeries, seriesStem, type SeriesItem } from '../src/series';

const item = (id: string, path: string, extra: Partial<SeriesItem> = {}): SeriesItem => ({
  id,
  path,
  title: extra.title ?? path.split('/').pop()!.replace(/\.\w+$/, ''),
  pageCount: 10,
  ...extra,
});

describe('seriesStem', () => {
  it('去掉各种卷号写法后得到同一个套名', () => {
    const names = ['渲染之夜 第1卷.mcomic', '渲染之夜 第02卷.mcomic', '渲染之夜 第十卷.mcomic', '渲染之夜 Vol.3.mcomic', '渲染之夜_04.cbz'];
    expect(new Set(names.map(seriesStem))).toEqual(new Set(['渲染之夜']));
  });
  it('括号里的汉化组/版本说明不影响', () => {
    expect(seriesStem('海边的夏天 第1话 (某汉化组).mcomic')).toBe(seriesStem('海边的夏天 第2话 【修正版】.mcomic'));
  });
  it('不同作品不相等', () => {
    expect(seriesStem('海边的夏天 1.mcomic')).not.toBe(seriesStem('海边的冬天 1.mcomic'));
  });
});

describe('nextInSeries：系列元数据', () => {
  const a1 = item('a1', '/x/a1.mcomic', { series: '渲染之夜', volume: 1 });
  const a2 = item('a2', '/y/a2.mcomic', { series: '渲染之夜', volume: 2 });
  const a10 = item('a10', '/z/a10.mcomic', { series: '渲染之夜', volume: 10 });
  const other = item('o', '/x/o.mcomic', { series: '别的', volume: 2 });

  it('按卷号数值排序，而不是字符串（2 < 10）', () => {
    expect(nextInSeries([a10, other, a2, a1], a1)?.id).toBe('a2');
    expect(nextInSeries([a10, other, a2, a1], a2)?.id).toBe('a10');
  });
  it('最后一卷没有下一卷，也不会用文件名乱猜', () => {
    const sibling = item('s', '/z/a11.mcomic');
    expect(nextInSeries([a1, a2, a10, sibling], a10)).toBeNull();
  });
  it('系列名忽略大小写与首尾空格', () => {
    const b = item('b', '/q/b.mcomic', { series: ' 渲染之夜 ', volume: 3 });
    expect(nextInSeries([a1, a2, b], a2)?.id).toBe('b');
  });
  it('跳过缺失文件与空书', () => {
    const gone = item('g', '/g.mcomic', { series: '渲染之夜', volume: 2, missing: true });
    const empty = item('e', '/e.mcomic', { series: '渲染之夜', volume: 3, pageCount: 0 });
    expect(nextInSeries([a1, gone, empty, a10], a1)?.id).toBe('a10');
  });
  it('没有卷号的排在有卷号的之后，按标题自然排序', () => {
    const x = item('x', '/x1.mcomic', { series: '渲染之夜', title: '番外 2' });
    const y = item('y', '/x2.mcomic', { series: '渲染之夜', title: '番外 10' });
    expect(nextInSeries([a1, y, x, a10], a10)?.id).toBe('x');
    expect(nextInSeries([a1, y, x, a10], x)?.id).toBe('y');
  });
});

describe('nextInSeries：无元数据时按同文件夹文件名', () => {
  const v1 = item('v1', '/books/渲染之夜 第1卷.mcomic');
  const v2 = item('v2', '/books/渲染之夜 第2卷.mcomic');
  const v10 = item('v10', '/books/渲染之夜 第10卷.mcomic');
  const unrelated = item('u', '/books/黑白短篇集.mcomic');
  const elsewhere = item('e', '/other/渲染之夜 第3卷.mcomic');

  it('自然排序取下一本', () => {
    expect(nextInSeries([v10, unrelated, v2, v1], v1)?.id).toBe('v2');
    expect(nextInSeries([v10, unrelated, v2, v1], v2)?.id).toBe('v10');
  });
  it('只认同一文件夹', () => {
    expect(nextInSeries([v1, elsewhere], v1)).toBeNull();
  });
  it('不是一套的书没有下一卷', () => {
    expect(nextInSeries([v1, unrelated], unrelated)).toBeNull();
  });
  it('最后一本返回 null', () => {
    expect(nextInSeries([v1, v2, v10], v10)).toBeNull();
  });
});

describe('移动端分组路径（seriesPath 的产物形态）', () => {
  it('同一 SAF 文件夹的两卷能连上，不同文件夹的不会', () => {
    const a = item('a', 'Download/漫画/渲染之夜 第1卷.mcomic');
    const b = item('b', 'Download/漫画/渲染之夜 第2卷.mcomic');
    const c = item('c', 'Download/其他/渲染之夜 第3卷.mcomic');
    expect(nextInSeries([a, b, c], a)?.id).toBe('b');
    expect(nextInSeries([a, b, c], b)).toBeNull();
  });
  it('拿不到目录时（uri: 前缀各不相同）不互相连', () => {
    const a = item('a', 'uri:content://x/1/渲染之夜 第1卷.mcomic');
    const b = item('b', 'uri:content://x/2/渲染之夜 第2卷.mcomic');
    expect(nextInSeries([a, b], a)).toBeNull();
  });
});
