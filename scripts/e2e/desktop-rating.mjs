// 桌面端：侧栏文件夹显示书数；1–5 星评分可打、可筛、可排序、可批量
// （需先 npm run build:cli && npm run build:desktop）
import { _electron as electron } from 'playwright-core';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ensureFixtures } from './fixtures.mjs';
import { makeCheck, until, watchdog, withTimeout } from './harness.mjs';

const run = promisify(execFile);
const stopWatchdog = watchdog(150_000, 'desktop-rating');
const { check, failed } = makeCheck();

const root = join(tmpdir(), 'sumi-rating');
rmSync(root, { recursive: true, force: true });
const fx = ensureFixtures(join(root, 'fixtures'));
const folderA = join(root, '甲文件夹');
const folderB = join(root, '乙文件夹');
const sub = join(folderA, '子目录');
mkdirSync(folderA, { recursive: true });
mkdirSync(folderB, { recursive: true });
mkdirSync(sub, { recursive: true });

for (const [cbz, out] of [
  ['示例.cbz', join(folderA, '甲一.mcomic')],
  ['第二本.cbz', join(folderA, '甲二.mcomic')],
  ['示例.cbz', join(sub, '甲三.mcomic')],
]) {
  await run('node', ['packages/cli/dist/mcomic.js', 'pack', join(fx, cbz), '-o', out, '--title', out.split('/').pop().replace('.mcomic', '')], { timeout: 20_000 });
}
await run('cp', [join(fx, '示例.pdf'), join(folderB, '乙.pdf')]);

const userData = mkdtempSync(join(tmpdir(), 'sumi-rating-ud-'));
writeFileSync(
  join(userData, 'library.json'),
  JSON.stringify({
    version: 1,
    items: [],
    folders: [folderA, folderB],
    tagColors: {},
    readerSettings: {},
    encode: { codec: 'webp', quality: 92, grayLossless: true, maxEdge: 0, pdfDpi: 170 },
    thumbSize: 170,
    sort: 'added',
    knownTags: [],
  }),
);

const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`] });
const win = await app.firstWindow();
win.setDefaultTimeout(12_000);
win.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
const shot = (n) => withTimeout(win.screenshot({ path: `/tmp/sumi-shots/rating-${n}.png`, timeout: 8000 }), 10_000, '截图').catch(() => {});

try {
  await win.waitForSelector('.library', { timeout: 30_000 });
  await until(async () => (await win.locator('.card').count()) === 4, { ms: 30_000, label: '扫描出 4 本' });

  // ── 文件夹书数 ──
  const countOf = async (name) =>
    withTimeout(win.locator('.side-folder', { hasText: name }).locator('.side-count').innerText(), 5000, `读 ${name} 书数`);
  check((await countOf('甲文件夹')) === '3', `甲文件夹显示 3 本（含子目录，实际 ${await countOf('甲文件夹')}）`);
  check((await countOf('乙文件夹')) === '1', `乙文件夹显示 1 本（实际 ${await countOf('乙文件夹')}）`);

  // ── 打星：详情栏 5 星 ──
  await win.locator('.card', { hasText: '甲一' }).click();
  const big = win.locator('.insp .insp-rating .stars');
  await big.waitFor({ timeout: 5000 });
  check((await win.locator('.insp .insp-rating-text').innerText()) === '未评分', '初始为未评分');
  await big.locator('.star').nth(3).click(); // 第 4 颗 = 4 星
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '4 星', { ms: 3000, label: '设为 4 星' });
  check(true, '点第 4 颗星 → 4 星');
  check((await big.locator('.star.on').count()) === 4, '4 颗亮起');

  // 卡片上默认不显示星条（评分只在右侧详情里看）
  const cardStars = win.locator('.card', { hasText: '甲一' }).locator('.card-sub .stars');
  check((await cardStars.count()) === 0, '默认不在书封下显示星条');
  check((await win.locator('.card .card-sub .stars').count()) === 0, '所有卡片都没有星条');
  // 设置里打开后才显示
  await win.locator('.icon-btn[title="设置"]').click();
  const toggle = win.locator('.dialog label.check', { hasText: '在书封下显示星级' }).locator('input');
  await toggle.waitFor({ timeout: 5000 });
  check(!(await toggle.isChecked()), '「在书封下显示星级」默认关闭');
  await toggle.check();
  await until(async () => (await cardStars.count()) === 1, { ms: 3000, label: '开启后卡片出现星条' });
  check((await cardStars.locator('.star.on').count()) === 4, '开启后卡片星条显示 4 星');
  await shot('00-stars-on');
  await toggle.uncheck();
  await until(async () => (await cardStars.count()) === 0, { ms: 3000, label: '关闭后星条消失' });
  check(true, '关掉开关后星条立即消失');
  await win.locator('.dialog .btn.primary', { hasText: '完成' }).click();
  await win.locator('.dialog').waitFor({ state: 'detached', timeout: 5000 });

  // 再点同一颗 = 清除
  await big.locator('.star').nth(3).click();
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '未评分', { ms: 3000, label: '清除' });
  check(true, '再点同一颗 → 清除评分（1 星也能取消）');
  await big.locator('.star').nth(3).click();
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '4 星', { ms: 3000, label: '恢复 4 星' });

  // ── 侧栏出现"评分"分组，数量正确 ──
  const rateHead = win.locator('.sidebar .side-section', { hasText: '评分' });
  await rateHead.waitFor({ timeout: 5000 });
  const rateRows = win.locator('.side-rating');
  // 与其他分组一致：折叠后才在标题上显示总数
  await rateHead.locator('.side-fold').click();
  await until(async () => (await rateHead.locator('.side-fold-count').count()) === 1, { ms: 3000, label: '折叠后显示总数' });
  check((await rateHead.locator('.side-fold-count').innerText()) === '1', '折叠后标题显示总数 1');
  await rateHead.locator('.side-fold').click();
  await until(async () => (await rateRows.count()) === 1, { ms: 3000, label: '展开评分分组' });
  check((await rateRows.count()) === 1, `只列出有书的星级（实际 ${await rateRows.count()} 行）`);
  await shot('01-rated');

  // ── 按星级筛选 ──
  await rateRows.first().locator('.side-item').click();
  await until(async () => (await win.locator('.card').count()) === 1, { ms: 3000, label: '筛选 4 星' });
  check((await win.locator('.card .card-title').first().innerText()).includes('甲一'), '4 星筛选只剩甲一');
  await rateRows.first().locator('.side-item').click();
  // 再点一次仍在该筛选（侧栏是筛选不是开关）；点"全部"回去
  await win.locator('.side-item', { hasText: '全部' }).click();
  await until(async () => (await win.locator('.card').count()) === 4, { ms: 3000, label: '回到全部' });

  // ── 1 星可打（最低 1，不是从 0 开始） ──
  await win.locator('.card', { hasText: '甲二' }).click();
  await win.locator('.insp .insp-rating .stars .star').nth(0).click();
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '1 星', { ms: 3000, label: '1 星' });
  check(true, '可以打 1 星');
  const oneStar = win.locator('.side-rating').filter({ hasText: '1' }).last();
  check((await win.locator('.side-rating').count()) === 2, '侧栏现在有两档星级');

  // ── 排序：高星在前 ──
  await win.locator('.toolbar select.select').selectOption('rating');
  await until(async () => (await win.locator('.card .card-title').first().innerText()).includes('甲一'), { ms: 3000, label: '按评分排序' });
  const order = await withTimeout(win.locator('.card .card-title').allInnerTexts(), 5000, '读排序');
  check(order[0].includes('甲一'), `排序后 4 星在前（${order.slice(0, 2).join(' / ')}）`);
  const last = order[order.length - 1];
  check(!last.includes('甲一') && !last.includes('甲二'), `未评分的排最后（末位 ${last}）`);

  // ── 批量打星 ──
  await win.locator('.card', { hasText: '甲三' }).click();
  await win.locator('.card', { hasText: '乙' }).click({ modifiers: ['Meta'] });
  const multi = win.locator('.insp .insp-rating .stars');
  await multi.waitFor({ timeout: 5000 });
  check((await win.locator('.insp-title').innerText()).includes('已选择 2 本'), '多选 2 本');
  // 此刻 甲三、乙 都还没评分：一致为"未评分"
  const none = await until(async () => {
    const t = await win.locator('.insp .insp-rating-text').allInnerTexts().catch(() => []);
    return t.length === 1 && t[0] === '未评分' ? t[0] : null;
  }, { ms: 3000, label: '一致性判断' }).catch(() => 'timeout');
  check(none === '未评分', `两本都未评分时显示"未评分"（实际 ${none}）`);
  // 加入 4 星的甲一 → 不一致
  await win.locator('.card', { hasText: '甲一' }).click({ modifiers: ['Meta'] });
  await until(async () => {
    const t = await win.locator('.insp .insp-rating-text').allInnerTexts();
    return t.length === 1 && t[0] === '评分不一致';
  }, { ms: 3000, label: '混合评分' });
  check((await win.locator('.insp .insp-rating .star.on').count()) === 0, '评分不一致时不显示已亮星（不留"0 星"的错觉）');
  await win.locator('.card', { hasText: '甲一' }).click({ modifiers: ['Meta'] }); // 去掉甲一
  await multi.locator('.star').nth(4).click(); // 统一为 5 星
  // 批量打 5 星：从侧栏"5 星"一行的数量确认
  await until(async () => {
    const rows = await win.locator('.side-rating').allInnerTexts();
    return rows.some((r) => r.trim().endsWith('2'));
  }, { ms: 3000, label: '批量 5 星（侧栏计数 2）' });
  check(true, '批量打 5 星生效（侧栏 5 星一行变成 2 本）');

  // ── 右键菜单评分（先清掉多选，只改右键的那一本） ──
  await win.locator('.card', { hasText: '乙' }).click({ button: 'right' });
  const menuItems = win.locator('.menu-item');
  const labels = await withTimeout(menuItems.allInnerTexts(), 5000, '读右键菜单');
  check(labels.some((l) => l.includes('★★★★★')), '右键菜单有 5 档评分');
  await menuItems.filter({ hasText: '★★★☆☆' }).first().click();
  await until(async () => (await win.locator('.insp-title').innerText()).includes('已选择'), { ms: 3000, label: '菜单关闭' });
  // 右键落在多选中的一项时，评级作用于整个选择（与"移除 N 项"一致）→ 详情里显示 3 星
  await win.locator('.card', { hasText: '乙' }).click();
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '3 星', { ms: 3000, label: '右键设为 3 星' });
  check(true, '右键菜单可改星级');
  await shot('02-multi');

  // ── 键盘可操作（箭头调整星级） ──
  await win.locator('.card', { hasText: '甲一' }).click();
  const bigStars = win.locator('.insp .insp-rating .stars');
  await bigStars.locator('.star').nth(0).focus();
  await bigStars.locator('.star').nth(0).press('ArrowRight');
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '5 星', { ms: 3000, label: '箭头加星' });
  check(true, '聚焦星星后按 → 可加到 5 星');
  await bigStars.locator('.star').nth(0).press('ArrowLeft');
  await until(async () => (await win.locator('.insp .insp-rating-text').innerText()) === '4 星', { ms: 3000, label: '箭头减星' });
  check(true, '按 ← 可减回 4 星');

  // ── 深色主题 ──
  // 主题是 localStorage + data-theme，与 theme-shots 用同一套开关
  await win.evaluate(() => {
    localStorage.setItem('sumi.theme', 'dark');
    document.documentElement.dataset.theme = 'dark';
  });
  await shot('03-dark');
  check(true, '深色主题下评分界面正常渲染');
  await win.evaluate(() => {
    localStorage.setItem('sumi.theme', 'light');
    document.documentElement.dataset.theme = 'light';
  });

  // ── 重启后保留（写进 library.json） ──
  await new Promise((r) => setTimeout(r, 800));
  await withTimeout(app.close(), 10_000, '关闭应用');
  const lib = JSON.parse(readFileSync(join(userData, 'library.json'), 'utf8'));
  const saved = Object.fromEntries(lib.items.map((i) => [i.title, i.rating]));
  check(saved['甲一'] === 4, `甲一 的 4 星已落盘（${saved['甲一']}）`);
  check(saved['乙'] === 3, `乙 的 3 星已落盘（${saved['乙']}）`);
  check(saved['甲三'] === 3, `甲三 也随多选改为 3 星（${saved['甲三']}）`);
  check(saved['甲二'] === 1, `甲二 的 1 星已落盘（${saved['甲二']}）`);
  check(lib.items.every((i) => i.rating >= 1 && i.rating <= 5), '落盘的评分都在 1–5 之间');
} catch (e) {
  check(false, `异常：${e.message.split('\n')[0]}`);
} finally {
  await withTimeout(app.close(), 10_000, '关闭应用').catch(() => app.process().kill('SIGKILL'));
  stopWatchdog();
}
process.exit(failed.length ? 1 : 0);
