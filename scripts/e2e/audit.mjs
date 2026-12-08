// UI 审视：填充资料库后截下所有主要界面（深浅两套主题）
// 用法：node scripts/e2e/audit.mjs [outDir]
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBook, makePdf } from './fixtures.mjs';
import { watchdog } from './harness.mjs';

const out = process.argv[2] ?? '/tmp/sumi-audit';
mkdirSync(out, { recursive: true });
// 一个有几本书的资料库（名字取得像真的，便于看排版）
const lib = mkdtempSync(join(tmpdir(), 'sumi-audit-lib-'));
const books = [
  makeBook(join(lib, '渲染之夜 第1卷.mcomic'), 12, { title: '渲染之夜 第1卷', seed: 3, rtl: true }),
  makeBook(join(lib, '黑白短篇集.mcomic'), 13, { title: '黑白短篇集', seed: 5 }),
  makeBook(join(lib, '海边的夏天.mcomic'), 5, { title: '海边的夏天', seed: 7 }),
];
makePdf(join(lib, '设计手册.pdf'), 4);
books.push(join(lib, '设计手册.pdf'));
const ud = mkdtempSync(join(tmpdir(), 'ud-'));
watchdog(240000, 'audit.mjs');
const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${ud}`, ...books], cwd: process.cwd() });
const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
const errs = [];
win.on('pageerror', (e) => errs.push('pageerror ' + e.message));
win.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
const shot = (n) => win.screenshot({ path: join(out, n + '.png') });
const theme = (t) => win.evaluate((t) => { localStorage.setItem('sumi.theme', t); document.documentElement.dataset.theme = t; }, t);
const back = async () => {
  for (let i = 0; i < 3 && !(await win.locator('.library').count()); i++) {
    await win.keyboard.press('Escape');
    await win.waitForTimeout(300);
    const b = win.locator('[title="返回资料库"], .sumi-topbar .sumi-btn[title^="返回"]').first();
    if (await b.count()) await b.click().catch(() => {});
    await win.waitForTimeout(500);
  }
};

await win.waitForSelector('.library .card', { timeout: 30000 });
await win.waitForFunction((n) => document.querySelectorAll('.library .card').length >= n, books.length, { timeout: 30000 });
await win.waitForTimeout(1500);

for (const t of ['dark', 'light']) {
  await theme(t);
  await win.waitForTimeout(300);
  await shot(`${t}-01-library`);
  await win.locator('.card').nth(0).click();
  await win.waitForTimeout(400);
  await shot(`${t}-02-library-selected`);
  await win.locator('.card').nth(1).click({ button: 'right' });
  await win.waitForTimeout(300);
  await shot(`${t}-03-context-menu`);
  await win.keyboard.press('Escape');
  // 阅读器：mcomic
  await win.locator('.card', { hasText: '渲染之夜' }).dblclick();
  await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
  await win.waitForTimeout(700);
  await shot(`${t}-04-reader`);
  await win.locator('.sumi-seg .sumi-btn').nth(2).click();
  await win.keyboard.press('ArrowLeft');
  await win.waitForTimeout(800);
  await shot(`${t}-05-reader-double`);
  await win.locator('.sumi-seg .sumi-btn').nth(0).click();
  // 编辑器
  await win.locator('.sumi-btn', { hasText: '编辑' }).click();
  await win.waitForSelector('.page-card', { timeout: 15000 });
  await win.waitForTimeout(1500);
  await win.locator('.page-card').nth(2).click();
  await win.waitForTimeout(300);
  await shot(`${t}-06-editor`);
  for (const tab of ['封面', '编码', '文件']) {
    await win.locator('.tabs button', { hasText: tab }).click();
    await win.waitForTimeout(400);
    await shot(`${t}-07-editor-tab-${tab}`);
  }
  await win.keyboard.press(' ');
  await win.waitForTimeout(600);
  await shot(`${t}-08-editor-preview`);
  await win.keyboard.press('Escape');
  await back();
  await win.waitForSelector('.library', { timeout: 10000 });
  await win.waitForTimeout(500);
}
// 空状态（新的 userData）
await app.close();
const app2 = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`], cwd: process.cwd() });
const w2 = await app2.firstWindow();
await w2.waitForSelector('.library', { timeout: 15000 });
for (const t of ['dark', 'light']) {
  await w2.evaluate((t) => { document.documentElement.dataset.theme = t; }, t);
  await w2.waitForTimeout(300);
  await w2.screenshot({ path: join(out, `${t}-00-empty.png`) });
}
await app2.close();
console.log(errs.join('\n') || 'no errors');
