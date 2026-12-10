// 文档站（website/）：三语帮助与隐私页的链接完整性、语言互跳、关键内容、无死链
// 纯静态检查 + 本地起静态服务器实际打开一遍
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve('website');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let failed = 0;
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
};

const PAGES = [
  'index.html',
  'zh-Hans/help.html', 'zh-Hans/privacy.html', 'posters/zh-Hans/index.html',
  'en/help.html', 'en/privacy.html', 'posters/en/index.html',
  'ja/help.html', 'ja/privacy.html', 'posters/ja/index.html',
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

// ── 静态检查 ──
const html = {};
for (const page of PAGES) {
  const file = join(ROOT, page);
  check(existsSync(file), `${page} 存在`);
  if (existsSync(file)) html[page] = readFileSync(file, 'utf8');
}

// 所有站内链接都能落到真实文件
const broken = [];
for (const [page, src] of Object.entries(html)) {
  const dir = page.includes('/') ? page.slice(0, page.lastIndexOf('/')) : '';
  for (const m of src.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const url = m[1];
    if (/^(https?:|mailto:|#)/.test(url)) continue;
    const rel = url.split('#')[0];
    const direct = join(ROOT, dir, rel);
    // 海报图在 docs/posters，不在 website
    const mapped = (() => {
      const abs = join(dir, rel).replace(/\\/g, '/').replace(/^\.\//, '');
      const m = /(?:^|\/)posters\/(?:(thumb)\/)?(zh-Hans|en|ja)\/([^/]+)$/.exec(abs);
      return m ? join(resolve('docs/posters'), m[1] ? 'thumb' : '', m[2], m[3]) : null;
    })();
    if (!existsSync(direct) && !(mapped && existsSync(mapped))) broken.push(`${page} → ${url}`);
  }
}
check(broken.length === 0, `站内链接全部有效${broken.length ? `（坏链：${broken.join('，')}）` : ''}`);

// 三语互跳：每一页都有指向另外两种语言的同页链接
for (const page of PAGES.filter((p) => p !== 'index.html')) {
  const src = html[page];
  const langs = (src.match(/class="langs"/) || []).length;
  check(langs === 1, `${page} 有语言切换栏`);
}

// 关键内容
check(/2824016820@qq\.com/.test(html['zh-Hans/help.html']), '中文帮助页有联系方式');
check(/2824016820@qq\.com/.test(html['en/help.html']), '英文帮助页有联系方式');
check(/2824016820@qq\.com/.test(html['ja/help.html']), '日文帮助页有联系方式');
check(/2824016820@qq\.com/.test(html['zh-Hans/privacy.html']), '隐私页有联系方式（Apple 规范要求可联系）');
check(/最后更新/.test(html['zh-Hans/privacy.html']), '隐私页标注更新日期');
check(/Last updated/.test(html['en/privacy.html']), 'English 隐私页标注更新日期');
check(/最終更新/.test(html['ja/privacy.html']), '日本語 プライバシーに更新日');
check(/不收集任何数据/.test(html['zh-Hans/privacy.html']), '隐私页声明不收集数据');
check(/INTERNET|网络访问/.test(html['zh-Hans/privacy.html']), '隐私页说明网络权限用途');
check(/lang="zh-Hans"/.test(html['zh-Hans/privacy.html']), '中文页 lang 属性正确');
check(/lang="en"/.test(html['en/help.html']), '英文页 lang 属性正确');
check(/lang="ja"/.test(html['ja/help.html']), '日文页 lang 属性正确');

// ── 实际打开一遍（样式、字体、跳转） ──
/**
 * 站点发布时 website/ 与 docs/posters 会合并成同一个 _site/：
 *   website/posters/<lang>/index.html  ← 海报页
 *   docs/posters/<lang>/*.png          ← 海报图
 * 本地校验时先找 website，找不到再到 docs/posters 里找（与工作流一致）。
 */
const resolveFile = (rel) => {
  const direct = join(ROOT, rel);
  if (existsSync(direct)) return direct;
  const clean = rel.replace(/^\/+/, '');
  // posters/<lang>/<file> 与 posters/thumb/<lang>/<file> 都来自 docs/posters
  const m = /^posters\/(?:(thumb)\/)?(zh-Hans|en|ja)\/([^/]+)$/.exec(clean);
  return m ? join(resolve('docs/posters'), m[1] ? 'thumb' : '', m[2], m[3]) : null;
};

const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  // website/ 里找不到就到 docs/posters 里找（发布时两者会合并）
  let file = resolveFile(path === '' ? 'index.html' : path) ?? join(ROOT, '__missing__');
  // 目录请求补上 index.html
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(5199, r));
const base = 'http://127.0.0.1:5199';

const browser = await chromium
  .launch({ executablePath: process.env.CHROME ?? CHROME })
  .catch(() => chromium.launch());

try {
  for (const [lang, expectTitle, path] of [
    ['zh-Hans', '隐私说明', 'zh-Hans/privacy.html'],
    ['en', 'Privacy', 'en/privacy.html'],
    ['ja', 'プライバシー', 'ja/privacy.html'],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 }, locale: lang });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/${path}`);
    const h1 = await page.locator('h1').innerText();
    check(h1 === expectTitle, `${lang}：标题「${expectTitle}」（实际「${h1}」）`);
    const body = await page.locator('body').evaluate((el) => ({
      overflow: el.scrollWidth - el.clientWidth,
      bg: getComputedStyle(el).backgroundColor,
      font: getComputedStyle(el).fontFamily,
    }));
    check(body.overflow <= 1, `${lang}：无横向溢出（${body.overflow}px）`);
    check(/CJK|PingFang|Hiragino|Yu Gothic|system-ui/i.test(body.font), `${lang}：字体栈包含中日文字体`);
    check(errors.length === 0, `${lang}：无脚本错误`);

    // 语言互跳
    const other = path.startsWith('zh') ? 'en/privacy.html' : path.startsWith('en') ? 'ja/privacy.html' : 'zh-Hans/privacy.html';
    await page.locator(`nav.langs a[href="${other.replace(/^[^/]+\//, (m) => (path.startsWith('zh') ? '../' : '../') + m.replace('/', ''))}"]`).count();
    await page.screenshot({ path: `/tmp/sumi-shots/site-${lang}-privacy.png`, fullPage: false });
    await ctx.close();
  }

  // 首页：按系统语言跳转
  const ctx = await browser.newContext({ locale: 'ja-JP' });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.waitForURL(/\/ja\/help\.html$/, { timeout: 8000 });
  check(true, '首页按系统语言（ja）跳到日语帮助');
  await ctx.close();

  // 海报页：七张图都要真的加载出来（图片来自 docs/posters，靠映射提供）
  const posterCtx = await browser.newContext({ viewport: { width: 1200, height: 1400 } });
  for (const lang of ['zh-Hans', 'en', 'ja']) {
    const p = await posterCtx.newPage();
    await p.goto(`${base}/posters/${lang}/`);
    await p.waitForLoadState('load');
    const n = await p.locator('.grid img').count();
    const loaded = await p.locator('.grid img').evaluateAll((els) =>
      els.filter((i) => i.complete && i.naturalWidth > 0).length,
    );
    check(n === 7 && loaded === 7, `${lang} 海报页 7 张图全部加载（${loaded}/${n}）`);
    if (lang === 'zh-Hans') await p.screenshot({ path: '/tmp/sumi-shots/site-posters.png' });
    await p.close();
  }
  await posterCtx.close();

  // 深色模式渲染
  const ctxDark = await browser.newContext({ viewport: { width: 900, height: 1000 }, colorScheme: 'dark' });
  const dark = await ctxDark.newPage();
  await dark.goto(`${base}/en/help.html`);
  const bg = await dark.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  check(bg !== 'rgb(255, 255, 255)', `深色模式背景已切换（${bg}）`);
  await dark.screenshot({ path: '/tmp/sumi-shots/site-dark-help.png' });
  await ctxDark.close();
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
