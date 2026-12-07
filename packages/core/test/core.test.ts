import { beforeAll, describe, expect, it } from 'vitest';
import { deflateSync } from 'fflate';
import {
  Archive,
  BLOCK_AREA_START,
  BlockType,
  ContainerCodec,
  Editor,
  MComicBuilder,
  MemoryFS,
  MemoryFile,
  PageFlag,
  ZipReader,
  ZipStoreWriter,
  decodeHeader,
  defaultMetadata,
  encodeBlock,
  initCore,
  naturalSort,
  probeImage,
  readBlock,
  readCover,
  setZstdCompressor,
  xxh3,
  zstdFrameLength,
  lz4DecompressBlock,
  decodeContainer,
} from '../src/index';
import { installNodeZstd } from '../src/node';

/** 生成一个合法的最小 PNG（带正确 IHDR 尺寸，内容不需可解码） */
function fakePng(w: number, h: number, seed: number, size = 200): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  for (let i = 24; i < size; i++) b[i] = (i * 31 + seed * 17) & 0xff;
  return b;
}

async function buildSample(n = 5, withCover = true) {
  const file = new MemoryFile();
  const b = await MComicBuilder.create(file);
  for (let i = 0; i < n; i++) await b.addPage({ bytes: fakePng(800 + i, 1200 + i, i) });
  await b.finish({
    meta: defaultMetadata({ title: '测试漫画', readingDirection: 'rtl' }),
    cover: withCover ? { bytes: fakePng(300, 450, 99, 64) } : null,
  });
  return file;
}

beforeAll(async () => {
  await initCore();
});

describe('xxh3', () => {
  it('matches the reference vector for empty input', () => {
    expect(xxh3(new Uint8Array(0))).toBe(0x2d06800538d394c2n);
  });
  it('is stable across chunking', () => {
    const d = new TextEncoder().encode('hello mcomic world');
    expect(xxh3(d)).toBe(xxh3(d.subarray(0, 5), d.subarray(5)));
  });
});

describe('codecs', () => {
  it('zstd round trip with padding (node zlib)', async () => {
    const ok = installNodeZstd();
    if (!ok) return;
    const raw = new TextEncoder().encode('abc'.repeat(1000));
    const blk = await encodeBlock(BlockType.Meta, raw, { ccodec: ContainerCodec.Zstd });
    expect(blk.header.ccodec).toBe(ContainerCodec.Zstd);
    expect(blk.bytes.length % 8).toBe(0);
    const f = new MemoryFile();
    await f.write(0, blk.bytes);
    const back = await readBlock(f, 0);
    expect(new TextDecoder().decode(back.raw)).toBe('abc'.repeat(1000));
    expect(zstdFrameLength(blk.bytes.subarray(40))).toBeLessThanOrEqual(blk.bytes.length - 40);
  });
  it('falls back to raw without compressor', async () => {
    setZstdCompressor(null);
    const blk = await encodeBlock(BlockType.Meta, new Uint8Array(100), { ccodec: ContainerCodec.Zstd });
    expect(blk.header.ccodec).toBe(ContainerCodec.Raw);
    installNodeZstd();
  });
  it('lz4 block decode', () => {
    // literals "abcd" + match offset 4 len 8 → "abcdabcdabcd"; final literal "xy"
    const src = new Uint8Array([0x44, 97, 98, 99, 100, 4, 0, 0x20, 120, 121]);
    const out = lz4DecompressBlock(src, 4 + 8 + 2);
    expect(new TextDecoder().decode(out)).toBe('abcdabcdabcdxy');
    expect(decodeContainer(ContainerCodec.Lz4, new Uint8Array([...src, 0, 0, 0]), 14).length).toBe(14);
  });
});

describe('archive', () => {
  it('pack → open round trip', async () => {
    const f = await buildSample(5);
    const a = await Archive.open(f);
    expect(a.pageCount).toBe(5);
    expect(a.meta.title).toBe('测试漫画');
    expect(a.meta.readingDirection).toBe('rtl');
    expect(a.meta.pageCount).toBe(5);
    expect(a.pages[2].width).toBe(802);
    expect(a.pages[2].height).toBe(1202);
    expect(a.pages[0].dataOff).toBe(BLOCK_AREA_START);
    const p3 = await a.pageBytes(3);
    expect(p3.bytes).toEqual(fakePng(803, 1203, 3));
    expect(p3.mime).toBe('image/png');
    const c = await a.cover();
    expect(probeImage(c!.bytes).width).toBe(300);
    const r = await a.verify('full');
    expect(r.ok).toBe(true);
    expect(a.stats().garbageBytes).toBe(0);
  });

  it('zero pages', async () => {
    const f = new MemoryFile();
    const b = await MComicBuilder.create(f);
    await b.finish({ meta: defaultMetadata({ title: 'empty' }) });
    const a = await Archive.open(f);
    expect(a.pageCount).toBe(0);
    expect(await a.cover()).toBeNull();
  });

  it('cover falls back to page 0', async () => {
    const f = await buildSample(3, false);
    const c = await readCover(f);
    expect(probeImage(c!.bytes).width).toBe(800);
  });

  it('isolates a damaged page', async () => {
    const f = await buildSample(4);
    const a0 = await Archive.open(f);
    const e = a0.pages[1];
    await f.write(e.dataOff + 60, new Uint8Array([0xde, 0xad]));
    const a = await Archive.open(f);
    await expect(a.pageBytes(1)).rejects.toThrow(/checksum/);
    expect((await a.pageBytes(2)).bytes.length).toBeGreaterThan(0);
    const r = await a.verify('blocks');
    expect(r.badPages).toEqual([1]);
  });

  it('rejects non-mcomic', async () => {
    const f = new MemoryFile(new Uint8Array(1024).fill(7));
    await expect(Archive.open(f)).rejects.toThrow(/BAD_MAGIC/);
  });

  it('dedup shares blocks', async () => {
    const f = new MemoryFile();
    const b = await MComicBuilder.create(f, { dedup: true });
    const img = fakePng(10, 10, 1);
    await b.addPage({ bytes: img });
    await b.addPage({ bytes: img });
    await b.finish({ meta: defaultMetadata() });
    const a = await Archive.open(f);
    expect(a.pages[0].dataOff).toBe(a.pages[1].dataOff);
    expect(a.pages[1].flags & PageFlag.Dedup).toBeTruthy();
    expect(a.pages[0].pageId).not.toBe(a.pages[1].pageId);
    expect((await a.verify('full')).ok).toBe(true);
  });
});

describe('editor', () => {
  async function openEditor(n = 6) {
    const fs = new MemoryFS();
    fs.files.set('/a.mcomic', await buildSample(n));
    return { fs, ed: await Editor.open(fs, '/a.mcomic') };
  }

  it('reorder + delete + fast save only rewrites directory', async () => {
    const { fs, ed } = await openEditor(6);
    const ids = ed.pages.map((p) => p.pageId);
    const sizeBefore = await fs.files.get('/a.mcomic')!.size();
    ed.move([4, 5], 0);
    ed.remove([2]);
    expect(ed.dirty).toBe(true);
    const rep = await ed.saveFast();
    expect(rep.newPages).toBe(0);
    expect(rep.bytesAppended).toBeLessThan(2000);
    expect(ed.dirty).toBe(false);
    const a = await Archive.open(fs.files.get('/a.mcomic')!);
    expect(a.pages.map((p) => p.pageId)).toEqual([ids[4], ids[5], ids[1], ids[2], ids[3]]);
    expect(a.header.seq).toBe(2n);
    expect(a.activeSlot).toBe(1);
    expect((await fs.files.get('/a.mcomic')!.size()) - sizeBefore).toBe(rep.bytesAppended);
    expect((await a.verify('full')).ok).toBe(true);
  });

  it('undo / redo in memory', async () => {
    const { ed } = await openEditor(3);
    const ids = ed.pages.map((p) => p.pageId);
    ed.movePage(0, 2);
    expect(ed.pages.map((p) => p.pageId)).toEqual([ids[1], ids[2], ids[0]]);
    ed.undo();
    expect(ed.pages.map((p) => p.pageId)).toEqual(ids);
    expect(ed.dirty).toBe(false);
    ed.redo();
    expect(ed.pages[2].pageId).toBe(ids[0]);
  });

  it('insert, replace, cover, meta then save and reopen', async () => {
    const { fs, ed } = await openEditor(2);
    ed.insert(1, [{ bytes: fakePng(640, 960, 7) }]);
    const keepId = ed.pages[0].pageId;
    ed.replace(0, { bytes: fakePng(111, 222, 8) });
    ed.setCover({ bytes: fakePng(50, 70, 9, 64) }, ed.pages[1].pageId);
    ed.setMeta({ title: '新标题', author: ['作者A'] });
    const rep = await ed.saveFast();
    expect(rep.newPages).toBe(2);
    const a = await Archive.open(fs.files.get('/a.mcomic')!);
    expect(a.pageCount).toBe(3);
    expect(a.pages[0].pageId).toBe(keepId);
    expect(a.pages[0].width).toBe(111);
    expect(a.pages[1].width).toBe(640);
    expect(a.pages[1].flags & PageFlag.CoverSource).toBeTruthy();
    expect(a.meta.title).toBe('新标题');
    expect(probeImage((await a.cover())!.bytes).width).toBe(50);
    // 再次保存不重复写新页
    ed.setMeta({ title: 'x' });
    const rep2 = await ed.saveFast();
    expect(rep2.newPages).toBe(0);
  });

  it('crash during header write keeps previous version', async () => {
    const { fs, ed } = await openEditor(4);
    const f = fs.files.get('/a.mcomic')!;
    ed.remove([0]);
    f.onWrite = (off, data) => {
      if (off === 0x80) {
        // 撕裂写：只写入一半 header 后崩溃
        f.onWrite = undefined;
        void f.write(off, data.subarray(0, 64));
        throw new Error('power loss');
      }
    };
    await expect(ed.saveFast()).rejects.toThrow('power loss');
    const a = await Archive.open(f);
    expect(a.pageCount).toBe(4);
    expect(a.header.seq).toBe(1n);
  });

  it('crash before header write leaves orphan blocks only', async () => {
    const { fs, ed } = await openEditor(3);
    const f = fs.files.get('/a.mcomic')!;
    ed.insert(0, [{ bytes: fakePng(9, 9, 9) }]);
    let n = 0;
    f.onWrite = () => {
      if (++n === 3) throw new Error('kill');
    };
    await expect(ed.saveFast()).rejects.toThrow('kill');
    f.onWrite = undefined;
    const a = await Archive.open(f);
    expect(a.pageCount).toBe(3);
    expect(a.stats().garbageBytes).toBeGreaterThan(0);
  });

  it('falls back to older slot when newest table is corrupt', async () => {
    const { fs, ed } = await openEditor(3);
    ed.remove([0]);
    await ed.saveFast();
    const f = fs.files.get('/a.mcomic')!;
    const a = await Archive.open(f);
    await f.write(a.header.tableOff + 44, new Uint8Array([1, 2, 3, 4]));
    const b = await Archive.open(f);
    expect(b.pageCount).toBe(3);
    expect(b.warnings.join()).toMatch(/fell back/);
  });

  it('undoLastSave', async () => {
    const { fs, ed } = await openEditor(3);
    ed.remove([0, 1]);
    await ed.saveFast();
    expect(ed.pages.length).toBe(1);
    expect(await ed.undoLastSave()).toBe(true);
    expect(ed.pages.length).toBe(3);
    const a = await Archive.open(fs.files.get('/a.mcomic')!);
    expect(a.pageCount).toBe(3);
    expect(a.header.seq).toBe(3n);
    // 之后的保存仍正确
    ed.remove([2]);
    await ed.saveFast();
    expect((await Archive.open(fs.files.get('/a.mcomic')!)).pageCount).toBe(2);
  });

  it('compact reclaims garbage and preserves content', async () => {
    const { fs, ed } = await openEditor(6);
    const ids = ed.pages.map((p) => p.pageId);
    ed.remove([0, 1, 2]);
    await ed.saveFast();
    const st = ed.stats()!;
    expect(st.garbageBytes).toBeGreaterThan(0);
    const rep = await ed.compact();
    expect(rep.reclaimed).toBeGreaterThan(0);
    expect([...fs.files.keys()]).toEqual(['/a.mcomic']);
    const a = await Archive.open(fs.files.get('/a.mcomic')!);
    expect(a.pages.map((p) => p.pageId)).toEqual(ids.slice(3));
    expect(a.stats().garbageBytes).toBe(0);
    expect((await a.verify('full')).ok).toBe(true);
    expect(probeImage((await a.cover())!.bytes).width).toBe(300);
  });

  it('new editor → saveAs', async () => {
    const fs = new MemoryFS();
    const ed = Editor.create({ title: 'New' }, fs);
    ed.insert(0, [{ bytes: fakePng(1, 2, 1) }, { bytes: fakePng(3, 4, 2) }]);
    await ed.saveAs('/n.mcomic');
    const a = await Archive.open(fs.files.get('/n.mcomic')!);
    expect(a.pageCount).toBe(2);
    expect(a.meta.title).toBe('New');
    ed.movePage(1, 0);
    await ed.saveFast();
    expect((await Archive.open(fs.files.get('/n.mcomic')!)).pages[0].height).toBe(4);
  });

  it('header decode rejects tampered slot', async () => {
    const f = await buildSample(1);
    const buf = await f.read(0, 128);
    expect(decodeHeader(buf).status).toBe('ok');
    buf[90] ^= 1;
    expect(decodeHeader(buf).status).toBe('bad_hash');
  });
});

describe('utils', () => {
  it('natural sort', () => {
    const s = naturalSort(['第10页.png', '第2页.png', '第1页.png', 'a11', 'a2', '第１２页'], (x) => x);
    expect(s).toEqual(['a2', 'a11', '第1页.png', '第2页.png', '第10页.png', '第１２页']);
  });

  it('zip write/read round trip (store + deflate)', async () => {
    const f = new MemoryFile();
    const w = new ZipStoreWriter(f);
    await w.add('001.png', fakePng(5, 6, 1));
    await w.add('子目录/002.png', fakePng(7, 8, 2));
    await w.finish();
    const z = await ZipReader.open(f);
    expect(z.entries.map((e) => e.name)).toEqual(['001.png', '子目录/002.png']);
    expect(await z.read(z.entries[1])).toEqual(fakePng(7, 8, 2));

    // 手工构造一个 deflate 成员
    const data = new TextEncoder().encode('hello '.repeat(100));
    const comp = deflateSync(data);
    const m = new MemoryFile();
    const name = new TextEncoder().encode('t.txt');
    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lh.set(name, 30);
    await m.write(0, lh);
    await m.write(lh.length, comp);
    const cdOff = lh.length + comp.length;
    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    ch.set(name, 46);
    await m.write(cdOff, ch);
    const e = new Uint8Array(22);
    const ev = new DataView(e.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, ch.length, true);
    ev.setUint32(16, cdOff, true);
    await m.write(cdOff + ch.length, e);
    const z2 = await ZipReader.open(m);
    expect(new TextDecoder().decode(await z2.read(z2.entries[0]))).toBe('hello '.repeat(100));
  });

  it('probe image dims', () => {
    expect(probeImage(fakePng(123, 456, 0))).toMatchObject({ kind: 'png', width: 123, height: 456 });
  });
});
