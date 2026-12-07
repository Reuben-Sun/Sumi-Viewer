// 单张图片 / 多张图片阅读冒烟测试
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = '/tmp/sumi-test';
const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const logs = [];
const hook = (w) => {
  w.on('pageerror', (e) => logs.push('pageerror ' + e.message));
  w.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
};
const launch = (args) =>
  electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, ...args], cwd: process.cwd() });

for (const [tag, files] of [
  ['n1-single-png', [join(dir, 'single.png')]],
  ['n2-single-jpg', [join(dir, 'single.jpg')]],
]) {
  const app = await launch(files);
  const win = await app.firstWindow();
  hook(win);
  await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
  await win.waitForTimeout(500);
  await win.screenshot({ path: join(out, `${tag}.png`) });
  console.log(tag, '→', await win.locator('.sumi-pageno').innerText(), '|', await win.locator('.sumi-title').innerText());
  await app.close();
}

// 多张图片：自然排序 + 翻页
// 自然排序：第2页 < 第10页 < 第11页
const app = await launch([join(dir, 'ch01', '第11页.webp'), join(dir, 'ch01', '第13页.jpg'), join(dir, 'ch01', '第10页.jpg')]);
const win = await app.firstWindow();
hook(win);
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.waitForTimeout(600);
const first = await win.locator('.sumi-pageno').innerText();
const title = await win.locator('.sumi-title').innerText();
await win.keyboard.press('ArrowRight');
await win.waitForTimeout(500);
const second = await win.locator('.sumi-pageno').innerText();
await win.screenshot({ path: join(out, 'n3-multi.png') });
console.log('multi →', title, '|', first, '→', second);
console.log(logs.join('\n') || 'no errors');
await app.close();
