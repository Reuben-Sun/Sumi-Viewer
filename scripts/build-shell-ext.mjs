// 构建 Windows Shell 扩展（缩略图 / 预览 / 属性）并复制到桌面端 packaging 目录
//
// 用法：node scripts/build-shell-ext.mjs [--both]
//   --both  同时构建 x64 与 arm64（默认只构建 x64）
//
// 依赖：Rust（rustup target add x86_64-pc-windows-gnullvm）+ llvm-mingw（交叉编译）
// 在 Windows 上可用 MSVC 工具链：rustup target add x86_64-pc-windows-msvc 后改为 msvc target。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const both = process.argv.includes('--both');
const root = resolve(import.meta.dirname, '..');
const crateDir = join(root, 'packages/shell-ext/crate');
const outDir = join(root, 'apps/desktop/shell-ext');
const cargo = process.env.CARGO ?? join(homedir(), '.cargo/bin/cargo');

const targets = [
  { triple: 'x86_64-pc-windows-gnullvm', arch: 'x64' },
  ...(both ? [{ triple: 'aarch64-pc-windows-gnullvm', arch: 'arm64' }] : []),
];

if (!existsSync(cargo)) {
  console.error(`找不到 cargo（${cargo}）。请安装 Rust：https://rustup.rs`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

for (const t of targets) {
  console.log(`构建 ${t.triple} …`);
  execFileSync(cargo, ['build', '--release', '--target', t.triple], { cwd: crateDir, stdio: 'inherit' });
  const dll = join(crateDir, 'target', t.triple, 'release', 'mcomic_shell.dll');
  if (!existsSync(dll)) throw new Error(`未生成 ${dll}`);
  const dest = join(outDir, `mcomic_shell-${t.arch}.dll`);
  copyFileSync(dll, dest);
  console.log(`  → ${dest} (${(statSync(dest).size / 1024).toFixed(0)} KB)`);
}
