// 验证质量档位生效：同一组“照片类”彩页分别按 q82 / q92 / 无损 自动转换，比较 MCOMIC 体积
// 注意必须用照片类素材：线稿素材的 PNG 本来就小，各档 WebP 都更大 → 全部回落原图，测不出差别
// （需先 npm run build:desktop）
import { _electron as electron } from 'playwright-core';
import { cpSync, mkdtempSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureFixtures } from './fixtures.mjs';

const fx = ensureFixtures(join(tmpdir(), 'sumi-quality'));

async function run(tag, encode) {
  // 每档用一份独立的文件夹副本：转换产物落在文件夹同级（<名>.mcomic）
  const work = mkdtempSync(join(tmpdir(), `sumi-q-${tag}-`));
  const src = join(work, '彩页文件夹');
  cpSync(join(fx, '彩页文件夹'), src, { recursive: true });
  const ud = mkdtempSync(join(tmpdir(), 'ud-'));
  writeFileSync(
    join(ud, 'library.json'),
    JSON.stringify({ version: 1, items: [], folders: [], tagColors: {}, readerSettings: {}, encode, thumbSize: 170, sort: 'added' }),
  );
  const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${ud}`, src], cwd: process.cwd() });
  const win = await app.firstWindow();
  await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 60000 });
  await app.close();
  const out = join(work, '彩页文件夹.mcomic');
  const kb = existsSync(out) ? Math.round(statSync(out).size / 1024) : NaN;
  rmSync(work, { recursive: true, force: true });
  return kb;
}

const base = { codec: 'webp', grayLossless: true, maxEdge: 0, pdfDpi: 170 };
const r = {
  q82: await run('82', { ...base, quality: 82 }),
  q92: await run('92', { ...base, quality: 92 }),
  lossless: await run('100', { ...base, quality: 100, grayLossless: false }),
};
console.log(r);
// 严格递增：相等说明质量设置没有生效（例如全部回落成了原图）
const ok = r.q82 < r.q92 && r.q92 < r.lossless;
console.log(ok ? '体积随质量严格递增 ✓' : '✗ 质量档位没有体现在体积上');
process.exit(ok ? 0 : 1);
