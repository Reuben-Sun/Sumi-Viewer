// e2e 夹具生成：零依赖（只用 node:zlib），在任意机器上生成可复现的测试素材。
//
//   makePng(w, h, seed)      → 带分格与圆点的“漫画页” PNG
//   makeCbz(path, n)         → n 页 store 模式 CBZ（含 ComicInfo.xml 可选）
//   makePdf(path, n)         → n 页最小合法 PDF（矢量绘制，pdf.js 可渲染）
//   ensureFixtures(dir)      → 生成 writeback / import 测试所需的全部文件
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ───────────────────────── PNG ─────────────────────────
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** 伪随机（可复现） */
function rng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
}

export function makePng(w = 600, h = 850, seed = 1, color = seed % 3 === 1) {
  const px = Buffer.alloc(w * h * 3, 255);
  const bg = color ? [250, 245, 235] : [255, 255, 255];
  for (let i = 0; i < w * h; i++) px.set(bg, i * 3);
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    px.set(c, (y * w + x) * 3);
  };
  const rect = (x0, y0, x1, y1, t) => {
    for (let x = x0; x <= x1; x++)
      for (let k = 0; k < t; k++) {
        set(x, y0 + k, [0, 0, 0]);
        set(x, y1 - k, [0, 0, 0]);
      }
    for (let y = y0; y <= y1; y++)
      for (let k = 0; k < t; k++) {
        set(x0 + k, y, [0, 0, 0]);
        set(x1 - k, y, [0, 0, 0]);
      }
  };
  const r = rng(seed);
  const m = Math.round(w * 0.05);
  const ph = Math.floor((h - m * 4) / 3);
  for (let p = 0; p < 3; p++) {
    const y0 = m + p * (ph + m);
    rect(m, y0, w - m, y0 + ph, 3);
    for (let k = 0; k < 8; k++) {
      const cx = Math.round(m + 20 + r() * (w - 2 * m - 40));
      const cy = Math.round(y0 + 20 + r() * (ph - 40));
      const rad = Math.round(w * 0.022);
      const fill = color ? [Math.round(r() * 200), 90, 140] : null;
      for (let dy = -rad; dy <= rad; dy++)
        for (let dx = -rad; dx <= rad; dx++) {
          const d = Math.hypot(dx, dy);
          if (d <= rad && d > rad - 2.2) set(cx + dx, cy + dy, [0, 0, 0]);
          else if (fill && d <= rad - 2.2) set(cx + dx, cy + dy, fill);
        }
    }
  }
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * “照片类”彩页：平滑渐变 + 细颗粒噪点。PNG 很难压，WebP 有损明显更小，
 * 用来验证质量档位确实影响体积（线稿类素材会因“转码更大则保留原图”而测不出差别）。
 */
export function makePhotoPng(w = 900, h = 1270, seed = 1) {
  const r = rng(seed);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const n = (r() - 0.5) * 38;
      const o = row + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, 120 + 100 * Math.sin((x + seed * 40) / 90) + n));
      raw[o + 1] = Math.max(0, Math.min(255, 110 + 90 * Math.cos(y / 120) + n));
      raw[o + 2] = Math.max(0, Math.min(255, 140 + 80 * Math.sin((x + y) / 150) + n));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ───────────────────────── ZIP（store） ─────────────────────────
export function makeZip(entries) {
  const locals = [];
  const central = [];
  let off = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6); // UTF-8 文件名
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    locals.push(lh, nb, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(off, 42);
    central.push(ch, nb);
    off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

export function makeCbz(path, n, seed = 1) {
  const entries = [];
  for (let i = 1; i <= n; i++) entries.push({ name: `${String(i).padStart(3, '0')}.png`, data: makePng(600, 850, seed * 100 + i) });
  writeFileSync(path, makeZip(entries));
}

// ───────────────────────── PDF ─────────────────────────
/** 最小合法 PDF：每页画三格分镜框与若干圆（纯矢量，无字体依赖） */
export function makePdf(path, n = 1) {
  const W = 595;
  const H = 842;
  const objs = [];
  const add = (s) => objs.push(s) && objs.length;
  const catalog = add(''); // 占位，最后回填
  const pagesId = add('');
  const pageIds = [];
  for (let p = 0; p < n; p++) {
    const r = rng(p + 7);
    let ops = '0.98 0.96 0.92 rg 0 0 595 842 re f 0 0 0 RG 3 w\n';
    for (let k = 0; k < 3; k++) ops += `40 ${70 + k * 250} 515 220 re S\n`;
    for (let k = 0; k < 18; k++) {
      const cx = 60 + r() * 475;
      const cy = 90 + r() * 690;
      const rad = 12;
      const c = 0.5523 * rad;
      ops += `${(r() * 0.7).toFixed(2)} 0.35 0.55 rg ${cx + rad} ${cy} m `;
      ops += `${cx + rad} ${cy + c} ${cx + c} ${cy + rad} ${cx} ${cy + rad} c `;
      ops += `${cx - c} ${cy + rad} ${cx - rad} ${cy + c} ${cx - rad} ${cy} c `;
      ops += `${cx - rad} ${cy - c} ${cx - c} ${cy - rad} ${cx} ${cy - rad} c `;
      ops += `${cx + c} ${cy - rad} ${cx + rad} ${cy - c} ${cx + rad} ${cy} c B\n`;
    }
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}endstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${n} >>`;
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, Buffer.from(out, 'latin1'));
}

// ───────────────────────── MCOMIC（经 CLI 打包） ─────────────────────────
/** 生成一本 n 页 MCOMIC（需先 npm run build:cli） */
export function makeBook(path, n = 12, { title = '示例漫画', seed = 3, rtl = false } = {}) {
  // 中间产物放独立临时目录并删除：留在书旁边会被资料库扫描当成另一本书
  const tmp = mkdtempSync(join(tmpdir(), 'sumi-mkbook-'));
  const cbz = join(tmp, 'src.cbz');
  try {
    makeCbz(cbz, n, seed);
    const args = ['packages/cli/dist/mcomic.js', 'pack', cbz, '-o', path, '--title', title];
    if (rtl) args.push('--rtl');
    execFileSync('node', args, { stdio: 'ignore' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return path;
}

// ───────────────────────── 汇总 ─────────────────────────
/** 生成 e2e 需要的全部素材；已存在则跳过（force=true 重建） */
export function ensureFixtures(dir, { force = false } = {}) {
  mkdirSync(dir, { recursive: true });
  const want = (name, fn) => {
    const p = join(dir, name);
    if (force || !existsSync(p)) fn(p);
    return p;
  };
  want('示例.cbz', (p) => makeCbz(p, 6, 1));
  want('第二本.cbz', (p) => makeCbz(p, 3, 2));
  want('单页.pdf', (p) => makePdf(p, 1));
  want('示例.pdf', (p) => makePdf(p, 4));
  const imgDir = join(dir, '图片文件夹');
  mkdirSync(imgDir, { recursive: true });
  // 刻意用“第10页 / 第2页”验证自然排序
  for (const i of [1, 2, 3, 10, 11]) want(join('图片文件夹', `第${i}页.png`), (p) => writeFileSync(p, makePng(600, 850, i)));
  const photoDir = join(dir, '彩页文件夹');
  mkdirSync(photoDir, { recursive: true });
  for (const i of [1, 2, 3]) want(join('彩页文件夹', `${i}.png`), (p) => writeFileSync(p, makePhotoPng(900, 1270, i)));
  return dir;
}

// 直接运行：node scripts/e2e/fixtures.mjs <dir>
if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? '/tmp/sumi-fixtures';
  ensureFixtures(dir, { force: true });
  console.log(`fixtures → ${dir}`);
}
