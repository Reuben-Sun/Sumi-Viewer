// 桌面端：文件夹页面导入 + 标签记忆 + 多压缩包并行转换（需先 npm run build:desktop）
//
// 验证点：
//   1) 侧栏进入某个文件夹页面后，导入的 zip 转出的 .mcomic 落在该文件夹里（不是源目录）
//   2) 多个 zip 并行转换，各自成书、页数正确、不互相覆盖
//   3) 打过一次标签后，另一本书的标签输入框能一键点到（记忆 + 建议）
//
// 每一步都有硬超时：卡住即失败，不会无限等（总时长上限 3 分钟）。
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureFixtures } from './fixtures.mjs';
import { field, makeCheck, mcomicInfo, until, watchdog, withTimeout } from './harness.mjs';

const stopWatchdog = watchdog(180_000, 'desktop-folder-import');
const { check, failed } = makeCheck();

const root = join(tmpdir(), 'sumi-folder');
rmSync(root, { recursive: true, force: true });
const src = join(root, '来源');
const dest = join(root, '入库文件夹');
mkdirSync(dest, { recursive: true });
ensureFixtures(src);

const userData = mkdtempSync(join(tmpdir(), 'sumi-folder-ud-'));
// 预置资料库：把 dest 作为监视文件夹，省去点系统对话框
writeFileSync(
  join(userData, 'library.json'),
  JSON.stringify({
    version: 1,
    items: [],
    folders: [dest],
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
// 所有 Playwright 操作默认 12s 超时，别再用无限等待
win.setDefaultTimeout(12_000);
win.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
app.process().on('exit', (code) => console.log(`[main exit] code=${code}`));

const shot = async (name) => {
  try {
    await withTimeout(win.screenshot({ path: `/tmp/sumi-shots/${name}.png`, timeout: 8000 }), 10_000, `截图 ${name}`);
  } catch (e) {
    console.log(`  (截图跳过：${e.message})`);
  }
};

try {
  await win.waitForSelector('.library', { timeout: 30_000 });

  // 让"打开文件"对话框直接返回要导入的压缩包（主进程里替换，避免真实弹窗）
  const picks = [join(src, '示例.cbz'), join(src, '第二本.cbz')];
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
  }, picks);

  // ── 1) 进入文件夹页面 → 在此导入 ──
  const folderRow = win.locator('.side-folder').first();
  await folderRow.waitFor();
  await folderRow.locator('.side-item').click();
  const toolbar = await withTimeout(win.locator('.toolbar').innerText(), 5000, '读工具栏');
  check(toolbar.includes('导入到'), '工具栏提示"导入到 <文件夹>"');

  await withTimeout(folderRow.locator('.icon-btn[title^="在此文件夹导入"]').click(), 10_000, '点击"在此文件夹导入"');

  // ── 2) 并行转换：两个产物都落在目标文件夹 ──
  const want = { '示例.mcomic': 6, '第二本.mcomic': 3 };
  const labels = new Set();
  await until(
    async () => {
      const t = await win.locator('.progress-title').first().textContent({ timeout: 2000 }).catch(() => null);
      if (t) labels.add(t.trim());
      return Object.keys(want).every((f) => existsSync(join(dest, f)));
    },
    { ms: 90_000, label: '两个 .mcomic 落盘' },
  );
  console.log(`  进度提示：${[...labels].slice(0, 4).join(' | ')}`);
  check([...labels].some((l) => /并行 \d/.test(l)), '进度框显示并行度');

  for (const [f, pages] of Object.entries(want)) {
    const p = join(dest, f);
    const ok = existsSync(p);
    check(ok, `产物落在目标文件夹：${f}${ok ? ` (${statSync(p).size} B)` : ''}`);
    if (ok) {
      const got = Number(field(await withTimeout(mcomicInfo(p), 20_000, `info ${f}`), '页数:\\s+(\\d+)'));
      check(got === pages, `${f} 页数 ${got}（应为 ${pages}）`);
    }
  }

  const srcMcomic = readdirSync(src).filter((f) => f.endsWith('.mcomic'));
  check(srcMcomic.length === 0, `源目录没有多余产物${srcMcomic.length ? '（实际：' + srcMcomic.join(', ') + '）' : ''}`);
  check(readdirSync(src).includes('示例.cbz'), '原压缩包保持不动');
  await shot('folder1-imported');

  // ── 3) 标签记忆 ──
  await win.locator('.card').first().waitFor({ timeout: 20_000 });
  await win.locator('.card', { hasText: '示例' }).first().click();
  const tagInput = win.locator('.insp .tag-editor input').first();
  await tagInput.fill('测试标签');
  await tagInput.press('Enter');
  const firstTags = await until(
    async () => {
      const t = await win.locator('.insp .tag-editor .chip').allInnerTexts();
      return t.some((x) => x.includes('测试标签')) ? t : null;
    },
    { ms: 8000, label: '第一本书出现标签' },
  );
  check(!!firstTags, '第一本书打上了标签');

  // 换一本书：应看到"最近用过"的建议，点一下即可加入
  await win.locator('.card', { hasText: '第二本' }).first().click();
  const sugg = win.locator('.insp .tag-sugg .chip.sugg');
  const suggTexts = await until(async () => (await sugg.count()) > 0 && (await sugg.allInnerTexts()), {
    ms: 8000,
    label: '第二本书出现标签建议',
  });
  check(suggTexts.some((t) => t.includes('测试标签')), `第二本书看到记忆的标签（${suggTexts.join(' / ')}）`);

  await withTimeout(sugg.filter({ hasText: '测试标签' }).first().click({ force: true }), 8000, '点选建议标签');
  const secondTags = await until(
    async () => {
      const t = await win.locator('.insp .tag-editor .chip').allInnerTexts();
      return t.some((x) => x.includes('测试标签')) ? t : null;
    },
    { ms: 8000, label: '第二本书加入标签' },
  );
  check(!!secondTags, '一键点选成功加入标签');
  await shot('folder2-tags');
} catch (e) {
  check(false, `执行中断：${e.message}`);
} finally {
  // 等 library.json 落盘（400ms 防抖）
  await new Promise((r) => setTimeout(r, 900));
  if (existsSync(join(userData, 'library.json'))) {
    const lib = JSON.parse(readFileSync(join(userData, 'library.json'), 'utf8'));
    check((lib.knownTags ?? []).includes('测试标签'), `library.json 记住标签（${(lib.knownTags ?? []).join(', ') || '空'}）`);
  }
  await withTimeout(app.close(), 10_000, '关闭应用').catch(() => undefined);
  stopWatchdog();
  console.log(failed.length ? `\n失败 ${failed.length} 项` : '\n全部通过');
  process.exit(failed.length ? 1 : 0);
}
