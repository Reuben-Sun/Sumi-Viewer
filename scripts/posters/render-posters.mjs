// 把 scripts/posters/src/*.html 渲染成 docs/posters/<lang>/*.png（2880×1800，1440×900 的 2 倍）。
//
//   node scripts/posters/render-posters.mjs              # 全部海报、三种语言
//   node scripts/posters/render-posters.mjs 01-hero      # 只渲染某几张
//   LANGS="ja" node scripts/posters/render-posters.mjs   # 只渲染某些语言
//
// 浏览器里可以直接预览：scripts/posters/src/01-hero.html?lang=ja
// 需要 Google Chrome（无头渲染）。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, existsSync } from 'node:fs';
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
console.log(`\n海报在 ${out}`);
