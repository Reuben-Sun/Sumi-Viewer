import { beforeAll, describe, expect, it } from 'vitest';
import { BlobReader, initCore, MemoryFile } from '@sumi/core';
import { ImageSource, SingleImageSource, detectKind, openBook, openImageList, stripExt } from '../src/sources';

/** 最小可解码 PNG（1×1 透明像素），用于验证 blob/尺寸链路 */
const PNG_1x1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49,
  0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
  0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function fakePng(w: number, h: number, seed: number): Uint8Array {
  const b = PNG_1x1.slice();
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  // 打散一点内容，便于区分不同文件
  b[b.length - 1] = seed & 0xff;
  return b;
}

beforeAll(async () => {
  await initCore();
});

describe('图片识别', () => {
  it('detectKind 依据文件头识别图片（与扩展名无关）', () => {
    expect(detectKind(PNG_1x1, 'x.png')).toBe('image');
    expect(detectKind(PNG_1x1, 'photo')).toBe('image'); // 无扩展名也能识别
    expect(detectKind(new TextEncoder().encode('%PDF-1.7'), 'a.bin')).toBe('pdf');
    expect(detectKind(new Uint8Array([0x4d, 0x43, 0x4f, 0x4d, 0x49, 0x43, 0, 1]), 'a.mcomic')).toBe('mcomic');
    expect(detectKind(new Uint8Array([0x50, 0x4b, 3, 4]), 'a.cbz')).toBe('cbz');
    expect(detectKind(new Uint8Array([1, 2, 3, 4]), 'readme.txt')).toBeNull();
  });

  it('stripExt 去掉图片扩展名', () => {
    expect(stripExt('/a/b/第1页.PNG')).toBe('第1页');
    expect(stripExt('x.webp')).toBe('x');
  });

  it('openBook 把单张图片当作一页的书', async () => {
    const f = new MemoryFile(fakePng(800, 1200, 1));
    const src = await openBook(f, '/books/封面.JPG');
    expect(src.kind).toBe('image');
    expect(src.title).toBe('封面');
    expect(src.pageCount).toBe(1);
    expect(src.pageIds).toEqual(['img:/books/封面.JPG']);
    const page = await src.loadPage(0);
    expect(page.width).toBe(800);
    expect(page.height).toBe(1200);
    expect(page.blob.type).toBe('image/png');
    expect(page.blob.size).toBe(fakePng(800, 1200, 1).length);
    expect(src.pageSize(0)).toEqual({ width: 800, height: 1200 });
    expect(await src.cover()).toBeTruthy();
    await src.close();
  });

  it('SingleImageSource 只读一次文件却能反复取页', async () => {
    let reads = 0;
    const f = new MemoryFile(fakePng(10, 20, 2));
    const orig = f.read.bind(f);
    f.read = async (o, l) => {
      reads++;
      return orig(o, l);
    };
    const src = new SingleImageSource(f, 'a.png');
    await src.loadPage(0);
    const n = reads;
    for (let i = 0; i < 5; i++) await src.loadPage(0);
    expect(reads).toBe(n);
    await src.close();
  });

  it('多张图片按自然顺序合并成一本', async () => {
    const files: Record<string, Uint8Array> = {
      '/p/第10页.png': fakePng(10, 10, 10),
      '/p/第2页.png': fakePng(20, 20, 2),
      '/p/第1页.png': fakePng(30, 30, 1),
    };
    const opened: string[] = [];
    const src = openImageList(Object.keys(files), async (p) => {
      opened.push(p);
      return new MemoryFile(files[p]);
    });
    expect(src.pageCount).toBe(3);
    // 自然排序：第1页 < 第2页 < 第10页
    expect(src.pageIds).toEqual(['img:/p/第1页.png', 'img:/p/第2页.png', 'img:/p/第10页.png']);
    // 懒加载：构造时不读文件
    expect(opened).toHaveLength(0);
    const p3 = await src.loadPage(2);
    expect(p3.width).toBe(10);
    expect(opened).toEqual(['/p/第10页.png']);
    // 每个文件读后即关闭（MemoryFile.close 幂等）
    await src.close();
  });

  it('GIF 等格式也能从文件头得到尺寸', async () => {
    const gif = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 33, 0xf9, 0x04, 0, 0, 0, 0, 0, 59,
    ]);
    const src = new ImageSource([{ id: 'g', name: 'g.gif', load: async () => gif }], 'g');
    const page = await src.loadPage(0);
    expect(page.blob.type).toBe('image/gif');
    expect(page.blob.size).toBe(gif.length);
    expect(page.width).toBe(1);
    expect(src.pageSize(0)).toEqual({ width: 1, height: 1 });
  });

  it('BlobReader 可直接供 openBook 使用（移动端文件对象）', async () => {
    const blob = new Blob([PNG_1x1 as BlobPart], { type: 'image/png' });
    const src = await openBook(new BlobReader(blob), 'shot.png');
    expect(src.kind).toBe('image');
    expect(src.pageCount).toBe(1);
    expect((await src.loadPage(0)).blob.size).toBe(PNG_1x1.length);
  });
});
