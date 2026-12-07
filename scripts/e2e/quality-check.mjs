// 验证质量档位生效：同一文件夹分别按 q92 / 无损 导入并另存，比较体积
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const src = '/tmp/sumi-test/ch01';
async function run(encode, out) {
  const ud = mkdtempSync(join(tmpdir(), 'ud-'));
  writeFileSync(join(ud, 'library.json'), JSON.stringify({ version: 1, items: [], folders: [], tagColors: {}, readerSettings: {}, encode, thumbSize: 170, sort: 'added' }));
  const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${ud}`, src], cwd: process.cwd() });
  const win = await app.firstWindow();
  await win.waitForSelector('.page-card', { timeout: 60000 });
  await win.waitForTimeout(1500);
  const n = await win.locator('.page-card').count();
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, out);
  rmSync(out, { force: true });
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(6000);
  await app.close();
  return { pages: n, kb: Math.round(statSync(out).size / 1024) };
}
const a = await run({ codec: 'webp', quality: 92, grayLossless: true, maxEdge: 0, pdfDpi: 170 }, '/tmp/q92.mcomic');
const b = await run({ codec: 'webp', quality: 100, grayLossless: false, maxEdge: 0, pdfDpi: 170 }, '/tmp/q100.mcomic');
const c = await run({ codec: 'webp', quality: 82, grayLossless: true, maxEdge: 0, pdfDpi: 170 }, '/tmp/q82.mcomic');
console.log('q82 ', c);
console.log('q92 ', a);
console.log('loss', b);
