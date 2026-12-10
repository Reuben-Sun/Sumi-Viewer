// 移动端：语言切换（书架、设置、阅读器三处都要跟着变），并确认书架与设置页在三种语言下不溢出
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { resolve } from 'node:path';

const shots = '/tmp/sumi-shots';

const server = await createServer({
  root: 'apps/mobile',
  configFile: 'apps/mobile/vite.config.ts',
  logLevel: 'error',
  server: { port: 5192 },
});
await server.listen();
const url = server.resolvedUrls.local[0];
// Playwright 自带的 Chromium 不一定装了；没装就用系统 Chrome（本机肯定有）
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium
  .launch({ executablePath: process.env.CHROME ?? CHROME })
  .catch(() => chromium.launch());

let failed = 0;
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
};

try {
  for (const [lang, expectShelf, expectSettings] of [
    ['zh-Hans', '书架', '设置'],
    ['en', 'Shelf', 'Settings'],
    ['ja', '本棚', '設定'],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
      locale: lang,
    });
    const page = await ctx.newPage();
    const logs = [];
    page.on('pageerror', (e) => logs.push(e.message));
    await page.goto(url);
    // 语言偏好用 localStorage（与桌面端同一套键）
    await page.evaluate((l) => localStorage.setItem('sumi.lang', l), lang);
    await page.reload();
    await page.waitForSelector('.m-fab', { timeout: 20000 });
    await page.waitForTimeout(400);

    const shelf = await page.locator('.m-brand').innerText();
    check(shelf.includes(expectShelf), `${lang}：书架标题是「${expectShelf}」（实际「${shelf.trim()}」）`);

    // 设置
    await page.click('.m-brand-btn');
    await page.waitForSelector('.m-settings', { timeout: 10000 });
    const title = await page.locator('.m-set-title').innerText();
    check(title === expectSettings, `${lang}：设置页标题是「${expectSettings}」（实际「${title}」）`);
    check((await page.evaluate(() => document.documentElement.lang)) === lang, `${lang}：html lang 已设置`);

    // 设置项没有横向溢出
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('.m-set-main');
      return el ? el.scrollWidth - el.clientWidth : 0;
    });
    check(overflow <= 1, `${lang}：设置页没有横向溢出（${overflow}px）`);

    await page.screenshot({ path: `${shots}/m-i18n-${lang}-settings.png` });

    // 语言区块的选项（外观页）
    await page.click('.m-set-item:has-text("' + (lang === 'zh-Hans' ? '外观' : lang === 'en' ? 'Appearance' : '外観') + '")');
    await page.waitForTimeout(400);
    const langRows = await page.locator('.m-set-item-title').allInnerTexts();
    check(
      langRows.includes('简体中文') && langRows.includes('English') && langRows.includes('日本語'),
      `${lang}：语言选项列出三种语言名`,
    );
    await page.screenshot({ path: `${shots}/m-i18n-${lang}-appearance.png` });

    check(logs.length === 0, `${lang}：无运行时错误${logs.length ? `（${logs[0]}）` : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
