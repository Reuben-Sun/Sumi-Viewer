import { readdir, readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import {
  Archive,
  Editor,
  IMAGE_EXT,
  MComicBuilder,
  ZipReader,
  defaultMetadata,
  initCore,
  isImageFileName,
  isStorableKind,
  naturalCompare,
  probeImage,
  type ReadingDirection,
} from '@sumi/core';
import { NodeFile, installNodeZstd, nodeFS } from '@sumi/core/node';

const HELP = `mcomic — MCOMIC 容器命令行工具

用法:
  mcomic info <file>                              显示头部/元数据/目录摘要
  mcomic verify <file> [--level header|table|blocks|full]
  mcomic pack <dir|cbz> -o <out.mcomic> [--title T] [--author A] [--rtl] [--no-dedup]
  mcomic unpack <file> -o <dir>
  mcomic compact <file> [-o out]
  mcomic edit <file> [--remove N]... [--move FROM TO]... [--set-cover N] [--title T] [--rtl|--ltr] [--undo-save] --save
  页码均为 1 起始。pack 保留原图（webp/png/jpeg/avif/jxl），不做转码。`;

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const opts: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('-')) {
      const k = a.replace(/^-+/, '');
      const arity = k === 'move' ? 2 : ['o', 'out', 'title', 'author', 'level', 'remove', 'set-cover', 'series'].includes(k) ? 1 : 0;
      const vals = argv.slice(i + 1, i + 1 + arity);
      i += arity;
      (opts[k] ??= []).push(...(arity ? vals : ['1']));
    } else pos.push(a);
  }
  return { pos, opts, one: (k: string) => opts[k]?.[opts[k].length - 1] };
}

async function openArchive(path: string) {
  const f = await NodeFile.open(path, 'r');
  return { f, a: await Archive.open(f) };
}

async function cmdInfo(path: string) {
  const { f, a } = await openArchive(path);
  const h = a.header;
  const s = a.stats();
  console.log(`文件:      ${path}`);
  console.log(`版本:      v${h.version}  seq=${h.seq}  活动槽=${a.activeSlot === 0 ? 'A' : 'B'}  flags=0x${h.flags.toString(16)}`);
  console.log(`槽状态:    A=${a.slots[0].status}${a.slots[0].header ? `(seq ${a.slots[0].header.seq})` : ''}  B=${a.slots[1].status}${a.slots[1].header ? `(seq ${a.slots[1].header.seq})` : ''}`);
  console.log(`标题:      ${a.meta.title || '(无)'}`);
  console.log(`作者:      ${a.meta.author.join(', ') || '(无)'}`);
  if (a.meta.tags?.length) console.log(`标签:      ${a.meta.tags.join(', ')}`);
  if (a.meta.series) console.log(`系列:      ${a.meta.series} ${a.meta.volume ?? ''}`);
  console.log(`阅读方向:  ${a.meta.readingDirection}`);
  console.log(`页数:      ${a.pageCount}`);
  console.log(`封面:      ${a.hasInlineCover ? `内联 ${fmtBytes(h.coverLen)}` : '回落页 0'}`);
  console.log(`大小:      物理 ${fmtBytes(s.physicalSize)}  可达 ${fmtBytes(s.reachableBytes)}  可整理 ${fmtBytes(s.garbageBytes)} (${(s.garbageRatio * 100).toFixed(1)}%)`);
  const codecs = new Map<string, number>();
  for (const p of a.pages) codecs.set(IMAGE_EXT[p.icodec as keyof typeof IMAGE_EXT] ?? '?', (codecs.get(IMAGE_EXT[p.icodec as keyof typeof IMAGE_EXT]) ?? 0) + 1);
  console.log(`图像编码:  ${[...codecs].map(([k, v]) => `${k}×${v}`).join('  ')}`);
  for (const w of a.warnings) console.log(`警告:      ${w}`);
  const show = a.pages.slice(0, 5);
  for (const [i, p] of show.entries()) console.log(`  #${i + 1}  ${p.width}×${p.height}  ${fmtBytes(p.rawLen)}  ${p.pageId}`);
  if (a.pageCount > show.length) console.log(`  … 共 ${a.pageCount} 页`);
  await f.close();
}

async function cmdVerify(path: string, level: string) {
  const { f, a } = await openArchive(path);
  const r = await a.verify(level as 'blocks');
  console.log(JSON.stringify(r, null, 2));
  await f.close();
  process.exitCode = r.ok ? 0 : 2;
}

interface Src {
  name: string;
  read: () => Promise<Uint8Array>;
}

async function listSources(input: string): Promise<{ title: string; items: Src[] }> {
  const st = await stat(input);
  if (st.isDirectory()) {
    const walk = async (d: string, rel = ''): Promise<Src[]> => {
      const out: Src[] = [];
      for (const e of await readdir(d, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const full = join(d, e.name);
        if (e.isDirectory()) out.push(...(await walk(full, rel + e.name + '/')));
        else if (isImageFileName(e.name)) out.push({ name: rel + e.name, read: async () => new Uint8Array(await readFile(full)) });
      }
      return out;
    };
    return { title: basename(input), items: await walk(input) };
  }
  const f = await NodeFile.open(input, 'r');
  const z = await ZipReader.open(f);
  return {
    title: basename(input, extname(input)),
    items: z.entries.filter((e) => !e.isDir && isImageFileName(e.name) && !e.name.startsWith('__MACOSX')).map((e) => ({ name: e.name, read: () => z.read(e) })),
  };
}

async function cmdPack(input: string, out: string, o: ReturnType<typeof parseArgs>) {
  const t0 = Date.now();
  const { title, items } = await listSources(input);
  items.sort((a, b) => naturalCompare(a.name, b.name));
  if (!items.length) throw new Error('没有找到图片');
  const file = await NodeFile.open(out, 'w');
  const b = await MComicBuilder.create(file, { dedup: !o.opts['no-dedup'] });
  let first: Uint8Array | null = null;
  let skipped = 0;
  for (const it of items) {
    const bytes = await it.read();
    const info = probeImage(bytes);
    if (!isStorableKind(info.kind)) {
      console.warn(`跳过（需转码的格式 ${info.kind}）: ${it.name}`);
      skipped++;
      continue;
    }
    first ??= bytes;
    await b.addPage({ bytes, width: info.width, height: info.height, icodec: info.icodec });
    process.stdout.write(`\r打包 ${b.pageCount}/${items.length}`);
  }
  const rtl = !!o.opts.rtl;
  await b.finish({
    meta: defaultMetadata({
      title: o.one('title') ?? title,
      author: o.opts.author ?? [],
      series: o.one('series'),
      readingDirection: (rtl ? 'rtl' : 'ltr') as ReadingDirection,
    }),
    cover: null, // CLI 不做缩放，封面回落页 0；编辑器会生成 ≤512px 封面
  });
  await file.close();
  const size = (await stat(out)).size;
  console.log(`\n完成: ${b.pageCount} 页, ${fmtBytes(size)}, 跳过 ${skipped}, ${Date.now() - t0} ms → ${out}`);
}

async function cmdUnpack(path: string, dir: string) {
  const { f, a } = await openArchive(path);
  await mkdir(dir, { recursive: true });
  const w = String(a.pageCount).length;
  for (let i = 0; i < a.pageCount; i++) {
    try {
      const p = await a.pageBytes(i);
      await writeFile(join(dir, `${String(i + 1).padStart(Math.max(3, w), '0')}.${IMAGE_EXT[p.icodec as keyof typeof IMAGE_EXT] ?? 'bin'}`), p.bytes);
    } catch (e) {
      console.warn(`页 ${i + 1} 损坏: ${(e as Error).message}`);
    }
  }
  await writeFile(join(dir, 'metadata.json'), JSON.stringify(a.meta, null, 2));
  await f.close();
  console.log(`已解包 ${a.pageCount} 页 → ${dir}`);
}

async function cmdCompact(path: string, out?: string) {
  const ed = await Editor.open(nodeFS, path);
  const r = await ed.compact(out ? resolve(out) : undefined);
  await ed.close();
  console.log(`整理完成: ${fmtBytes(r.before)} → ${fmtBytes(r.after)}，回收 ${fmtBytes(r.reclaimed)}，${r.ms} ms${r.badPages.length ? `，坏页 ${r.badPages.map((x) => x + 1)}` : ''}`);
}

async function cmdEdit(path: string, o: ReturnType<typeof parseArgs>) {
  const ed = await Editor.open(nodeFS, path);
  if (o.opts['undo-save']) {
    console.log((await ed.undoLastSave()) ? '已回滚到上一版本' : '没有可回滚的版本');
    await ed.close();
    return;
  }
  const removes = (o.opts.remove ?? []).map((x) => Number(x) - 1);
  if (removes.length) ed.remove(removes);
  const mv = o.opts.move ?? [];
  for (let i = 0; i + 1 < mv.length; i += 2) ed.movePage(Number(mv[i]) - 1, Number(mv[i + 1]) - 1);
  const sc = o.one('set-cover');
  if (sc) {
    const i = Number(sc) - 1;
    const p = await ed.pageBytes(i);
    ed.setCover({ bytes: p.bytes, icodec: p.icodec }, ed.pages[i].pageId);
    console.warn('提示: CLI 不缩放封面，已直接使用原页图像');
  }
  if (o.one('title')) ed.setMeta({ title: o.one('title')! });
  if (o.opts.rtl) ed.setMeta({ readingDirection: 'rtl' });
  if (o.opts.ltr) ed.setMeta({ readingDirection: 'ltr' });
  if (o.opts.save) {
    const r = await ed.saveFast();
    console.log(`Fast Save: 追加 ${fmtBytes(r.bytesAppended)}，新页 ${r.newPages}，seq ${r.seq}，${r.ms} ms`);
  } else console.log(`未保存（加 --save），当前 ${ed.pages.length} 页`);
  await ed.close();
}

async function main() {
  await initCore();
  installNodeZstd();
  const [cmd, ...rest] = process.argv.slice(2);
  const o = parseArgs(rest);
  const p = o.pos[0];
  switch (cmd) {
    case 'info':
      return cmdInfo(p);
    case 'verify':
      return cmdVerify(p, o.one('level') ?? 'blocks');
    case 'pack':
      return cmdPack(p, o.one('o') ?? o.one('out') ?? `${basename(p, extname(p))}.mcomic`, o);
    case 'unpack':
      return cmdUnpack(p, o.one('o') ?? o.one('out') ?? basename(p, extname(p)));
    case 'compact':
      return cmdCompact(p, o.one('o') ?? o.one('out'));
    case 'edit':
      return cmdEdit(p, o);
    default:
      console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`错误: ${(e as Error).message}`);
  process.exit(1);
});
