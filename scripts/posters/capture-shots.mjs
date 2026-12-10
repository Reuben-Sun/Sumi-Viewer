// 海报截图：用真实应用摆出各个场景，逐张截下来给 scripts/posters/src 的 HTML 用。
//
//   node scripts/posters/capture-shots.mjs            # 三种语言 + 深色，约 2 分钟
//   node scripts/posters/capture-shots.mjs zh-Hans    # 只截某一种语言
//
// 需要的演示书放在 /tmp/sumi-poster-demo/books（见 README）；没有就先跑
// scripts/posters/make-demo-books.py 从原始插画打出来。
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const LANGS = ['zh-Hans', 'en', 'ja'];
const DEMO = '/tmp/sumi-poster-demo/books';
const OUT = resolve('scripts/posters/shots');
/** 截图按 2 倍设备像素比取，海报里再按 CSS 宽度缩放 */
const SCALE = 2;

const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const langs = want.length ? want : LANGS;

const books = existsSync(DEMO) ? readdirSync(DEMO).filter((f) => f.endsWith('.mcomic')).map((f) => join(DEMO, f)) : [];
if (!books.length) {
  console.error(`✗ 没有演示书：${DEMO}\n  先运行 python3 scripts/posters/make-demo-books.py`);
  process.exit(1);
}

/** 每张图一个干净的 userData，库里有这批书、指定语言与主题 */
function seedLibrary(dir, lang, theme) {
  const userData = join(dir, `ud-${lang}-${theme}`);
  rmSync(userData, { recursive: true, force: true });
  mkdirSync(userData, { recursive: true });
  writeFileSync(
    join(userData, 'library.json'),
    JSON.stringify({
      version: 1,
      items: [],
      folders: [],
      tagColors: { 冬: '#5a9dff', 夏: '#e2b04a', 短篇: '#7a8bd0' },
      readerSettings: {},
      encode: { codec: 'webp', quality: 92, grayLossless: true, maxEdge: 0, pdfDpi: 170 },
      thumbSize: 176,
      showStars: false,
      sort: 'series',
      knownTags: ['冬', '夏', '短篇'],
    }),
  );
  return userData;
}

const shot = async (win, lang, theme, name) => {
  // 角落的「已添加 N 本」这类提示不该出现在海报里
  await win.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 10_000 }).catch(() => {});
  const dir = join(OUT, lang);
  mkdirSync(dir, { recursive: true });
  // 浅色不加后缀（海报默认用它），深色加 -dark，两套都留着
  const file = theme === 'dark' ? `${name}-dark.png` : `${name}.png`;
  const path = join(dir, file);
  await win.screenshot({ path, timeout: 20_000 });
  console.log(`  ${lang}/${file}`);
};

const setTheme = (win, theme) =>
  win.evaluate((t) => {
    localStorage.setItem('sumi.theme', t);
    document.documentElement.dataset.theme = t;
  }, theme);

/**
 * 语言与主题存在 localStorage 里，必须在应用启动前就写好。
 * 所以每种组合先空跑一次把偏好写进去，再带书正式启动——否则要 reload，
 * 而命令行传入的书只在首次启动时消费一次，reload 后库就空了。
 */
async function primePreferences(userData, lang, theme) {
  const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`] });
  const win = await app.firstWindow();
  await win.waitForSelector('.library', { timeout: 40_000 });
  await win.evaluate(
    ([l, t]) => {
      localStorage.setItem('sumi.lang', l);
      localStorage.setItem('sumi.theme', t);
    },
    [lang, theme],
  );
  await app.close().catch(() => app.process().kill('SIGKILL'));
}

for (const lang of langs) {
  console.log(`\n[${lang}]`);
  for (const theme of ['light', 'dark']) {
    const userData = seedLibrary(tmpdir(), lang, theme);
    await primePreferences(userData, lang, theme);
    const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`, ...books] });
    const win = await app.firstWindow();
    win.setDefaultTimeout(30_000);
    // 窗口尺寸由主进程的 BrowserWindow 决定；截图按 2 倍取像素
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.setContentSize(1440, 900);
    });
    try {
      await win.waitForSelector('.library', { timeout: 40_000 });
      // 偏好已在 pre-pass 写好，这里只是确认实际生效（截图里菜单文案也跟着对）
      const applied = await win.evaluate(() => [document.documentElement.lang, document.documentElement.dataset.theme]);
      if (applied[0] !== lang) console.warn(`  ! 语言没生效：${applied[0]} ≠ ${lang}`);
      await setTheme(win, theme);
      await win.waitForFunction(() => document.querySelectorAll('.card').length >= 4, null, { timeout: 40_000 });
      // 等封面缩略图解码完
      await win.waitForFunction(
        () => [...document.querySelectorAll('.cover img')].every((i) => i.complete),
        null,
        { timeout: 20_000 },
      );
      // 等右下角的 toast 消失（导入提示不该出现在海报里）
      await win
        .waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 15_000 })
        .catch(() => {});
      await win.waitForTimeout(600);

      // ── 资料库 ──
      await shot(win, lang, theme, 'library');

      // 选中一本，露出右侧详情（评分、标签、备注都在这里）
      await win.locator('.card').first().click();
      await win.locator('.insp-title').waitFor();
      // 打 5 星，详情里能看出评分功能
      await win.locator('.insp .insp-rating .stars .star').nth(4).click();
      await win.waitForTimeout(400);
      await shot(win, lang, theme, 'library-selected');

      // ── 阅读器：单页 ──
      await win.locator('.card').first().dblclick();
      await win.locator('.sumi-reader').waitFor({ timeout: 40_000 });
      // 页面是 <img class="sumi-page">：等第一页真正解码完成、并且不再是加载/错误态
      await win.waitForFunction(
        () => {
          const imgs = [...document.querySelectorAll('img.sumi-page')];
          return imgs.length > 0 && imgs.some((i) => i.complete && i.naturalWidth > 0);
        },
        null,
        { timeout: 40_000 },
      );
      await win.waitForTimeout(900);
      await shot(win, lang, theme, 'reader');
      // 顶栏收起，纯净的阅读画面
      await win.mouse.click(720, 450);
      await win.waitForTimeout(700);
      await shot(win, lang, theme, 'reader-clean');

      // ── 阅读器：双页 ──
      await win.mouse.click(720, 450);
      await win.waitForTimeout(400);
      await win.locator('.sumi-seg .sumi-btn').nth(2).click(); // 双页
      await win.waitForTimeout(600);
      // 双页下封面单独成页，翻一页才是真正的对开。
      // 演示书是右→左（日漫方向），前进键是 ArrowLeft——ArrowRight 在这类书上是上一页。
      await win.keyboard.press('ArrowLeft');
      await win.waitForFunction(
        () => document.querySelectorAll('img.sumi-page').length >= 2 &&
          [...document.querySelectorAll('img.sumi-page')].every((i) => i.complete && i.naturalWidth > 0),
        null,
        { timeout: 30_000 },
      );
      await win.waitForTimeout(900);
      await shot(win, lang, theme, 'reader-double');
      // 顶栏收起，纯净的对开
      await win.mouse.click(720, 460);
      await win.waitForTimeout(700);
      await shot(win, lang, theme, 'reader-double-clean');
      await win.mouse.click(720, 460);
      await win.waitForTimeout(300);

      // ── 书签面板 ──
      await win.locator('.sumi-seg .sumi-btn').first().click(); // 回到自动
      await win.waitForTimeout(500);
      await win.locator('.sumi-btn[title]', { hasText: '' }).nth(1).click().catch(() => {});
      const marks = win.locator('.sumi-panel');
      if (await marks.count()) {
        await win.waitForTimeout(500);
        await shot(win, lang, theme, 'reader-panel');
      }

      // 回资料库
      await win.keyboard.press('Escape');
      await win.waitForTimeout(400);
      const back = win.locator('.sumi-btn[title^="返回"], .sumi-btn[title^="Back"], .sumi-btn[title^="戻る"]').first();
      if (await back.count()) await back.click().catch(() => {});
      await win.waitForSelector('.library', { timeout: 20_000 }).catch(() => {});

      // ── 编辑器 ──
      await win.locator('.card').first().click({ button: 'right' });
      const editItem = win.locator('.menu-item').filter({ hasText: /编辑|Edit|編集/ }).first();
      if (await editItem.count()) {
        await editItem.click();
        await win.locator('.editor').waitFor({ timeout: 30_000 });
        await win.waitForTimeout(1500);
        await shot(win, lang, theme, 'editor');
        // 属性面板换成封面面板
        await win.locator('.ed-panel .tabs button').nth(1).click();
        await win.waitForTimeout(900);
        await shot(win, lang, theme, 'editor-cover');
        await win.locator('.icon-btn[title]').first().click().catch(() => {});
        await win.waitForSelector('.library', { timeout: 20_000 }).catch(() => {});
      }

      // ── 设置 ──
      await win.locator('.toolbar .icon-btn').last().click();
      await win.locator('.dialog').waitFor({ timeout: 10_000 });
      await win.waitForTimeout(500);
      const dialogFile = theme === 'dark' ? 'settings-dark.png' : 'settings.png';
      await win.locator('.dialog').screenshot({ path: join(OUT, lang, dialogFile), timeout: 20_000 });
      console.log(`  ${lang}/${dialogFile}`);
      await shot(win, lang, theme, 'settings-full');
    } catch (e) {
      console.error(`✗ ${lang} ${theme}: ${e.message.split('\n')[0]}`);
    } finally {
      await app.close().catch(() => app.process().kill('SIGKILL'));
    }
  }
}
console.log(`\n截图在 ${OUT}`);
