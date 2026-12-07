// 复制 pdf.js 运行时资源（cmaps / standard_fonts / wasm / iccs）到应用 public 目录
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = dirname(require.resolve('pdfjs-dist/package.json'));
const out = resolve(process.cwd(), process.argv[2] ?? 'public/pdfjs');
mkdirSync(out, { recursive: true });
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const src = join(root, d);
  if (existsSync(src)) cpSync(src, join(out, d), { recursive: true });
}
console.log(`pdf.js assets → ${out}`);
