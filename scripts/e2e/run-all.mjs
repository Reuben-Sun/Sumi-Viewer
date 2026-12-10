// 一键跑全部桌面端 e2e（素材由 fixtures.mjs 自动生成，不依赖本机文件）
// 用法：npm run e2e         （会先构建 CLI 与桌面端）
import { spawnSync } from 'node:child_process';

const suites = [
  'desktop-smoke',
  'desktop-images',
  'desktop-import',
  'desktop-writeback',
  'desktop-folder-import',
  'desktop-folder-return',
  'desktop-rating',
  'desktop-i18n',
  'mobile-i18n',
  'desktop-about',
  'desktop-menu',
  'site-pages',
  'reader-edges',
  'quality-check',
  'theme-shots',
  'audit',
];
const failed = [];
for (const s of suites) {
  const t = Date.now();
  const r = spawnSync('node', [`scripts/e2e/${s}.mjs`], { encoding: 'utf8' });
  const ok = r.status === 0;
  console.log(`${ok ? '✓' : '✗'} ${s.padEnd(20)} ${((Date.now() - t) / 1000).toFixed(1)}s`);
  if (!ok) {
    failed.push(s);
    console.log((r.stdout + r.stderr).split('\n').slice(-12).join('\n'));
  }
}
console.log(failed.length ? `\n失败：${failed.join(', ')}` : '\n全部通过（截图在 /tmp/sumi-shots、/tmp/sumi-audit）');
process.exit(failed.length ? 1 : 0);
