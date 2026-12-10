// 桌面端：macOS 顶部菜单栏——关于 / 偏好设置 / 文件 / 帮助（含帮助与隐私链接）
// 菜单语言跟随界面语言；⌘, 打开设置；阅读器里按 ⌘, 也能回到资料库打开设置
import { _electron as electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCheck, until, watchdog, withTimeout } from './harness.mjs';

const stopWatchdog = watchdog(120_000, 'desktop-menu');
const { check, failed } = makeCheck();
const userData = mkdtempSync(join(tmpdir(), 'sumi-menu-ud-'));

const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`] });
const win = await app.firstWindow();
win.setDefaultTimeout(12_000);

await app.evaluate(({ shell }) => {
  globalThis.__opened = [];
  shell.openExternal = async (url) => {
    globalThis.__opened.push(url);
  };
});

/** 读菜单结构：顶层 label 与子项 label/shortcut */
const readMenu = () =>
  app.evaluate(({ Menu }) => {
    const acc = (i) => (i.accelerator ? String(i.accelerator) : '');
    return Menu.getApplicationMenu().items.map((top) => ({
      label: top.label,
      role: top.role,
      items: (top.submenu?.items ?? []).map((i) => ({ label: i.label, role: i.role, acc: acc(i), type: i.type })),
    }));
  });

/** 点击某个菜单项（按顶层 label 与子项 label 查找） */
const clickMenu = (topLabel, itemLabel) =>
  app.evaluate(
    ({ Menu }, [t, i]) => {
      const top = Menu.getApplicationMenu().items.find((x) => x.label === t);
      if (!top) throw new Error(`没有顶层菜单：${t}`);
      const item = top.submenu.items.find((x) => x.label === i);
      if (!item) throw new Error(`没有菜单项：${t} → ${i}`);
      item.click();
      return true;
    },
    [topLabel, itemLabel],
  );

const lastOpened = async () => (await app.evaluate(() => globalThis.__opened ?? [])).slice(-1)[0];

try {
  await win.waitForSelector('.library', { timeout: 30_000 });

  const menu = await readMenu();
  const tops = menu.map((m) => m.label);
  console.log(`  顶层菜单：${tops.join(' / ')}`);

  check(tops[0] === 'Sumi Viewer', `第一个菜单是应用名（${tops[0]}）`);
  check(tops.includes('文件') && tops.includes('编辑') && tops.includes('显示') && tops.includes('窗口') && tops.includes('帮助'), '文件/编辑/显示/窗口/帮助 齐全');

  const appItem = menu[0];
  const appLabels = appItem.items.map((i) => i.label);
  console.log(`  应用菜单：${appLabels.filter(Boolean).join(' / ')}`);
  check(appLabels[0] === '关于 Sumi Viewer', '应用菜单第一项是「关于」');
  const prefs = appItem.items.find((i) => i.label === '偏好设置…');
  check(!!prefs, '应用菜单有「偏好设置…」');
  check(prefs?.acc === 'Cmd+,', `偏好设置快捷键是 ⌘,（${prefs?.acc}）`);
  check(appItem.items.some((i) => i.label === '退出 Sumi Viewer'), '有「退出」');

  const help = menu.find((m) => m.label === '帮助');
  const helpLabels = help.items.map((i) => i.label);
  console.log(`  帮助菜单：${helpLabels.join(' / ')}`);
  check(helpLabels[0] === 'Sumi Viewer 帮助', '帮助菜单第一项是「帮助」');
  check(helpLabels.includes('隐私说明'), '帮助菜单有「隐私说明」');
  check(helpLabels.some((l) => l?.includes('2824016820@qq.com')), '帮助菜单显示联系方式');

  const file = menu.find((m) => m.label === '文件');
  check(file.items.some((i) => i.acc === 'CmdOrCtrl+O'), '文件菜单有「打开…」⌘O');
  check(file.items.some((i) => i.acc === 'CmdOrCtrl+N'), '文件菜单有「新建漫画」⌘N');

  // ── 点击帮助 / 隐私：打开线上地址 ──
  await clickMenu('帮助', 'Sumi Viewer 帮助');
  await until(async () => (await lastOpened())?.includes('/zh-Hans/help.html'), { ms: 5000, label: '菜单打开帮助' });
  check(true, `帮助打开的是中文帮助页（${await lastOpened()}）`);
  await clickMenu('帮助', '隐私说明');
  await until(async () => (await lastOpened())?.includes('/zh-Hans/privacy.html'), { ms: 5000, label: '菜单打开隐私' });
  check(true, '隐私打开的是中文隐私页');
  await clickMenu('帮助', helpLabels.find((l) => l?.includes('2824016820@qq.com')));
  await until(async () => (await lastOpened())?.startsWith('mailto:'), { ms: 5000, label: '菜单打开邮件' });
  check((await lastOpened()) === 'mailto:2824016820@qq.com', '联系方式是 mailto');

  // ── ⌘, 打开设置（菜单项触发） ──
  await clickMenu('Sumi Viewer', '偏好设置…');
  await win.locator('.dialog').waitFor({ timeout: 8000 });
  check(true, '菜单「偏好设置…」打开设置对话框');
  await win.locator('.dialog .btn.primary').click();
  await win.locator('.dialog').waitFor({ state: 'detached', timeout: 8000 });

  // ── 切语言：菜单跟着变 ──
  await win.locator('.toolbar .icon-btn').last().click();
  await win.locator('.dialog label.lang-row select').waitFor({ timeout: 8000 });
  await win.locator('.dialog label.lang-row select').selectOption('ja');
  await until(async () => (await readMenu()).map((m) => m.label).includes('ヘルプ'), { ms: 5000, label: '菜单变日语' });
  const ja = await readMenu();
  console.log(`  日语顶层：${ja.map((m) => m.label).join(' / ')}`);
  check(ja[0].items.some((i) => i.label === '設定…'), '日语应用菜单是「設定…」');
  check(ja.find((m) => m.label === 'ヘルプ').items[0].label === 'Sumi Viewer ヘルプ', '日语帮助菜单已翻译');
  await clickMenu('ヘルプ', 'プライバシー');
  await until(async () => (await lastOpened())?.includes('/ja/privacy.html'), { ms: 5000, label: '日语隐私页' });
  check(true, '日语界面下菜单打开的是日语隐私页');

  await win.locator('.dialog label.lang-row select').selectOption('en');
  await until(async () => (await readMenu()).map((m) => m.label).includes('Help'), { ms: 5000, label: '菜单变英语' });
  const en = await readMenu();
  check(en[0].items.some((i) => i.label === 'Settings…'), '英语「Settings…」');
  check(en.find((m) => m.label === 'Help').items[1].label === 'Privacy', '英语帮助菜单有 Privacy');
  await win.locator('.dialog label.lang-row select').selectOption('zh-Hans');
  await until(async () => (await readMenu()).map((m) => m.label).includes('帮助'), { ms: 5000, label: '菜单回中文' });
  await win.locator('.dialog .btn.primary').click();
  await win.locator('.dialog').waitFor({ state: 'detached', timeout: 8000 });

  // 键盘 ⌘, 无法在这里验证：Playwright 的按键走 CDP，不进 macOS 的原生快捷键管线
  // （实测连临时插入的 Cmd+J 菜单项都触发 0 次）。这里只确认加速键确实注册在菜单项上。
  const accel = await app.evaluate(({ Menu }) => {
    const top = Menu.getApplicationMenu().items[0];
    return top.submenu.items.find((i) => i.label.includes('偏好'))?.accelerator ?? null;
  });
  check(accel === 'Cmd+,', `偏好设置的加速键已注册（${accel}）`);

  await withTimeout(win.screenshot({ path: '/tmp/sumi-shots/menu-zh.png', timeout: 8000 }), 10_000, '截图').catch(() => {});
} catch (e) {
  check(false, `异常：${e.message.split('\n')[0]}`);
} finally {
  await withTimeout(app.close(), 10_000, '关闭应用').catch(() => app.process().kill('SIGKILL'));
  stopWatchdog();
}
process.exit(failed.length ? 1 : 0);
