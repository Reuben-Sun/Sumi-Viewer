#!/usr/bin/env node
/**
 * 打 macOS 安装包（DMG），本机与 CI 共用同一条流程：
 *
 *   1. 构建桌面端（渲染进程 + 主进程）
 *   2. electron-builder 按架构产出 .app（--mac dir）
 *   3. 构建 Quick Look 缩略图扩展（Rust 静态库 + Swift，通用二进制），嵌入 Contents/PlugIns 后重新签名
 *   4. 用嵌好扩展的 .app 生成 DMG（--prepackaged）
 *   5. 挂载 DMG 逐项校验：主程序架构、扩展存在且为通用二进制、签名、不含 Windows DLL
 *
 * 用法：node scripts/package-mac.mjs [--arch arm64,x64] [--skip-build]
 * 产物：apps/desktop/release/SumiViewer-<版本>-mac-<arch>.dmg
 *
 * 签名：
 *   - 默认 ad-hoc：本机可用；发给别人会被 Gatekeeper 拦。
 *   - 配好 Developer ID 后（推荐）：让 electron-builder 签主包（CSC_LINK / CSC_NAME），
 *     再用 --identity 让 Quick Look 扩展用同一个身份签，最后 --notarize 提交公证并装订：
 *
 *       export CSC_NAME="Developer ID Application: 名字 (TEAMID)"
 *       npm run package:mac -- --identity "$CSC_NAME" --notarize --notary-profile sumi
 *
 *   - 公证凭据一次性存进钥匙串：xcrun notarytool store-credentials sumi \
 *       --apple-id you@example.com --team-id TEAMID --password <app-specific-password>
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const release = join(desktop, 'release');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const archs = opt('--arch', 'arm64,x64').split(',').map((s) => s.trim());
const version = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version;
const APP = 'Sumi Viewer.app';
/** electron-builder 的输出目录：x64 是 mac/，其余是 mac-<arch>/ */
const appDir = (arch) => join(release, arch === 'x64' ? 'mac' : `mac-${arch}`, APP);
const lipoArch = { arm64: 'arm64', x64: 'x86_64' };
/** 签名身份：--identity 或环境变量；'-'/未设置 = ad-hoc */
const identity = String(opt('--identity', process.env.SUMI_SIGN_IDENTITY ?? '-'));
const isAdhoc = identity === '-';
/** 公证：需要 Developer ID 身份 + notarytool 钥匙串凭据 */
const notarize = args.includes('--notarize');
const notaryProfile = opt('--notary-profile', process.env.NOTARY_PROFILE ?? 'sumi');

const run = (cmd, a, o = {}) => execFileSync(cmd, a, { stdio: 'inherit', cwd: root, ...o });
const out = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', cwd: root });
/** codesign -dv 把信息打在 stderr，且退出码为 0，得单独抓 */
const signInfo = (target) => {
  // -dvv 才有 Authority= 行（-dv 只有 TeamIdentifier）
  const r = spawnSync('codesign', ['-dvv', target], { encoding: 'utf8' });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
};
// 不让 electron-builder 自动挑钥匙串里的证书：本机若有 “Apple Development” 证书，它会拿来签名
// 并弹钥匙串授权（无人值守时会一直卡住）；这种证书本也不能用于分发。统一 ad-hoc，与 CI 一致。
// 以后有 Developer ID 时，显式设置 CSC_LINK / CSC_NAME 即可（见 docs）。
const builderEnv = { ...process.env };
if (!builderEnv.CSC_LINK && !builderEnv.CSC_NAME) builderEnv.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
const builder = (a) =>
  run('npx', ['electron-builder', ...a, '--config', 'electron-builder.yml', '--publish', 'never'], { cwd: desktop, env: builderEnv });
const step = (s) => console.log(`\n[package-mac] ${s}`);

// 公证的前置条件先查，别等打完 DMG 才失败
if (notarize && isAdhoc) {
  console.error('[package-mac] --notarize 需要真正的身份（Developer ID Application），当前是 ad-hoc');
  process.exit(1);
}
if (notarize && !String(identity).includes('Developer ID Application')) {
  console.error(`[package-mac] 公证只接受 Developer ID Application 证书，当前身份：${identity}`);
  process.exit(1);
}

if (process.platform !== 'darwin') {
  console.error('package-mac 只能在 macOS 上运行（需要 swiftc / codesign / hdiutil）');
  process.exit(1);
}

if (!args.includes('--skip-build')) {
  step('构建桌面端');
  run('npm', ['run', 'build', '-w', '@sumi/desktop']);
}

for (const arch of archs) {
  step(`electron-builder → ${arch} .app`);
  rmSync(dirname(appDir(arch)), { recursive: true, force: true });
  builder(['--mac', 'dir', `--${arch}`]);
  if (!existsSync(appDir(arch))) throw new Error(`没有生成 ${appDir(arch)}`);
  if (builderEnv.CSC_IDENTITY_AUTO_DISCOVERY === 'false') {
    // 跳过签名时，改名后的 Helper 子程序（x64 尤其如此）完全没有签名，后续给主包签名会失败、
    // Apple 芯片上也无法启动。先整体签一遍，再嵌入扩展（扩展会按自己的 entitlements 单独签）。
    // 有身份时用身份签（--deep 只是为了覆盖 Helper；正式分发建议直接给 electron-builder 配 CSC_*）。
    const a = ['--force', '--deep', '--sign', identity];
    if (isAdhoc) a.push('--timestamp=none');
    else a.push('--options', 'runtime', '--timestamp');
    run('codesign', [...a, appDir(arch)]);
  }
}

step('构建 Quick Look 扩展并嵌入');
// 第一次构建扩展（含 Rust/Swift），后续 --embed 走 cargo/swift 增量，几秒内完成
for (const arch of archs) run('node', ['scripts/build-quicklook.mjs', '--embed', appDir(arch), '--identity', identity]);

for (const arch of archs) {
  step(`DMG → ${arch}`);
  builder(['--mac', 'dmg', `--${arch}`, '--prepackaged', appDir(arch)]);
}

step('校验 DMG 内容');
const problems = [];
for (const arch of archs) {
  const dmg = join(release, `SumiViewer-${version}-mac-${arch}.dmg`);
  if (!existsSync(dmg)) {
    problems.push(`缺少 ${dmg}`);
    continue;
  }
  const attach = out('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', dmg]);
  const mount = attach.trim().split('\n').pop().split('\t').pop().trim();
  try {
    const app = join(mount, APP);
    const check = (ok, msg) => {
      console.log(`  ${ok ? '✓' : '✗'} [${arch}] ${msg}`);
      if (!ok) problems.push(`[${arch}] ${msg}`);
    };
    const mainArchs = out('lipo', ['-archs', join(app, 'Contents/MacOS/Sumi Viewer')]).trim();
    check(mainArchs === lipoArch[arch], `主程序架构 ${mainArchs}`);
    const ext = join(app, 'Contents/PlugIns/SumiThumbnail.appex/Contents/MacOS/SumiThumbnail');
    const extArchs = existsSync(ext) ? out('lipo', ['-archs', ext]).trim() : '缺失';
    check(extArchs.includes(lipoArch[arch]), `Quick Look 扩展 ${extArchs}`);
    let signOk = true;
    try {
      execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });
    } catch {
      signOk = false;
    }
    check(signOk, '签名校验（--deep --strict）');
    if (!isAdhoc) {
      const info = signInfo(join(app, 'Contents/PlugIns/SumiThumbnail.appex'));
      const who = /Authority=([^\n]+)/.exec(info)?.[1] ?? '(未识别)';
      check(/Developer ID Application|Apple Development/.test(who), `扩展签名身份 ${who.trim()}`);
    }
    const dlls = readdirSync(join(app, 'Contents/Resources')).filter((f) => f.endsWith('.dll'));
    check(dlls.length === 0, `不含 Windows DLL（${dlls.length}）`);
    const uti = out('/usr/libexec/PlistBuddy', ['-c', 'Print :UTExportedTypeDeclarations:0:UTTypeIdentifier', join(app, 'Contents/Info.plist')]).trim();
    check(uti === 'com.sumi.mcomic', `声明 .mcomic 类型（${uti}）`);
  } finally {
    execFileSync('hdiutil', ['detach', '-quiet', mount]);
  }
}
if (problems.length) {
  console.error(`\n[package-mac] 校验失败：\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`\n[package-mac] 完成：${archs.map((a) => `SumiViewer-${version}-mac-${a}.dmg`).join('、')}`);
