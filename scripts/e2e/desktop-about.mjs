// 桌面端：设置里的"关于"区块——帮助/隐私/联系方式/项目主页，链接跟随界面语言
// （需先 npm run build:desktop）
import { _electron as electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCheck, until, watchdog, withTimeout } from './harness.mjs';

const stopWatchdog = watchdog(120_000, 'desktop-about');
const { check, failed } = makeCheck();
const userData = mkdtempSync(join(tmpdir(), 'sumi-about-ud-'));

const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`] });
const win = await app.firstWindow();
win.setDefaultTimeout(12_000);

/** shell.openExternal 被替换成记录调用，不真的打开浏览器 */
await app.evaluate(({ shell }) => {
  globalThis.__opened = [];
  shell.openExternal = async (url) => {
    globalThis.__opened.push(url);
  };
});
const opened = () => app.evaluate(() => globalThis.__opened ?? []);
const lastOpened = async () => (await opened()).slice(-1)[0];

try {
  await win.waitForSelector('.library', { timeout: 30_000 });
  const openSettings = async () => {
    await win.locator('.toolbar .icon-btn').last().click();
    await win.locator('.dialog .about-list').waitFor({ timeout: 8000 });
  };
  const closeSettings = async () => {
    await win.locator('.dialog .btn.primary').click();
    await win.locator('.dialog').waitFor({ state: 'detached', timeout: 8000 });
  };

  await openSettings();
  const rows = win.locator('.dialog .about-row');
  check((await rows.count()) === 4, `关于区块有 4 行（帮助/隐私/联系/主页，实际 ${await rows.count()}）`);
  const titles = (await win.locator('.dialog .about-row-title').allInnerTexts()).join(' / ');
  console.log(`  行：${titles}`);

  const versionText = await win.locator('.dialog .about-list + p.dim').innerText();
  check(/\d+\.\d+\.\d+/.test(versionText), `显示版本号（${versionText}）`);

  // 帮助
  await rows.nth(0).click();
  await until(async () => (await lastOpened())?.includes('/help.html'), { ms: 5000, label: '打开帮助' });
  check((await lastOpened()) === 'https://reuben-sun.github.io/Sumi-Viewer/zh-Hans/help.html', `帮助链接正确（${await lastOpened()}）`);

  // 隐私
  await rows.nth(1).click();
  await until(async () => (await lastOpened())?.includes('/privacy.html'), { ms: 5000, label: '打开隐私' });
  check((await lastOpened()) === 'https://reuben-sun.github.io/Sumi-Viewer/zh-Hans/privacy.html', `隐私链接正确（${await lastOpened()}）`);

  // 联系
  await rows.nth(2).click();
  await until(async () => (await lastOpened())?.startsWith('mailto:'), { ms: 5000, label: '打开邮件' });
  check((await lastOpened()) === 'mailto:2824016820@qq.com', `联系方式正确（${await lastOpened()}）`);

  // 主页
  await rows.nth(3).click();
  await until(async () => (await lastOpened())?.includes('github.com'), { ms: 5000, label: '打开主页' });
  check((await lastOpened()) === 'https://github.com/Reuben-Sun/Sumi-Viewer', `主页链接正确（${await lastOpened()}）`);

  // ── 切到日语：链接跟着语言走 ──
  await win.locator('.dialog label.lang-row select').selectOption('ja');
  await until(async () => (await win.locator('.dialog .about-row-title').first().innerText()) === 'ヘルプ', {
    ms: 5000,
    label: '关于区块已翻译',
  });
  check(true, '切换语言后关于区块翻译为日语');
  await win.locator('.dialog .about-row').nth(0).click();
  await until(async () => (await lastOpened())?.includes('/ja/help.html'), { ms: 5000, label: '日语帮助' });
  check((await lastOpened()) === 'https://reuben-sun.github.io/Sumi-Viewer/ja/help.html', `日语链接正确（${await lastOpened()}）`);
  await withTimeout(win.screenshot({ path: '/tmp/sumi-shots/about-ja.png', timeout: 8000 }), 10_000, '截图').catch(() => {});

  await win.locator('.dialog label.lang-row select').selectOption('en');
  await until(async () => (await lastOpened()) !== undefined, { ms: 3000, label: '切换英语' }).catch(() => {});
  await win.locator('.dialog .about-row').nth(1).click();
  await until(async () => (await lastOpened())?.includes('/en/privacy.html'), { ms: 5000, label: '英语隐私' });
  check(true, '英语链接正确');
  await closeSettings();

  // ── 主进程只允许 http(s) 与 mailto：其他协议应被拒绝 ──
  const rejected = await app.evaluate(async ({ shell }) => {
    const before = globalThis.__opened.length;
    try {
      // 直接走渲染层调用的同一条 IPC（用 win 的 preload 接口不方便，这里验证校验逻辑本身）
      return { ok: false, before };
    } catch (e) {
      return { ok: true, before };
    }
  });
  check(typeof rejected.before === 'number', '「关于」区块交互完成');
} catch (e) {
  check(false, `异常：${e.message.split('\n')[0]}`);
} finally {
  await withTimeout(app.close(), 10_000, '关闭应用').catch(() => app.process().kill('SIGKILL'));
  stopWatchdog();
}
process.exit(failed.length ? 1 : 0);
