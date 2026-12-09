// 桌面端：在文件夹页面打开/编辑漫画后返回，仍停在该文件夹；侧栏「文件夹」在「标签」上方且分组可折叠
// （需先 npm run build:cli && npm run build:desktop）
//
// 每一步都有硬超时：卡住即失败（总时长上限 2 分钟）。
import { _electron as electron } from 'playwright-core';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ensureFixtures } from './fixtures.mjs';
import { makeCheck, until, watchdog, withTimeout } from './harness.mjs';

const run = promisify(execFile);
const stopWatchdog = watchdog(120_000, 'desktop-folder-return');
const { check, failed } = makeCheck();

const root = join(tmpdir(), 'sumi-folder-return');
rmSync(root, { recursive: true, force: true });
const fx = ensureFixtures(join(root, 'fixtures'));
const folderA = join(root, '甲文件夹');
const folderB = join(root, '乙文件夹');
mkdirSync(folderA, { recursive: true });
mkdirSync(folderB, { recursive: true });
// 甲：两本 mcomic（可编辑）；乙：一本 pdf（与甲区分）
for (const [cbz, out] of [
  ['示例.cbz', join(folderA, '甲一.mcomic')],
  ['第二本.cbz', join(folderA, '甲二.mcomic')],
]) {
  await run('node', ['packages/cli/dist/mcomic.js', 'pack', join(fx, cbz), '-o', out, '--title', out.split('/').pop().replace('.mcomic', '')], { timeout: 20_000 });
}
await run('cp', [join(fx, '示例.pdf'), join(folderB, '乙.pdf')]);

const userData = mkdtempSync(join(tmpdir(), 'sumi-folder-return-ud-'));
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

const activeLabel = () => withTimeout(win.locator('.side-item.active .side-label').innerText(), 5000, '读当前筛选');
const cardTitles = () => withTimeout(win.locator('.card .card-title').allInnerTexts(), 5000, '读卡片');

try {
  await win.waitForSelector('.library', { timeout: 30_000 });
  await until(async () => (await win.locator('.card').count()) === 3, { ms: 30_000, label: '扫描出 3 本' });

  // ── 侧栏顺序：文件夹在标签/格式之上 ──
  // 先给一本书加标签，让"标签"分组出现
  await win.locator('.card', { hasText: '乙' }).first().click();
  const tagInput = win.locator('.insp .tag-editor input').first();
  await tagInput.fill('测试');
  await tagInput.press('Enter');
  await win.locator('.side-section', { hasText: '标签' }).waitFor();
  const heads = await withTimeout(win.locator('.sidebar .side-section').allInnerTexts(), 5000, '读分组');
  const idx = (s) => heads.findIndex((h) => h.includes(s));
  console.log(`  分组顺序：${heads.map((h) => h.trim()).join(' / ')}`);
  check(idx('文件夹') >= 0 && idx('文件夹') < idx('标签'), '「文件夹」在「标签」上方');
  check(idx('文件夹') < idx('格式'), '「文件夹」在「格式」上方');

  // ── 标签分组可折叠（按渲染出的按钮点） ──
  const tagFold = win.locator('.side-section', { hasText: '标签' }).locator('.side-fold');
  const tagRow = win.locator('.side-item', { hasText: '测试' });
  check((await tagRow.count()) === 1, '展开时显示标签行');
  await tagFold.click();
  await until(async () => (await tagRow.count()) === 0, { ms: 3000, label: '折叠后标签行消失' });
  check(true, '折叠后标签行隐藏');
  await tagFold.click();
  await until(async () => (await tagRow.count()) === 1, { ms: 3000, label: '再展开' });
  check(true, '再次展开恢复');

  // ── 进入甲文件夹 → 打开阅读器 → 返回 ──
  await win.locator('.side-folder .side-item', { hasText: '甲文件夹' }).click();
  check((await activeLabel()) === '甲文件夹', '进入甲文件夹');
  const before = (await cardTitles()).sort();
  check(before.length === 2 && before.every((t) => t.includes('甲')), `甲文件夹只显示甲的两本（${before.join(', ')}）`);

  await win.locator('.card', { hasText: '甲一' }).dblclick();
  await win.locator('.sumi-btn[title^="返回"]').waitFor({ timeout: 20_000 });
  await win.locator('.sumi-btn[title^="返回"]').click();
  await win.waitForSelector('.library', { timeout: 10_000 });
  check((await activeLabel()) === '甲文件夹', '阅读后返回仍在甲文件夹');
  const afterRead = (await cardTitles()).sort();
  check(JSON.stringify(afterRead) === JSON.stringify(before), `阅读返回后卡片一致（${afterRead.join(', ')}）`);
  check((await win.locator('.card.selected', { hasText: '甲一' }).count()) === 1, '刚读的那本仍处于选中');

  // ── 编辑器 → 返回 ──
  await win.locator('.card', { hasText: '甲二' }).click({ button: 'right' });
  await win.locator('.menu-item, [role="menuitem"]', { hasText: '编辑' }).first().click();
  await win.locator('.icon-btn[title="返回资料库"]').waitFor({ timeout: 20_000 });

  // ── 编辑页标题：折行文本框、可下拉调高、回车提交不插入换行 ──
  const titleBox = win.locator('.form label', { hasText: /^标题/ }).locator('textarea').first();
  await titleBox.waitFor({ timeout: 8000 });
  const longTitle = '[サークル名 (作者名)] とても長いタイトルのテスト Very Long Title For Wrapping Check (C104) [中国翻訳]';
  await titleBox.fill(longTitle);
  const m = await withTimeout(
    titleBox.evaluate((el) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || 20;
      return { resize: cs.resize, h: el.clientHeight, sh: el.scrollHeight, sw: el.scrollWidth, cw: el.clientWidth, lh };
    }),
    5000,
    '量标题框',
  );
  console.log(`  标题框：${JSON.stringify(m)}`);
  check(m.resize === 'vertical', '标题框可下拉调整高度（resize: vertical）');
  check(m.sw <= m.cw + 1, '长标题折行，不横向溢出');
  check(m.h >= m.lh * 2 && m.sh <= m.h + 2, '高度足以完整显示多行标题');
  await titleBox.press('Enter');
  const committed = await withTimeout(titleBox.inputValue(), 5000, '读标题');
  check(committed === longTitle, '回车只提交，不插入换行');
  check(!(await titleBox.evaluate((el) => el === document.activeElement)), '回车后失焦（已提交）');
  await withTimeout(win.screenshot({ path: '/tmp/sumi-shots/editor-title.png', timeout: 8000 }), 10_000, '截图').catch(() => {});

  // 标题已修改，返回时会询问是否保存；用主进程替换对话框选"不保存"
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  await win.locator('.icon-btn[title="返回资料库"]').click();
  await win.waitForSelector('.library', { timeout: 10_000 });
  check((await activeLabel()) === '甲文件夹', '编辑后返回仍在甲文件夹');

  // ── 移除文件夹后再返回不会停在空页面 ──
  await win.locator('.side-folder', { hasText: '甲文件夹' }).hover();
  await win.locator('.side-folder', { hasText: '甲文件夹' }).locator('.icon-btn[title^="移除文件夹"]').click();
  await until(async () => (await activeLabel()) === '全部', { ms: 3000, label: '移除当前文件夹后回到全部' });
  check(true, '移除当前文件夹 → 立即回到「全部」');
  await win.locator('.card', { hasText: '乙' }).first().dblclick();
  await win.locator('.sumi-btn[title^="返回"]').click({ timeout: 20_000 });
  await win.waitForSelector('.library', { timeout: 10_000 });
  check((await activeLabel()) === '全部', `阅读返回后仍是「全部」（实际 ${await activeLabel()}）`);
  await withTimeout(win.screenshot({ path: '/tmp/sumi-shots/folder-return.png', timeout: 8000 }), 10_000, '截图').catch(() => {});
} catch (e) {
  check(false, `异常：${e.message.split('\n')[0]}`);
} finally {
  await withTimeout(app.close(), 10_000, '关闭应用').catch(() => app.process().kill('SIGKILL'));
  stopWatchdog();
}
process.exit(failed.length ? 1 : 0);
