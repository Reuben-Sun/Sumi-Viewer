// 单张图片 / 多张图片阅读冒烟测试
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureFixtures } from './fixtures.mjs';
import { watchdog } from './harness.mjs';

watchdog(240000, 'desktop-images.mjs'); // 总时长上限，超时判失败

const dir = ensureFixtures(join(tmpdir(), 'sumi-images'));
const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const logs = [];
const hook = (w) => {
  w.on('pageerror', (e) => logs.push('pageerror ' + e.message));
  w.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
};
const launch = (args) =>
  electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, ...args], cwd: process.cwd() });

for (const [tag, files] of [['n1-single-png', [join(dir, '图片文件夹', '第2页.png')]]]) {
  const app = await launch(files);
  const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
  hook(win);
  await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
  await win.waitForTimeout(500);
  await win.screenshot({ path: join(out, `${tag}.png`) });
  console.log(tag, '→', await win.locator('.sumi-pageno').innerText(), '|', await win.locator('.sumi-title').innerText());
  await app.close();
}

// 多张图片：自然排序 + 翻页
// 自然排序：传入顺序打乱，阅读顺序应为 第2页 < 第10页 < 第11页
const img = (n) => join(dir, '图片文件夹', `第${n}页.png`);
const app = await launch([img(11), img(2), img(10)]);
const win = await app.firstWindow();
win.setDefaultTimeout(15000);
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
