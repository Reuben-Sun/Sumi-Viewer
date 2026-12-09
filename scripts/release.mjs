#!/usr/bin/env node
/**
 * 发版：统一改版本号 → 提交 → 打 tag →（可选）推送。推送 tag 后由
 * .github/workflows/release.yml 自动构建 macOS / Windows /（已配置签名时）Android 并发布到 Release。
 *
 * 用法：
 *   node scripts/release.mjs 0.2.0            # 本地改好、提交并打 tag，最后打印推送命令
 *   node scripts/release.mjs 0.2.0 --push     # 同上并直接推送（触发发布）
 *   node scripts/release.mjs 0.2.0-beta.1     # 带 “-” 的版本号会发成预发布
 *
 * 会改的地方（版本号必须一致，CI 会校验 tag 与 apps/desktop/package.json 是否相同）：
 *   根目录与所有工作区包的 package.json（apps/*、packages/*）、package-lock.json、
 *   packages/shell-ext/crate/Cargo.toml（[package] 的 version）与 Cargo.lock 中本 crate 的条目、
 *   apps/mobile/android/app/build.gradle（versionName；versionCode 自动 +1，安卓要求单调递增）
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [version, ...rest] = process.argv.slice(2);
const push = rest.includes('--push');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const die = (m) => {
  console.error(`✗ ${m}`);
  process.exit(1);
};

if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) die('用法：node scripts/release.mjs <版本号，如 0.2.0> [--push]');
const tag = `v${version}`;

// ── 前置检查：不在脏工作区或落后远端时发版 ──
if (git('status', '--porcelain')) die('工作区有未提交的改动，请先提交或暂存');
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') die(`当前在 ${branch} 分支，请在 main 上发版`);
git('fetch', '-q', 'origin', '--tags');
if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') die('本地落后于 origin/main，请先 git pull');
if (git('tag', '-l', tag)) die(`${tag} 已存在`);

const cur = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
const cmp = (a, b) => {
  const pa = a.split(/[.-]/).slice(0, 3).map(Number);
  const pb = b.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};
if (cmp(version, cur) < 0) die(`新版本 ${version} 小于当前 ${cur}`);

// ── 改版本号（保留原文件格式，只替换 version 字段） ──
// 所有工作区包一起改：只改 apps 时，packages/* 会停在旧版本（v0.2.0 发版后就得手动补一个提交）
const workspaces = ['apps', 'packages'].flatMap((d) =>
  readdirSync(join(root, d))
    .map((n) => `${d}/${n}/package.json`)
    .filter((f) => existsSync(join(root, f))),
);
for (const f of ['package.json', ...workspaces]) {
  const p = join(root, f);
  const s = readFileSync(p, 'utf8');
  const next = s.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
  if (next === s && !s.includes(`"version": "${version}"`)) die(`${f} 里找不到 version 字段`);
  writeFileSync(p, next);
}

// Rust crate：只改 [package] 段里的 version（依赖表里也有 version = "…"，不能动）
const cargo = join(root, 'packages/shell-ext/crate/Cargo.toml');
if (existsSync(cargo)) {
  const c = readFileSync(cargo, 'utf8');
  const next = c.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${version}$2`);
  if (next === c && !c.includes(`version = "${version}"`)) die('Cargo.toml 的 [package] 里找不到 version');
  writeFileSync(cargo, next);
  // Cargo.lock 也记着本 crate 的版本；不同步的话下次 cargo build 会自己改它，留下一个脏文件
  const lock = join(dirname(cargo), 'Cargo.lock');
  if (existsSync(lock)) {
    const l = readFileSync(lock, 'utf8');
    writeFileSync(lock, l.replace(/(name = "mcomic_shell"\nversion = ")[^"]*(")/, `$1${version}$2`));
  }
}

const gradle = join(root, 'apps/mobile/android/app/build.gradle');
let g = readFileSync(gradle, 'utf8');
const code = Number(/versionCode\s+(\d+)/.exec(g)?.[1]);
if (!code) die('build.gradle 里找不到 versionCode');
g = g.replace(/versionCode\s+\d+/, `versionCode ${code + 1}`).replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
writeFileSync(gradle, g);

// 工作区包的版本写在 package-lock.json 里；不同步的话 CI 的 npm ci 会直接失败
execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });

git('add', '-A');
git('commit', '-q', '-m', `release: ${tag}`);
git('tag', '-a', tag, '-m', tag);
console.log(`\n✓ 已提交并打 tag ${tag}（versionCode ${code} → ${code + 1}）`);

if (push) {
  execFileSync('git', ['push', 'origin', 'main', tag], { cwd: root, stdio: 'inherit' });
  console.log(`\n✓ 已推送。GitHub Actions 正在构建并发布：Actions → release`);
} else {
  console.log(`\n检查无误后推送以触发发布：\n  git push origin main ${tag}\n撤销：git tag -d ${tag} && git reset --hard HEAD~1`);
}
