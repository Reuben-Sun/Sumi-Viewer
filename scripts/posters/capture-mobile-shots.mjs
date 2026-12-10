// 移动端海报截图：把手机/平板 UI 在浏览器里跑起来，摆出几个场景逐张截下来，
// 给 scripts/posters/src/08-mobile.html 用。
//
//   npm run build -w @sumi/mobile        # 先出 dist
//   node scripts/posters/capture-mobile-shots.mjs            # 三种语言
//   node scripts/posters/capture-mobile-shots.mjs zh-Hans    # 只截某一种
//
// 演示书来自 make-demo-books.mjs（/tmp/sumi-poster-demo/books），与桌面海报同一套。
// 浏览器回落的「导入文件」用的是隐藏 <input type=file>，这里用 Playwright 的
// filechooser 直接喂文件，走的是真实导入流程（解析、缩略图、标签都在）。
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = resolve('apps/mobile/dist');
const BOOKS = '/tmp/sumi-poster-demo/books';
const OUT = resolve('scripts/posters/shots');
const LANGS = ['zh-Hans', 'en', 'ja'];

const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const langs = want.length ? want : LANGS;

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`✗ 没有前端产物：${DIST}\n  先运行 npm run build -w @sumi/mobile`);
  process.exit(1);
}
const books = existsSync(BOOKS) ? readdirSync(BOOKS).filter((f) => f.endsWith('.mcomic')).map((f) => join(BOOKS, f)) : [];
if (!books.length) {
  console.error(`✗ 没有演示书：${BOOKS}\n  先运行 node scripts/posters/make-demo-books.mjs`);
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

/** dist 静态服务（不用 vite，产物是现成的，起个静态服务器更稳） */
function serve() {
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const path = join(DIST, url === '/' ? 'index.html' : url);
    if (!path.startsWith(DIST) || !existsSync(path)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ server, port: server.address().port })));
}

/** 手机竖屏（iPhone 15 尺寸）与平板竖屏两种画布 */
const DEVICES = [
  { key: 'phone', width: 390, height: 844, dpr: 3 },
  { key: 'tablet', width: 834, height: 1112, dpr: 2 },
];

const { server, port } = await serve();
const browser = await chromium.launch({ executablePath: CHROME });
const base = `http://127.0.0.1:${port}/`;

for (const lang of langs) {
  console.log(`\n[${lang}]`);
  for (const dev of DEVICES) {
    const context = await browser.newContext({
      viewport: { width: dev.width, height: dev.height },
      deviceScaleFactor: dev.dpr,
      isMobile: dev.key === 'phone',
      hasTouch: true,
      colorScheme: 'light',
    });
    await context.addInitScript(
      ([l]) => {
        localStorage.setItem('sumi.lang', l);
        localStorage.setItem('sumi:theme', 'light');
      },
      [lang],
    );
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    // 导入：隐藏 input 触发 filechooser，直接喂演示书
    const chooser = new Promise((done) => page.once('filechooser', done));
    await page.goto(base, { waitUntil: 'load' });
    // 空书架会直接给出「导入文件 / 导入文件夹」两个按钮，比去点 FAB 稳
    await page.waitForSelector('.m-empty-actions .m-btn', { timeout: 45_000 });
    await page.locator('.m-empty-actions .m-btn').first().click();
    const fc = await chooser;
    await fc.setFiles(books);
    await page.waitForFunction(() => document.querySelectorAll('.m-card').length >= 8, null, { timeout: 120_000 });
    // 缩略图解码完、导入提示消失
    await page.waitForFunction(
      () => [...document.querySelectorAll('.m-card img')].every((i) => i.complete),
      null,
      { timeout: 60_000 },
    );
    // 给几本打上标签，让顶部的标签条与「更多」出现（和桌面海报一致）
    await page.evaluate(async () => {
      const RULES = [
        [/^冬の余光/, ['冬']],
        [/^夏の残響/, ['夏']],
        [/短編集|画集/, ['短篇']],
      ];
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open('sumi');
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const items = await new Promise((res, rej) => {
        const q = db.transaction('items').objectStore('items').getAll();
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const tx = db.transaction('items', 'readwrite');
      const store = tx.objectStore('items');
      for (const it of items) {
        const tags = RULES.filter(([re]) => re.test(it.title ?? it.ref?.name ?? '')).flatMap(([, t]) => t);
        if (tags.length) store.put({ ...it, tags }, it.id);
      }
      await new Promise((res) => (tx.oncomplete = res));
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelectorAll('.m-card').length >= 8, null, { timeout: 60_000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.m-card img')].every((i) => i.complete),
      null,
      { timeout: 60_000 },
    );
    // 导入提示不该出现在海报里
    await page.waitForFunction(() => !document.querySelector('.m-toast'), null, { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(700);

    const dir = join(OUT, lang);
    mkdirSync(dir, { recursive: true });
    const shot = async (name) => {
      await page.screenshot({ path: join(dir, `${name}.png`), timeout: 30_000 });
      console.log(`  ${lang}/${name}.png`);
    };
    await shot(`mobile-${dev.key}`);

    // 阅读器：点第一本，等页面渲染出来
    await page.locator('.m-card').first().click();
    await page.waitForSelector('.sumi-reader', { timeout: 60_000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.sumi-reader img')].every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 60_000 },
    ).catch(() => {});
    await page.waitForTimeout(900);
    await shot(`mobile-${dev.key}-reader`);
    await context.close();
  }
}

await browser.close();
server.close();
console.log(`\n截图在 ${OUT}`);
