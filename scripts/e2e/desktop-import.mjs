// 导入 / PDF / CBZ / 双页 冒烟测试（需先 npm run build:desktop）
//
// 语义（与 App.openPaths 一致）：
//   - 图片文件夹 / .cbz → 自动转成同目录的 <名>.mcomic 并打开阅读器（原文件不动）
//   - .pdf → 直接入库阅读
//   - Shift 拖入才会跳过转换（这里不覆盖）
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureFixtures } from './fixtures.mjs';
import { watchdog } from './harness.mjs';

const dir = join(tmpdir(), 'sumi-import');
rmSync(dir, { recursive: true, force: true });
ensureFixtures(dir);
const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const info = (p) => execFileSync('node', ['packages/cli/dist/mcomic.js', 'info', p], { encoding: 'utf8' });
const pagesOf = (p) => Number(/页数:\s+(\d+)/.exec(info(p))?.[1] ?? NaN);
const fail = [];
const check = (c, m) => {
  console.log(`${c ? '✓' : '✗'} ${m}`);
  if (!c) fail.push(m);
};
const logs = [];
const launch = async (args) => {
  watchdog(240000, 'desktop-import.mjs');
const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, ...args] });
  const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
  win.on('pageerror', (e) => logs.push('pageerror ' + e.message));
  win.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
  return { app, win };
};
const ready = (win) => win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 60000 });
const pageNo = (win) => win.locator('.sumi-pageno').innerText();

// 1) 图片文件夹 → 图片文件夹.mcomic → 阅读器；自然排序
{
  const { app, win } = await launch([join(dir, '图片文件夹')]);
  await ready(win);
  await win.waitForTimeout(800);
  const target = join(dir, '图片文件夹.mcomic');
  check(existsSync(target), '文件夹转成 图片文件夹.mcomic');
  if (existsSync(target)) check(pagesOf(target) === 5, `页数 ${pagesOf(target)}（应为 5）`);
  check(readdirSync(join(dir, '图片文件夹')).length === 5, '原文件夹内容不变');
  check((await pageNo(win)).endsWith('/ 5'), `阅读器页码 ${await pageNo(win)}`);
  await win.screenshot({ path: join(out, 'i1-folder.png') });
  await app.close();
}

// 2) PDF 阅读（矢量 PDF，pdf.js 渲染）
{
  const { app, win } = await launch([join(dir, '示例.pdf')]);
  await ready(win);
  await win.waitForTimeout(800);
  check((await pageNo(win)).endsWith('/ 4'), `PDF 页码 ${await pageNo(win)}`);
  await win.screenshot({ path: join(out, 'i2-pdf.png') });
  await app.close();
}

// 3) CBZ → MCOMIC，双页模式翻页
{
  const { app, win } = await launch([join(dir, '示例.cbz')]);
  await ready(win);
  check(existsSync(join(dir, '示例.mcomic')), 'cbz 转成 示例.mcomic');
  await win.locator('.sumi-seg .sumi-btn').nth(2).click();
  await win.keyboard.press('ArrowRight');
  await win.waitForTimeout(900);
  const pn = await pageNo(win);
  check(/^\d+-\d+ \/ 6$/.test(pn), `双页页码 ${pn}`);
  await win.screenshot({ path: join(out, 'i3-cbz-double.png') });
  await app.close();
}

if (logs.length) console.log('\n控制台：\n' + logs.join('\n'));
console.log(fail.length ? `\n失败 ${fail.length} 项` : '\n全部通过');
process.exit(fail.length ? 1 : 0);
