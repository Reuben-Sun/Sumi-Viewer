// 阅读器翻页体验探针：逐帧采样，统计 空白帧 / 加载转圈 / 按键到新页可见的耗时
// 用法：node scripts/e2e/reader-probe.mjs [mode=single|double|jump] [presses=10]
//   jump：用进度条每次向后跳 5 页（目标页不在预取范围内），看旧页是否被转圈替换
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePhotoPng, makeZip } from './fixtures.mjs';

const mode = process.argv[2] ?? 'single';
const presses = Number(process.argv[3] ?? 10);
const dir = mkdtempSync(join(tmpdir(), 'sumi-probe-'));
// 2000×2830 的照片类页：接近真实高清漫画扫描，解码有分量
const cbz = join(dir, 'heavy.cbz');
writeFileSync(cbz, makeZip(Array.from({ length: 16 }, (_, i) => ({ name: `${String(i + 1).padStart(3, '0')}.png`, data: makePhotoPng(2000, 2830, i + 1) }))));
const book = join(dir, 'heavy.mcomic');
execFileSync('node', ['packages/cli/dist/mcomic.js', 'pack', cbz, '-o', book, '--title', '探针'], { stdio: 'ignore' });

const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, book] });
const win = await app.firstWindow();
await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 60000 });
await win.evaluate((m) => {
  const btn = document.querySelectorAll('.sumi-seg .sumi-btn')[m === 'double' ? 2 : 1];
  if (m === 'jump') document.querySelector('.sumi-slider')?.setAttribute('data-probe', '1');
  btn?.click();
}, mode);
await win.waitForTimeout(1500);

const results = [];
for (let k = 0; k < presses; k++) {
  if (mode === 'jump' && k >= 3) break; // 16 页的书跳 3 次就到尾了
  const r = await win.evaluate(
    (m) =>
      new Promise((resolve) => {
        const before = document.querySelector('.sumi-pageno')?.textContent;
        const srcsBefore = [...document.querySelectorAll('.sumi-spread img.sumi-page')].map((i) => i.src).join('|');
        let swapAt = null;
        const t0 = performance.now();
        const frames = [];
        let firstVisible = null;
        if (m === 'jump') {
          // 模拟拖动进度条：React 受控 range 需要走原生 setter + input 事件
          const el = document.querySelector('.sumi-slider');
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          set.call(el, String(Number(el.value) + 5));
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const tick = () => {
          const t = performance.now() - t0;
          const imgs = [...document.querySelectorAll('.sumi-spread img.sumi-page')];
          const loading = document.querySelectorAll('.sumi-spread .sumi-page-loading').length;
          // “空白”：图片元素已在 DOM 但还没解码出像素
          const blank = imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).length;
          // 画面上什么都没有（既无完整图片也无旧页）也算空白
          const nothing = imgs.filter((i) => i.complete && i.naturalWidth > 0).length === 0;
          const changed = document.querySelector('.sumi-pageno')?.textContent !== before;
          frames.push({ t: Math.round(t), loading, blank: blank || (nothing ? 1 : 0), imgs: imgs.length });
          if (changed && firstVisible === null && imgs.length && !loading && !blank) firstVisible = Math.round(t);
          // 新页真正画出：图片地址换成了新的，且全部解码完成
          const srcs = imgs.map((i) => i.src).join('|');
          if (swapAt === null && srcs !== srcsBefore && imgs.length && !blank && !loading) swapAt = Math.round(t);
          if (t < (m === 'jump' ? 1500 : 700)) requestAnimationFrame(tick);
          else
            resolve({
              to: document.querySelector('.sumi-pageno')?.textContent,
              firstVisible,
              swapAt,
              loadingFrames: frames.filter((f) => f.loading).length,
              blankFrames: frames.filter((f) => f.blank).length,
              frames: frames.length,
            });
        };
        requestAnimationFrame(tick);
      }),
    mode,
  );
  results.push(r);
}
await app.close();
const vis = results.map((r) => r.firstVisible).filter((x) => x !== null);
const sorted = [...vis].sort((a, b) => a - b);
console.log(JSON.stringify(results.map((r) => `${r.to} 新页@${r.swapAt}ms 转圈帧${r.loadingFrames} 空白帧${r.blankFrames}`), null, 1));
const sw = results.map((r) => r.swapAt).filter((x) => x !== null).sort((a, b) => a - b);
console.log(`新页画出 p50=${sw[Math.floor(sw.length / 2)]}ms max=${sw[sw.length - 1]}ms`);
console.log(
  `模式=${mode}  可见耗时 p50=${sorted[Math.floor(sorted.length / 2)]}ms p90=${sorted[Math.floor(sorted.length * 0.9)]}ms  ` +
    `含转圈的翻页 ${results.filter((r) => r.loadingFrames).length}/${results.length}  含空白帧的翻页 ${results.filter((r) => r.blankFrames).length}/${results.length}`,
);
