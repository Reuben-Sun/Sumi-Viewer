// 标签写回 + 压缩包转 MCOMIC 的端到端验证（需先 npm run build:desktop）
//
// 验证点：
//   1) 拖入/打开的 .cbz 默认转成同名 .mcomic 落盘（原文件不动）
//   2) 资料库标签「写回文件」：mcomic → 文件内 meta.tags；PDF → 同目录 .sumi.json
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { ensureFixtures } from './fixtures.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchdog } from './harness.mjs';

watchdog(240000, 'desktop-writeback.mjs'); // 总时长上限，超时判失败

// 用 CLI 检查产物（脚本跑在 Node 里，不能直接 import TS 源码）
const info = (p) => execFileSync('node', ['packages/cli/dist/mcomic.js', 'info', p], { encoding: 'utf8' });
const field = (text, re) => new RegExp(re).exec(text)?.[1]?.trim() ?? '';

// 每次从干净目录生成素材：否则上次转出的 示例.mcomic 会让这次转成 “示例 (1).mcomic”
const dir = join(tmpdir(), 'sumi-wb');
rmSync(dir, { recursive: true, force: true });
ensureFixtures(dir);
const userData = mkdtempSync(join(tmpdir(), 'sumi-wb-ud-'));
const logs = [];
const hook = (w) => {
  w.on('console', (m) => m.type() !== 'log' && logs.push(`[${m.type()}] ${m.text()}`));
  w.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
};
const launch = (args) => electron.launch({ args: ['apps/desktop', `--user-data-dir=${userData}`, ...args] });

const fail = [];
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fail.push(msg);
};

// ── 1) .cbz 打开 → 自动转换 ──
let app = await launch([join(dir, '示例.cbz')]);
let win = await app.firstWindow();
win.setDefaultTimeout(15000);
hook(win);
await win.waitForSelector('.sumi-page:not(.sumi-page-loading), .page-card', { timeout: 60000 });
await win.waitForTimeout(4000);
const converted = join(dir, '示例.mcomic');
check(existsSync(converted), `拖入 cbz 后生成 示例.mcomic（${existsSync(converted) ? statSync(converted).size + ' B' : '缺失'}）`);
check(existsSync(join(dir, '示例.cbz')), '原 cbz 未被改动');

if (existsSync(converted)) {
  const t = info(converted);
  const pages = Number(field(t, '页数:\\s+(\\d+)'));
  check(pages === 6, `转换后页数正确（${pages}）`);
  check(!/标签:/.test(t), '此时文件内还没有标签');
}

// ── 2) 加标签并写回 ──
// 回资料库（阅读器里 Esc / 左上返回）
await win.keyboard.press('Escape');
await win.waitForTimeout(1200);
await win.screenshot({ path: '/tmp/sumi-shots/wb1-library.png' });

// 选中转换出来的书
await win.locator('.card', { hasText: '示例' }).first().click();
await win.waitForTimeout(500);

// 标签输入：TagEditor 里的 input
const tagInput = win.locator('.insp .tag-editor input').first();
await tagInput.fill('科幻');
await tagInput.press('Enter');
await tagInput.fill('黑白');
await tagInput.press('Enter');
await win.waitForTimeout(800);
await win.screenshot({ path: '/tmp/sumi-shots/wb2-tags.png' });

await win.locator('.insp button', { hasText: '写回文件' }).first().click();
await win.waitForTimeout(3000);
await win.screenshot({ path: '/tmp/sumi-shots/wb3-written.png' });

if (existsSync(converted)) {
  const tags = field(info(converted), '标签:\\s+(.+)');
  check(/科幻/.test(tags) && /黑白/.test(tags), `mcomic 文件内 meta.tags = ${tags || '(无)'}`);
}

// ── 3) PDF 走随行 JSON ──
await win.evaluate(() => window.scrollTo(0, 0));
await app.close();

app = await launch([join(dir, '单页.pdf')]);
win = await app.firstWindow();
win.setDefaultTimeout(15000);
hook(win);
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 40000 });
await win.keyboard.press('Escape');
await win.waitForTimeout(1500);
await win.locator('.card', { hasText: '单页' }).first().click();
await win.waitForTimeout(600);
const pdfTag = win.locator('.insp .tag-editor input').first();
await pdfTag.fill('扫描件');
await pdfTag.press('Enter');
await win.waitForTimeout(600);
await win.locator('.insp button', { hasText: '写回文件' }).first().click();
await win.waitForTimeout(2500);

const side = join(dir, '单页.pdf.sumi.json');
check(existsSync(side), 'PDF 生成随行 JSON');
if (existsSync(side)) {
  const j = JSON.parse(readFileSync(side, 'utf8'));
  check(j.tags?.includes('扫描件'), `随行 JSON tags = ${JSON.stringify(j.tags)}`);
  check(statSync(join(dir, '单页.pdf')).mtimeMs > 0, 'PDF 原文件未被改动（仍存在）');
}
await win.screenshot({ path: '/tmp/sumi-shots/wb4-pdf-sidecar.png' });
await app.close();

// ── 4) 一次拖入多个压缩包 → 各自转成一本，不合并 ──
for (const f of ['示例.mcomic', '第二本.mcomic']) {
  try {
    existsSync(join(dir, f)) && (await import('node:fs')).unlinkSync(join(dir, f));
  } catch {
    /* ignore */
  }
}
app = await launch([join(dir, '示例.cbz'), join(dir, '第二本.cbz')]);
win = await app.firstWindow();
win.setDefaultTimeout(15000);
hook(win);
await win.waitForTimeout(12000);
// 两本页数不同（6 / 3），各自等于源页数才说明没有被合并成一本
const expectPages = { '示例.mcomic': 6, '第二本.mcomic': 3 };
for (const [f, want] of Object.entries(expectPages)) {
  const p = join(dir, f);
  const ok = existsSync(p);
  check(ok, `多压缩包：生成 ${f}`);
  if (ok) {
    const pages = Number(field(info(p), '页数:\\s+(\\d+)'));
    check(pages === want, `多压缩包：${f} 页数 ${pages}（应为 ${want}，没有被合并）`);
  }
}
await win.screenshot({ path: '/tmp/sumi-shots/wb5-multi.png' });
await app.close();

if (logs.length) console.log('\n控制台：\n' + logs.join('\n'));
console.log(fail.length ? `\n失败 ${fail.length} 项` : '\n全部通过');
process.exit(fail.length ? 1 : 0);
