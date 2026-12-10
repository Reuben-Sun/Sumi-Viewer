// 把 scripts/posters/src/*.html 渲染成 docs/posters/<lang>/*.png（2880×1800，1440×900 的 2 倍），
// 再从 PNG 生成 README 用的缩略图 docs/posters/thumb/<lang>/*.webp（宽 1400，约 70 KB）。
//
//   node scripts/posters/render-posters.mjs              # 全部海报、三种语言
//   node scripts/posters/render-posters.mjs 01-hero      # 只渲染某几张
//   LANGS="ja" node scripts/posters/render-posters.mjs   # 只渲染某些语言
//
// 浏览器里可以直接预览：scripts/posters/src/01-hero.html?lang=ja
// 需要 Google Chrome（无头渲染）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdirSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const src = join(root, 'scripts/posters/src');
const out = join(root, 'docs/posters');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const all = readdirSync(src).filter((f) => /^\d\d-.+\.html$/.test(f)).map((f) => f.replace('.html', '')).sort();
const pick = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const posters = pick.length ? all.filter((p) => pick.some((x) => p.startsWith(x))) : all;
const langs = (process.env.LANGS ?? 'zh-Hans,en,ja').split(',').map((s) => s.trim()).filter(Boolean);

if (!existsSync(CHROME)) {
  console.error(`✗ 需要 Google Chrome：${CHROME}`);
  process.exit(1);
}

for (const lang of langs) {
  mkdirSync(join(out, lang), { recursive: true });
  for (const name of posters) {
    const target = join(out, lang, `${name}.png`);
    const url = `file://${join(src, `${name}.html`)}?lang=${lang}`;
    execFileSync(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=2',
        '--window-size=1440,900',
        '--default-background-color=00000000',
        // 等字体与图片解码完再截
        '--virtual-time-budget=2500',
        `--screenshot=${target}`,
        url,
      ],
      { stdio: 'ignore' },
    );
    console.log(`  ${lang}/${name}.png`);
  }
}

/**
 * README 用的缩略图：PNG 单张 2~3 MB，直接嵌进 GitHub README 首屏会很慢。
 * 这里生成宽 1400 的 WebP（约 70 KB），用 sips + cwebp 都不如 Pillow 稳，
 * 但仓库里没有 Python 依赖 —— 所以用 Chrome 自己转：把 PNG 画进 canvas 再导出 WebP。
 */
async function thumbs() {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage();
  for (const lang of langs) {
    const dir = join(out, 'thumb', lang);
    mkdirSync(dir, { recursive: true });
    for (const name of posters) {
      const src = join(out, lang, `${name}.png`);
      const dataUrl = `data:image/png;base64,${readFileSync(src).toString('base64')}`;
      const b64 = await page.evaluate(async (url) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const w = 1400;
        const h = Math.round((img.height / img.width) * w);
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (const byte of bytes) s += String.fromCharCode(byte);
        return btoa(s);
      }, dataUrl);
      writeFileSync(join(dir, `${name}.webp`), Buffer.from(b64, 'base64'));
      console.log(`  thumb/${lang}/${name}.webp`);
    }
  }
  await browser.close();
}

if (!process.argv.includes('--no-thumbs')) await thumbs();
console.log(`\n海报在 ${out}`);
