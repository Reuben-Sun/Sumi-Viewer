import { IMAGE_EXT, ZipReader, ZipStoreWriter, isImageFileName, naturalCompare, probeImage, type Metadata, type PageInput, type ZipEntry, type Editor } from '@sumi/core';
import { openPdf } from '@sumi/reader';
import { IpcFile, statPath, sumi, walk } from './sumi';
import { encodeBitmap, encodePage, encoderParallelism, type EncodeOptions } from './encode';
import { IMAGE_EXTS, basename, extOf, joinPath, pool, stem } from './util';

export interface ImportProgress {
  stage: string;
  done: number;
  total: number;
}

export interface ImportResult {
  pages: PageInput[];
  title: string;
  meta: Partial<Metadata>;
  errors: string[];
}

type Task = { label: string; run: () => Promise<PageInput> };

function parseComicInfo(xml: string): Partial<Metadata> {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const t = (k: string) => doc.querySelector(k)?.textContent?.trim() || undefined;
    const m: Partial<Metadata> = {};
    if (t('Title')) m.title = t('Title');
    if (t('Series')) m.series = t('Series');
    if (t('Volume')) m.volume = Number(t('Volume')) || null;
    if (t('Number')) m.chapter = t('Number');
    if (t('Writer')) m.author = t('Writer')!.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
    if (t('Summary')) m.description = t('Summary');
    if (t('LanguageISO')) m.language = t('LanguageISO');
    if (t('Tags')) m.tags = t('Tags')!.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (t('Manga') === 'YesAndRightToLeft') m.readingDirection = 'rtl';
    return m;
  } catch {
    return {};
  }
}

/** 把路径列表（图片 / 文件夹 / CBZ / PDF）展开为有序页面并编码 */
export async function importPaths(
  paths: string[],
  opts: EncodeOptions,
  onProgress?: (p: ImportProgress) => void,
): Promise<ImportResult> {
  const tasks: Task[] = [];
  const closers: (() => Promise<void>)[] = [];
  const errors: string[] = [];
  let meta: Partial<Metadata> = {};
  let title = paths.length ? stem(paths[0]) : '未命名';
  onProgress?.({ stage: '正在分析', done: 0, total: 0 });

  // 单独的图片文件按自然顺序
  const looseImages = paths.filter((p) => isImageFileName(p)).sort(naturalCompare);
  const others = paths.filter((p) => !isImageFileName(p));
  if (looseImages.length && !others.length) title = basename(paths[0].replace(/[\\/][^\\/]+$/, '')) || title;

  for (const p of others) {
    const st = await statPath(p);
    if (!st) {
      errors.push(`不存在: ${p}`);
      continue;
    }
    if (st.isDir) {
      const files = (await walk(p, IMAGE_EXTS)).sort((a, b) => naturalCompare(a.rel, b.rel));
      for (const f of files)
        tasks.push({ label: f.rel, run: async () => encodePage(await sumi.fs.readFile(f.path), opts) });
      const ci = joinPath(p, 'ComicInfo.xml');
      if (await sumi.fs.exists(ci)) meta = { ...meta, ...parseComicInfo(new TextDecoder().decode(await sumi.fs.readFile(ci))) };
      continue;
    }
    const ext = extOf(p);
    if (ext === 'cbz' || ext === 'zip') {
      const f = await IpcFile.open(p, 'r');
      closers.push(() => f.close());
      const z = await ZipReader.open(f);
      const entries = z.entries
        .filter((e) => !e.isDir && isImageFileName(e.name) && !e.name.startsWith('__MACOSX') && !/(^|\/)\./.test(e.name))
        .sort((a, b) => naturalCompare(a.name, b.name));
      const ci = z.entries.find((e: ZipEntry) => /(^|\/)comicinfo\.xml$/i.test(e.name));
      if (ci) meta = { ...meta, ...parseComicInfo(new TextDecoder().decode(await z.read(ci))) };
      for (const e of entries) tasks.push({ label: e.name, run: async () => encodePage(await z.read(e), opts) });
    } else if (ext === 'pdf') {
      const f = await IpcFile.open(p, 'r');
      const doc = await openPdf(f);
      closers.push(async () => {
        await doc.destroy();
        await f.close();
      });
      const scale = opts.pdfDpi / 72;
      for (let i = 0; i < doc.sizes.length; i++) {
        tasks.push({
          label: `PDF 第 ${i + 1} 页`,
          run: async () => {
            const canvas = await doc.renderToCanvas(i, scale);
            const bmp = await createImageBitmap(canvas);
            canvas.width = canvas.height = 0;
            return encodeBitmap(bmp, opts);
          },
        });
      }
    } else if (ext === 'mcomic') {
      errors.push(`跳过 .mcomic（请直接打开编辑）: ${basename(p)}`);
    } else errors.push(`不支持: ${basename(p)}`);
  }
  for (const p of looseImages) tasks.push({ label: basename(p), run: async () => encodePage(await sumi.fs.readFile(p), opts) });

  const total = tasks.length;
  onProgress?.({ stage: '正在编码', done: 0, total });
  const results = await pool(
    tasks,
    encoderParallelism() + 1,
    async (t) => {
      try {
        return await t.run();
      } catch (e) {
        errors.push(`${t.label}: ${(e as Error).message}`);
        return null;
      }
    },
    (done) => onProgress?.({ stage: '正在编码', done, total }),
  );
  for (const c of closers) await c().catch(() => undefined);
  return { pages: results.filter((x): x is PageInput => !!x), title: meta.title ?? title, meta, errors };
}

/** 拖入的无路径 File 对象 */
export async function importFiles(files: File[], opts: EncodeOptions, onProgress?: (p: ImportProgress) => void): Promise<PageInput[]> {
  const imgs = files.filter((f) => isImageFileName(f.name)).sort((a, b) => naturalCompare(a.name, b.name));
  return pool(
    imgs,
    encoderParallelism() + 1,
    async (f) => encodePage(new Uint8Array(await f.arrayBuffer()), opts),
    (done) => onProgress?.({ stage: '正在编码', done, total: imgs.length }),
  );
}

function xmlEscape(s: string) {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

function comicInfo(m: Metadata): string {
  const f = (k: string, v: unknown) => (v === undefined || v === null || v === '' ? '' : `  <${k}>${xmlEscape(String(v))}</${k}>\n`);
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n` +
    f('Title', m.title) +
    f('Series', m.series) +
    f('Volume', m.volume) +
    f('Number', m.chapter) +
    f('Writer', m.author?.join(', ')) +
    f('Summary', m.description) +
    f('LanguageISO', m.language) +
    f('Tags', m.tags?.join(', ')) +
    f('PageCount', m.pageCount) +
    f('Manga', m.readingDirection === 'rtl' ? 'YesAndRightToLeft' : 'No') +
    `</ComicInfo>\n`
  );
}

export async function exportCbz(editor: Editor, path: string, onProgress?: (p: ImportProgress) => void) {
  const f = await IpcFile.open(path, 'w');
  try {
    const w = new ZipStoreWriter(f);
    const n = editor.pages.length;
    const width = Math.max(4, String(n).length);
    for (let i = 0; i < n; i++) {
      const p = await editor.pageBytes(i);
      const ext = IMAGE_EXT[p.icodec as keyof typeof IMAGE_EXT] ?? probeImage(p.bytes).kind;
      await w.add(`${String(i + 1).padStart(width, '0')}.${ext}`, p.bytes);
      onProgress?.({ stage: '正在导出 CBZ', done: i + 1, total: n });
    }
    await w.add('ComicInfo.xml', new TextEncoder().encode(comicInfo({ ...editor.meta, pageCount: n })));
    await w.finish();
  } finally {
    await f.close();
  }
}

export async function exportImages(editor: Editor, dir: string, onProgress?: (p: ImportProgress) => void) {
  await sumi.fs.mkdir(dir);
  const n = editor.pages.length;
  const width = Math.max(3, String(n).length);
  for (let i = 0; i < n; i++) {
    const p = await editor.pageBytes(i);
    const ext = IMAGE_EXT[p.icodec as keyof typeof IMAGE_EXT] ?? 'bin';
    await sumi.fs.writeFile(joinPath(dir, `${String(i + 1).padStart(width, '0')}.${ext}`), p.bytes);
    onProgress?.({ stage: '正在导出图片', done: i + 1, total: n });
  }
  await sumi.fs.writeFile(joinPath(dir, 'metadata.json'), JSON.stringify({ ...editor.meta, pageCount: n }, null, 2));
}
