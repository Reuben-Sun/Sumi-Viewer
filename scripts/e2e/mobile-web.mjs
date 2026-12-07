// 移动端 Web 冒烟测试（浏览器回落路径），手机竖屏 + 平板横屏
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { resolve } from 'node:path';

const files = process.argv.slice(2).map((f) => resolve(f));
const server = await createServer({ root: 'apps/mobile', configFile: 'apps/mobile/vite.config.ts', logLevel: 'error', server: { port: 5191 } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? undefined });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
page.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
await page.goto(url);
await page.waitForSelector('.m-fab');
const chooser = page.waitForEvent('filechooser');
await page.click('.m-fab');
await (await chooser).setFiles(files);
if (files.length > 1) {
  await page.waitForFunction((n) => document.querySelectorAll('.m-card').length >= n, files.length, { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: '/tmp/sumi-shots/m0-shelf.png' });
  await page.click('.m-card >> nth=0');
}
await page.waitForSelector('.sumi-reader', { timeout: 20000 });
await page.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await page.waitForTimeout(500);
await page.screenshot({ path: '/tmp/sumi-shots/m1-reader.png' });
// 点击右侧翻页
await page.touchscreen.tap(360, 420);
await page.waitForTimeout(600);
await page.screenshot({ path: '/tmp/sumi-shots/m2-reader-tap.png' });
await page.click('.sumi-topbar .sumi-btn >> nth=0').catch(async () => {
  await page.touchscreen.tap(195, 420);
  await page.waitForTimeout(400);
  await page.click('.sumi-topbar .sumi-btn >> nth=0');
});
await page.waitForSelector('.m-grid', { timeout: 10000 });
await page.waitForTimeout(800);
await page.screenshot({ path: '/tmp/sumi-shots/m3-shelf.png' });
// 平板横屏
await page.setViewportSize({ width: 1180, height: 820 });
await page.waitForTimeout(400);
await page.screenshot({ path: '/tmp/sumi-shots/m4-tablet-shelf.png' });
await page.click('.m-card >> nth=0');
await page.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await page.waitForTimeout(800);
await page.screenshot({ path: '/tmp/sumi-shots/m5-tablet-reader.png' });
console.log(logs.join('\n') || 'no errors');
await browser.close();
await server.close();
