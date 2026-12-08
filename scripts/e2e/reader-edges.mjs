// 阅读器边界与连读：首末页提示、同系列“下一卷”卡片（两步确认）、Esc 关闭卡片
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBook } from './fixtures.mjs';

const out = '/tmp/sumi-shots';
mkdirSync(out, { recursive: true });
const lib = mkdtempSync(join(tmpdir(), 'sumi-edges-'));
// 没有系列元数据：靠“同文件夹 + 去掉卷号后同名”推断成一套
const v1 = makeBook(join(lib, '渲染之夜 第1卷.mcomic'), 3, { title: '渲染之夜 第1卷', seed: 3 });
makeBook(join(lib, '渲染之夜 第2卷.mcomic'), 4, { title: '渲染之夜 第2卷', seed: 4 });
const solo = makeBook(join(lib, '黑白短篇集.mcomic'), 2, { title: '黑白短篇集', seed: 5 });

const fail = [];
const check = (c, m) => {
  console.log(`${c ? '✓' : '✗'} ${m}`);
  if (!c) fail.push(m);
};
const errs = [];
const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, v1, solo] });
const win = await app.firstWindow();
win.on('pageerror', (e) => errs.push(e.message));
await win.setViewportSize({ width: 1200, height: 860 }).catch(() => {});
await win.waitForSelector('.library .card', { timeout: 30000 });
await win.waitForFunction(() => document.querySelectorAll('.library .card').length >= 2, null, { timeout: 30000 });
// 第 2 卷不在命令行里：通过“添加文件夹”让它进资料库（下一卷只在资料库里找）
await win.evaluate(() => undefined);
const press = (k) => win.keyboard.press(k);
const title = () => win.locator('.sumi-title').innerText();
const pageNo = () => win.locator('.sumi-pageno').innerText();

// ── 单独的书：首末页提示 ──
await win.locator('.card', { hasText: '黑白短篇集' }).dblclick();
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.locator('.sumi-seg .sumi-btn').nth(1).click(); // 单页，页码可预期
await press('ArrowLeft'); // LTR：← 是上一页
await win.waitForTimeout(150);
check((await win.locator('.sumi-edge-hint').innerText().catch(() => '')) === '已经是第一页', '第一页再往前：提示“已经是第一页”');
await press('ArrowRight');
await press('ArrowRight');
await win.waitForTimeout(150);
check((await win.locator('.sumi-edge-hint').innerText().catch(() => '')) === '已经是最后一页', '最后一页再往后：提示“已经是最后一页”');
check((await win.locator('.sumi-next').count()) === 0, '不属于系列的书不出现“下一卷”卡片');
await win.waitForTimeout(1900);
check((await win.locator('.sumi-edge-hint').count()) === 0, '提示约 1.6 秒后自动消失');
await press('Escape');
await win.waitForSelector('.library', { timeout: 10000 });

// 把第 2 卷加进资料库（模拟“添加文件夹”扫描）
await app.evaluate(({ dialog }, dir) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
}, lib);
await win.locator('.side-section .icon-btn[title="添加监视文件夹"]').click();
await win.waitForFunction(() => document.querySelectorAll('.library .card').length >= 3, null, { timeout: 30000 });

// ── 系列：下一卷卡片 + 两步确认 ──
await win.locator('.card', { hasText: '渲染之夜 第1卷' }).dblclick();
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.locator('.sumi-seg .sumi-btn').nth(1).click();
await press('End');
await win.waitForTimeout(200);
check((await pageNo()).startsWith('3 '), `End 到最后一页（${await pageNo()}）`);
await press('ArrowRight');
await win.waitForTimeout(400);
const card = win.locator('.sumi-next');
check((await card.count()) === 1, '末页再翻：出现“下一卷”卡片');
check((await card.locator('.sumi-next-title').innerText().catch(() => '')) === '渲染之夜 第2卷', '卡片标题是第 2 卷');
check((await title()) === '渲染之夜 第1卷', '第一步只出卡片，还没有切书');
await win.screenshot({ path: join(out, 'edge-next-card.png') });
await press('Escape');
await win.waitForTimeout(200);
check((await card.count()) === 0 && (await win.locator('.sumi-reader').count()) === 1, 'Esc 先关卡片，不退出阅读器');
await press('ArrowRight');
await win.waitForTimeout(200);
await press('ArrowRight');
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
await win.waitForTimeout(600);
check((await title()) === '渲染之夜 第2卷', `第二次翻页打开第 2 卷（当前：${await title()}）`);
check((await pageNo()).startsWith('1 '), `第 2 卷从第 1 页开始（${await pageNo()}）`);

await app.close();
if (errs.length) console.log('\npageerror:\n' + errs.join('\n'));
console.log(fail.length ? `\n失败 ${fail.length} 项` : '\n全部通过');
process.exit(fail.length || errs.length ? 1 : 0);
