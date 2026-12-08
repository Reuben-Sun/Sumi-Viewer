// 外观验收：浅色 / 深色下的资料库、编辑器、阅读器
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { makeBook } from './fixtures.mjs';
import { watchdog } from './harness.mjs';
const lib = mkdtempSync(join(tmpdir(), 'sumi-theme-'));
makeBook(join(lib, 'ch01.mcomic'), 12, { rtl: true });
const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const ud = mkdtempSync(join(tmpdir(), 'ud-'));
watchdog(240000, 'theme-shots.mjs');
const app = await electron.launch({
  args: ['apps/desktop', `--user-data-dir=${ud}`, join(lib, 'ch01.mcomic')],
  cwd: process.cwd(),
});
const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
const errs = [];
win.on('pageerror', (e) => errs.push('pageerror ' + e.message));
await win.waitForSelector('.sumi-reader', { timeout: 20000 });
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.waitForTimeout(700);

const setTheme = (t) => win.evaluate((t) => localStorage.setItem('sumi.theme', t), t);

for (const t of ['dark', 'light']) {
  await setTheme(t);
  // 阅读器
  await win.evaluate((t) => (document.documentElement.dataset.theme = t), t);
  await win.waitForTimeout(400);
  await win.screenshot({ path: join(out, `theme-${t}-reader.png`) });
  // 编辑器
  await win.click('.sumi-topbar .sumi-btn:last-child').catch(() => {});
  await win.waitForTimeout(200);
  await win.evaluate(async (t) => {
    document.documentElement.dataset.theme = t;
    const btns = [...document.querySelectorAll('.sumi-btn')];
    btns.find((b) => b.textContent?.includes('编辑') || b.textContent?.includes('转换'))?.click();
  }, t);
  await win.waitForSelector('.page-card', { timeout: 15000 });
  await win.waitForTimeout(1600);
  await win.evaluate((t) => (document.documentElement.dataset.theme = t), t);
  await win.waitForTimeout(300);
  await win.screenshot({ path: join(out, `theme-${t}-editor.png`) });
  // 回到资料库
  await win.click('.toolbar .icon-btn');
  await win.waitForSelector('.library', { timeout: 8000 });
  await win.waitForTimeout(1200);
  await win.evaluate((t) => (document.documentElement.dataset.theme = t), t);
  await win.waitForTimeout(300);
  await win.screenshot({ path: join(out, `theme-${t}-library.png`) });
  // 重新打开阅读器
  await win.evaluate(() => document.querySelector('.card')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await win.waitForSelector('.sumi-reader', { timeout: 15000 });
  await win.waitForTimeout(900);
}
console.log(errs.join('\n') || 'no errors');
await app.close();
