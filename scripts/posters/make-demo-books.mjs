#!/usr/bin/env node
/**
 * 用原始插画打出海报用的演示书库：/tmp/sumi-poster-demo/books/*.mcomic
 *
 *   node scripts/posters/make-demo-books.mjs [原图目录]
 *
 * 默认原图目录是 ~/Downloads/flat（flat-01.png …）。只挑选衣着完整、构图妥当的那几张，
 * 组成八本虚构的书；第 1 页是封面，第 2、3 页会落在双页对开的位置，所以这三页要最稳妥。
 * 图片会先缩到最长边 1400（PNG）。sips 在部分系统上不能写 WebP，所以这里不强求格式。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = process.argv[2] ?? join(homedir(), 'Downloads/flat');
const ROOT = resolve(import.meta.dirname, '../..');
const DEMO = '/tmp/sumi-poster-demo';
const BOOKS = join(DEMO, 'books');

/** id → 在原图目录里的文件名前缀（flat-<id>） */
const SAFE = ['02', '05', '15', '16', '19', '21', '32', '34', '49', '51', '53', '56', '57'];

const DEFS = [
  ['冬の余光 第1巻', ['15', '16', '02', '32', '56', '57'], '雪見 透'],
  ['冬の余光 第2巻', ['16', '51', '53', '49', '21', '19'], '雪見 透'],
  ['冬の余光 第3巻', ['02', '32', '34', '56', '57', '15'], '雪見 透'],
  ['夏の残響 第1巻', ['51', '53', '49', '21', '19', '56'], '夏目 みなと'],
  ['夏の残響 第2巻', ['32', '34', '15', '16', '02', '57'], '夏目 みなと'],
  ['春の余白 短編集', ['53', '49', '51', '19', '21', '56'], '白井 ゆき'],
  ['秋の手紙 短編集', ['19', '21', '32', '15', '16', '02'], '篠原 あおい'],
  ['画集 墨と光', ['34', '56', '57', '49', '51', '53'], '紫苑 ことり'],
];

if (!existsSync(SRC)) {
  console.error(`✗ 找不到原图目录：${SRC}\n  用法：node scripts/posters/make-demo-books.mjs <原图目录>`);
  process.exit(1);
}

const files = readdirSync(SRC);
const findSrc = (id) => {
  for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
    const name = files.find((f) => f === `flat-${id}${ext}`);
    if (name) return join(SRC, name);
  }
  throw new Error(`找不到 flat-${id}.*`);
};

// 用 macOS 自带的 sips 缩放，不依赖第三方库（sips 写不了 WebP，直接出 PNG）
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });

rmSync(DEMO, { recursive: true, force: true });
mkdirSync(BOOKS, { recursive: true });

for (const [title, ids, author] of DEFS) {
  for (const id of ids) if (!SAFE.includes(id)) throw new Error(`${title} 用了未列入白名单的图：${id}`);
  const folder = join(DEMO, 'src', title);
  mkdirSync(folder, { recursive: true });
  ids.forEach((id, i) => {
    const out = join(folder, `${String(i + 1).padStart(3, '0')}.png`);
    run('sips', ['-Z', '1400', findSrc(id), '--out', out]);
  });
  run('node', ['packages/cli/dist/mcomic.js', 'pack', folder, '-o', join(BOOKS, `${title}.mcomic`), '--title', title, '--author', author, '--rtl']);
  console.log(`  ${title}.mcomic`);
}
console.log(`\n演示书库：${BOOKS}`);
