// 导入 / PDF / CBZ / 双页 冒烟测试（需先 npm run build:desktop）
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? '/tmp/sumi-test');
const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const userData = mkdtempSync(join(tmpdir(), 'sumi-ud-'));
const launch = (args) => electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`, ...args] });
const logs = [];
const hook = (win) => {
  win.on('console', (m) => m.type() !== 'log' && logs.push(`[${m.type()}] ${m.text()}`));
  win.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
};

// 1) 图片文件夹 → 新建 → 另存为
let app = await launch([join(dir, 'ch01')]);
let win = await app.firstWindow();
hook(win);
await win.waitForSelector('.page-card', { timeout: 30000 });
await win.waitForTimeout(1500);
await win.screenshot({ path: join(out, 'i1-imported.png') });
const n = await win.locator('.page-card').count();
const saveTo = join(dir, 'imported.mcomic');
await app.evaluate(({ dialog }, p) => {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: p });
}, saveTo);
await win.keyboard.press('Control+s');
await win.waitForTimeout(3000);
console.log('imported pages', n, 'saved', existsSync(saveTo), existsSync(saveTo) && statSync(saveTo).size);
await win.screenshot({ path: join(out, 'i2-saved.png') });
await app.close();

// 2) PDF 阅读
app = await launch([join(dir, 'sample.pdf')]);
win = await app.firstWindow();
hook(win);
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.waitForTimeout(800);
await win.screenshot({ path: join(out, 'i3-pdf.png') });
await app.close();

// 3) CBZ 双页
app = await launch([join(dir, 'sample.cbz')]);
win = await app.firstWindow();
hook(win);
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.click('.sumi-seg .sumi-btn:nth-child(3)');
await win.keyboard.press('ArrowRight');
await win.waitForTimeout(1000);
await win.screenshot({ path: join(out, 'i4-cbz-double.png') });
await app.close();
console.log(logs.join('\n'));
