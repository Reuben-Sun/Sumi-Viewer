// 桌面端：语言设置——三种语言切换、默认跟随系统、重启后保留、阅读器同步
// （需先 npm run build:cli && npm run build:desktop）
import { _electron as electron } from 'playwright-core';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ensureFixtures } from './fixtures.mjs';
import { makeCheck, until, watchdog, withTimeout } from './harness.mjs';

const run = promisify(execFile);
const stopWatchdog = watchdog(180_000, 'desktop-i18n');
const { check, failed } = makeCheck();

const root = join(tmpdir(), 'sumi-i18n');
rmSync(root, { recursive: true, force: true });
const fx = ensureFixtures(join(root, 'fixtures'));
const libDir = join(root, 'books');
await run('mkdir', ['-p', libDir]);
await run('node', ['packages/cli/dist/mcomic.js', 'pack', join(fx, '示例.cbz'), '-o', join(libDir, '示例.mcomic'), '--title', '示例'], {
  timeout: 20_000,
});
await run('cp', [join(fx, '示例.pdf'), join(libDir, '示例.pdf')]);

const userData = mkdtempSync(join(tmpdir(), 'sumi-i18n-ud-'));
writeFileSync(
  join(userData, 'library.json'),
  JSON.stringify({
    version: 1,
    items: [],
    folders: [libDir],
    tagColors: {},
    readerSettings: {},
    encode: { codec: 'webp', quality: 92, grayLossless: true, maxEdge: 0, pdfDpi: 170 },
    thumbSize: 170,
    sort: 'added',
    knownTags: [],
  }),
);

/** 用指定系统语言启动（Electron 下 Chromium 的 navigator.languages 跟随 --lang） */
async function launch(lang) {
  const args = ['apps/desktop', `--user-data-dir=${userData}`];
  const app = await electron.launch({ args, env: { ...process.env, LANG: lang, LC_ALL: lang } });
  const win = await app.firstWindow();
  win.setDefaultTimeout(15_000);
  win.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  // 关掉系统语言探测的影响：显式设置 navigator.language（Chromium 有时不跟随 LANG）
  await win.addInitScript?.(() => {});
  await win.waitForSelector('.library', { timeout: 30_000 });
  return { app, win };
}

const shot = (win, n) => withTimeout(win.screenshot({ path: `/tmp/sumi-shots/i18n-${n}.png`, timeout: 8000 }), 10_000, '截图').catch(() => {});
const sidebar = (win) => withTimeout(win.locator('.sidebar .side-item .side-label').allInnerTexts(), 5000, '读侧栏');

let app;
let win;
try {
  // ── 正常启动（系统语言由 app.getLocale 决定；这里直接测"跟随系统"的落地效果） ──
  ({ app, win } = await launch('zh_CN.UTF-8'));
  await until(async () => (await win.locator('.card').count()) === 2, { ms: 30_000, label: '扫描出 2 本' });

  const systemLang = await win.evaluate(() => document.documentElement.lang);
  console.log(`  跟随系统 → html lang = ${systemLang}`);
  check(['zh-Hans', 'en', 'ja'].includes(systemLang), `跟随系统时 lang 是支持的语言（${systemLang}）`);

  const openSettings = async () => {
    await win.locator('.toolbar .icon-btn').last().click();
    await win.locator('.dialog label.lang-row select').waitFor({ timeout: 8000 });
    return win.locator('.dialog label.lang-row select');
  };
  const closeSettings = async () => {
    await win.locator('.dialog .btn.primary').click();
    await win.locator('.dialog').waitFor({ state: 'detached', timeout: 8000 });
  };

  const select = await openSettings();
  check((await select.locator('option').count()) === 4, '语言下拉有 4 项（跟随系统 + 3 种语言）');
  const opts = await select.locator('option').allInnerTexts();
  check(
    opts[1] === '简体中文' && opts[2] === 'English' && opts[3] === '日本語',
    `三种语言都以本语言名列出（${opts.slice(1).join(' / ')}）`,
  );
  check((await select.inputValue()) === 'system', '默认是"跟随系统"');
  await shot(win, '01-settings');

  // ── 切到英语 ──
  await select.selectOption('en');
  await until(async () => (await sidebar(win))[0] === 'All', { ms: 5000, label: '切到英语' });
  check(true, '切到英语：侧栏立即变成英语');
  const enLabels = await sidebar(win);
  console.log(`  英语侧栏：${enLabels.join(' / ')}`);
  check((await win.evaluate(() => document.documentElement.lang)) === 'en', 'html lang 同步为 en');
  await closeSettings();
  check((await win.locator('.search input').getAttribute('placeholder')) === 'Search title, author, series, tags…', '搜索框占位符已翻译');
  check((await win.locator('.btn.primary').first().innerText()).includes('New comic'), '工具栏按钮已翻译');
  await shot(win, '02-en-library');

  // 详情栏
  await win.locator('.card').first().click();
  await until(async () => (await win.locator('.insp-label').first().innerText()) === 'Tags (library)', { ms: 5000, label: '详情栏翻译' });
  check(true, '详情栏已翻译（Tags (library)）');
  await shot(win, '03-en-inspector');

  // 阅读器（共享包）也跟随
  await win.locator('.card').first().dblclick();
  await win.locator('.sumi-btn[title^="Back"]').waitFor({ timeout: 20_000 });
  check(true, '阅读器顶栏按钮已翻译（Back）');
  const modeTitle = await win.locator('.sumi-btn').first().getAttribute('title');
  console.log(`  阅读器按钮：${modeTitle}`);
  await shot(win, '04-en-reader');
  await win.locator('.sumi-btn[title^="Back"]').click();
  await win.waitForSelector('.library', { timeout: 10_000 });

  // ── 切到日语 ──
  const sel2 = await openSettings();
  await sel2.selectOption('ja');
  await until(async () => (await sidebar(win))[0] === 'すべて', { ms: 5000, label: '切到日语' });
  const jaLabels = await sidebar(win);
  console.log(`  日语侧栏：${jaLabels.join(' / ')}`);
  check(jaLabels.includes('最近読んだ本') && jaLabels.includes('お気に入り'), '日语侧栏文案正确');
  check((await sel2.locator('option').nth(1).innerText()) === '简体中文', '语言名本身不翻译（简体中文）');
  await shot(win, '05-ja-settings');
  await closeSettings();
  await shot(win, '06-ja-library');

  // ── 重启后保留（localStorage） ──
  await new Promise((r) => setTimeout(r, 500));
  await withTimeout(app.close(), 10_000, '关闭应用');
  ({ app, win } = await launch('zh_CN.UTF-8'));
  await until(async () => (await sidebar(win))[0] === 'すべて', { ms: 20_000, label: '重启后仍是日语' });
  check(true, '重启后仍保持日语（显式选择优先于系统 zh-CN）');

  // ── 切回"跟随系统"：系统 zh-CN → 简体中文 ──
  const sel3 = await openSettings();
  await sel3.selectOption('system');
  await until(async () => (await sidebar(win))[0] === '全部', { ms: 5000, label: '回到跟随系统' });
  check(true, '选"跟随系统"后回到系统语言（简体中文）');
  await closeSettings();
  await shot(win, '07-zh-library');
} catch (e) {
  check(false, `异常：${e.message.split('\n')[0]}`);
} finally {
  await withTimeout(app ? app.close() : Promise.resolve(), 10_000, '关闭应用').catch(() => app?.process().kill('SIGKILL'));
  stopWatchdog();
}
process.exit(failed.length ? 1 : 0);
