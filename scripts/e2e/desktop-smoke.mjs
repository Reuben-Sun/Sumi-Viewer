// 桌面端冒烟测试：启动 Electron → 打开文件 → 阅读器 → 编辑器 → 保存
// 用法：node scripts/e2e/desktop-smoke.mjs [file.mcomic] [outDir]
//   不传文件时用夹具生成一本 12 页的 MCOMIC（需先 npm run build:cli）
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { makeCbz } from './fixtures.mjs';
import { watchdog } from './harness.mjs';

function makeSample() {
  const dir = join(tmpdir(), 'sumi-smoke');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cbz = join(dir, 'smoke.cbz');
  makeCbz(cbz, 12, 3);
  const book = join(dir, 'smoke.mcomic');
  execFileSync('node', ['packages/cli/dist/mcomic.js', 'pack', cbz, '-o', book, '--title', '冒烟测试'], { stdio: 'ignore' });
  return book;
}

const file = process.argv[2] ? resolve(process.argv[2]) : makeSample();
const out = resolve(process.argv[3] ?? '/tmp/sumi-shots');
mkdirSync(out, { recursive: true });
const userData = mkdtempSync(join(tmpdir(), 'sumi-ud-'));
watchdog(240000, 'desktop-smoke.mjs');
const app = await electron.launch({
  args: ['apps/desktop', `--user-data-dir=${userData}`, file],
  cwd: process.cwd(),
});
const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
const logs = [];
win.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
win.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await win.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
const shot = (n) => win.screenshot({ path: join(out, n) });

await win.waitForSelector('.sumi-reader', { timeout: 15000 });
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 15000 });
await win.waitForTimeout(500);
await shot('1-reader.png');
await win.keyboard.press('ArrowLeft');
await win.waitForTimeout(500);
await shot('2-reader-next.png');
// 条漫模式
await win.click('.sumi-seg .sumi-btn:nth-child(4)');
await win.waitForTimeout(800);
await shot('3-reader-scroll.png');
await win.click('.sumi-seg .sumi-btn:nth-child(1)');
// 进入编辑器
await win.click('text=编辑');
await win.waitForSelector('.page-card', { timeout: 10000 });
await win.waitForTimeout(1500);
await shot('4-editor.png');
// 选第 2 页删除，保存
await win.click('.page-card:nth-child(2)');
await win.keyboard.press('Delete');
await win.waitForTimeout(200);
await win.keyboard.press('Control+s');
await win.waitForTimeout(1200);
await shot('5-editor-saved.png');
const count = await win.locator('.page-card').count();
// 返回资料库
await win.click('.toolbar .icon-btn[title="返回资料库"]');
await win.waitForSelector('.library', { timeout: 5000 });
await win.waitForTimeout(800);
await win.click('.card');
await win.waitForTimeout(300);
await shot('6-library.png');
console.log('pages after delete:', count);
console.log(logs.filter((l) => !l.includes('Electron Security Warning')).join('\n'));
await app.close();
