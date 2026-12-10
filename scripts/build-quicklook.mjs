#!/usr/bin/env node
/**
 * 构建 macOS Quick Look 缩略图扩展（.appex），并组装一个可注册的宿主 .app。
 *
 * 不依赖 Xcode 工程：
 *   1. cargo（quicklook profile）编 Rust 解析器的静态库（arm64 + x86_64 → lipo 成通用库）
 *   2. swiftc 编 Swift 扩展，入口用 -e _NSExtensionMain（appex 的标准入口）
 *   3. 手写 Info.plist / entitlements，ad-hoc 签名
 *   4. 组装宿主 app（含 com.sumi.mcomic 的 UTI 声明，LaunchServices 才会把 .mcomic 认成我们的类型）
 *
 * 用法：
 *   node scripts/build-quicklook.mjs                 # 构建到 apps/desktop/release/quicklook/
 *   node scripts/build-quicklook.mjs --register      # 构建 + lsregister + pluginkit 注册
 *   node scripts/build-quicklook.mjs --embed "<Sumi Viewer.app>"   # 塞进现有 app 的 Contents/PlugIns
 *   node scripts/build-quicklook.mjs --test <file.mcomic>          # 用 qlmanage 生成缩略图验证
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? true) : undefined;
};

const crateDir = join(root, 'packages/shell-ext/crate');
const srcDir = join(root, 'apps/desktop/macos/quicklook');
const outDir = join(root, 'apps/desktop/release/quicklook');
const APPEX_NAME = 'SumiThumbnail.appex';
const HOST_NAME = 'Sumi Viewer.app';
const BUNDLE_ID_APP = 'com.sumi.viewer';
/**
 * 签名身份：
 *   -（默认）ad-hoc：本机能用，分发给别人会被 Gatekeeper 拦
 *   "Developer ID Application: XXX (TEAMID)"：可分发 + 可公证
 *   "Apple Development: XXX (TEAMID)"：本机开发够用，不能正式分发、一年过期
 * 也可用环境变量 SUMI_SIGN_IDENTITY 指定。
 */
const identity = String(flag('--identity') ?? process.env.SUMI_SIGN_IDENTITY ?? '-');
const isAdhoc = identity === '-';
const BUNDLE_ID_EXT = 'com.sumi.viewer.thumbnails';
const MIN_MACOS = '11.0';

const run = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });

/** 统一签名：真身份一律带 hardened runtime + 时间戳（公证的硬性要求） */
function sign(target, entitlements) {
  const a = ['--force', '--sign', identity];
  if (isAdhoc) a.push('--timestamp=none');
  else a.push('--options', 'runtime', '--timestamp');
  if (entitlements) a.push('--entitlements', entitlements);
  a.push(target);
  run('codesign', a);
}

const TARGETS = [
  { triple: 'aarch64-apple-darwin', arch: 'arm64' },
  { triple: 'x86_64-apple-darwin', arch: 'x86_64' },
];

// ── 1) Rust 静态库 ─────────────────────────────────────────────
function buildRust() {
  /** arch → 该架构的静态库路径 */
  const libs = new Map();
  const installed = execFileSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' });
  for (const t of TARGETS) {
    if (t.triple !== hostTriple() && !installed.includes(t.triple)) {
      console.log(`[quicklook] 跳过 ${t.triple}：未安装（rustup target add ${t.triple} 可出通用包）`);
      continue;
    }
    run('cargo', ['build', '--profile', 'quicklook', '--target', t.triple], { cwd: crateDir });
    libs.set(t.arch, join(crateDir, 'target', t.triple, 'quicklook', 'libmcomic_shell.a'));
  }
  if (!libs.size) throw new Error('没有可用的 Rust 静态库');
  return libs;
}

function hostTriple() {
  return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
}

// ── 2) Swift 扩展二进制 ─────────────────────────────────────────
function buildExtension(rustLibs) {
  const appex = join(outDir, APPEX_NAME);
  const macosDir = join(appex, 'Contents/MacOS');
  mkdirSync(macosDir, { recursive: true });
  const bin = join(macosDir, 'SumiThumbnail');
  const slices = [];
  for (const [arch, lib] of rustLibs) {
    const out = `${bin}-${arch}`;
    run('xcrun', [
      'swiftc',
      '-O',
      '-parse-as-library',
      '-module-name',
      'SumiThumbnail',
      '-target',
      `${arch}-apple-macos${MIN_MACOS}`,
      '-o',
      out,
      join(srcDir, 'SumiThumbnailProvider.swift'),
      // 直接给 .a 的路径：crate 同时产出 cdylib + staticlib，用 -L/-l 会优先挑到
      // .dylib（走到绝对路径依赖，扩展就只能在这台机器上跑）
      lib,
      '-framework',
      'AppKit',
      '-framework',
      'QuickLookThumbnailing',
      // appex 的标准入口（等价于 Xcode 扩展 target 的 -e _NSExtensionMain）。
      // 注意不能加 -undefined dynamic_lookup：那会让缺 Rust 符号的架构也「链接成功」，
      // 装到 Intel 上运行时才崩。
      '-Xlinker',
      '-e',
      '-Xlinker',
      '_NSExtensionMain',
    ]);
    slices.push(out);
  }
  if (slices.length > 1) run('lipo', ['-create', ...slices, '-output', bin]);
  else cpSync(slices[0], bin);
  for (const s of slices) if (existsSync(s)) rmSync(s);
  chmodSync(bin, 0o755);
  return appex;
}

// ── 3) Info.plist / entitlements / 签名 ────────────────────────
// 扩展与宿主 App 的版本号必须跟应用一致：Finder 的「显示简介」读的是这里的值，
// 写死会在发版后仍显示旧版本。
const APP_VERSION = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
function writeManifests(appex) {
  writeFileSync(
    join(appex, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleDisplayName</key><string>Sumi Thumbnail</string>
  <key>CFBundleExecutable</key><string>SumiThumbnail</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID_EXT}</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>SumiThumbnail</string>
  <key>CFBundlePackageType</key><string>XPC!</string>
  <key>CFBundleShortVersionString</key><string>${APP_VERSION}</string>
  <key>CFBundleVersion</key><string>${APP_VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>${MIN_MACOS}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionAttributes</key>
    <dict>
      <key>QLSupportedContentTypes</key>
      <array><string>com.sumi.mcomic</string></array>
      <key>QLThumbnailMinimumDimension</key><integer>16</integer>
    </dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.quicklook.thumbnail</string>
    <key>NSExtensionPrincipalClass</key><string>SumiThumbnailProvider</string>
  </dict>
</dict>
</plist>
`,
  );
  const ent = join(outDir, 'SumiThumbnail.entitlements');
  writeFileSync(
    ent,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.files.user-selected.read-only</key><true/>
</dict>
</plist>
`,
  );
  sign(appex, ent);
  return ent;
}

// ── 4) 宿主 app（没有现成 Sumi Viewer.app 时，用它把扩展挂给系统） ──
function buildHostApp(appex) {
  const app = join(outDir, HOST_NAME);
  const macos = join(app, 'Contents/MacOS');
  const plugins = join(app, 'Contents/PlugIns');
  mkdirSync(macos, { recursive: true });
  mkdirSync(plugins, { recursive: true });

  // 空壳可执行文件：LaunchServices 要求宿主有可执行体
  const mainC = join(outDir, 'hostmain.c');
  writeFileSync(mainC, 'int main(void) { return 0; }\n');
  const hostBin = join(macos, 'SumiViewerHost');
  run('clang', ['-O2', '-o', hostBin, mainC]);

  writeFileSync(
    join(app, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleDisplayName</key><string>Sumi Viewer</string>
  <key>CFBundleExecutable</key><string>SumiViewerHost</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID_APP}</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Sumi Viewer</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${APP_VERSION}</string>
  <key>CFBundleVersion</key><string>${APP_VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>${MIN_MACOS}</string>
  <key>LSUIElement</key><true/>
  <key>UTExportedTypeDeclarations</key>
  <array>
    <dict>
      <key>UTTypeIdentifier</key><string>com.sumi.mcomic</string>
      <key>UTTypeDescription</key><string>MCOMIC 漫画</string>
      <key>UTTypeConformsTo</key><array><string>public.data</string></array>
      <key>UTTypeTagSpecification</key>
      <dict>
        <key>public.filename-extension</key><array><string>mcomic</string></array>
        <key>public.mime-type</key><array><string>application/x-mcomic</string></array>
      </dict>
    </dict>
  </array>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key><string>MCOMIC 漫画</string>
      <key>LSItemContentTypes</key><array><string>com.sumi.mcomic</string></array>
      <key>CFBundleTypeRole</key><string>Viewer</string>
    </dict>
  </array>
</dict>
</plist>
`,
  );

  rmSync(join(plugins, APPEX_NAME), { recursive: true, force: true });
  cpSync(appex, join(plugins, APPEX_NAME), { recursive: true });
  sign(app);
  return join(plugins, APPEX_NAME);
}

function register() {
  const app = join(outDir, HOST_NAME);
  const appex = join(app, 'Contents/PlugIns', APPEX_NAME);
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  run(lsregister, ['-f', app]);
  run('pluginkit', ['-a', appex]);
  // 换过二进制后旧的 QuickLook 守护进程仍在跑，会让新扩展不可用（表现为
  // QLThumbnailErrorDomain error 0），直接踢掉让它按需重启。
  try {
    run('killall', ['quicklookd', 'QuickLookUIService']);
  } catch {
    /* 没在跑就算了 */
  }
  run('qlmanage', ['-r', 'cache']);
  console.log(`[quicklook] 已注册：${appex}`);
  console.log(`[quicklook] 查看是否被识别：pluginkit -m -v | grep -i ${BUNDLE_ID_EXT}`);
}


/** 和 Finder 同一条链路：QLThumbnailGenerator → quicklookd → 我们的扩展 */
function probeSource() {
  // 用字符串拼接而不是 \(...)：这段 Swift 源码写在 JS 模板字符串里，插值转义很容易出错
  return [
    'import AppKit',
    'import ImageIO',
    'import UniformTypeIdentifiers',
    'import QuickLookThumbnailing',
    '',
    'let path = CommandLine.arguments[1]',
    'let outPath = CommandLine.arguments[2]',
    'let req = QLThumbnailGenerator.Request(',
    '  fileAt: URL(fileURLWithPath: path),',
    '  size: CGSize(width: 512, height: 512),',
    '  scale: 2,',
    '  representationTypes: .thumbnail)',
    'let sem = DispatchSemaphore(value: 0)',
    'QLThumbnailGenerator.shared.generateBestRepresentation(for: req) { rep, err in',
    '  if let rep = rep {',
    '    if let dest = CGImageDestinationCreateWithURL(',
    '      URL(fileURLWithPath: outPath) as CFURL, UTType.png.identifier as CFString, 1, nil) {',
    '      CGImageDestinationAddImage(dest, rep.cgImage, nil)',
    '      CGImageDestinationFinalize(dest)',
    '    }',
    '    print("OK " + String(rep.cgImage.width) + "x" + String(rep.cgImage.height) + " -> " + outPath)',
    '  } else if let e = err as NSError? {',
    '    print("ERR " + e.domain + "#" + String(e.code) + ": " + e.localizedDescription)',
    '  } else {',
    '    print("ERR 未知")',
    '  }',
    '  sem.signal()',
    '}',
    '_ = sem.wait(timeout: .now() + 25)',
    '',
  ].join('\n');
}

function probe(file) {
  const swiftFile = join(outDir, 'probe.swift');
  const binFile = join(outDir, 'probe');
  writeFileSync(swiftFile, probeSource());
  run('xcrun', ['swiftc', '-O', '-o', binFile, swiftFile]);
  const thumb = join(outDir, 'thumbnail.png');
  rmSync(thumb, { force: true });
  run(binFile, [resolve(file), thumb], { stdio: 'inherit' });
  if (existsSync(thumb)) console.log(`[quicklook] 缩略图：${thumb}`);
}

function test(file) {
  // qlmanage -t 对「只有缩略图扩展、没有预览扩展」的类型会一直等（进程都不启动），
  // 所以用 QLThumbnailGenerator 验证 —— 这正是 Finder 图标视图走的链路。
  probe(file);
}

// ── main ───────────────────────────────────────────────────────
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const rustLibs = buildRust();
const appex = buildExtension(rustLibs);
writeManifests(appex);

const embed = flag('--embed');
if (embed && typeof embed === 'string') {
  const target = join(resolve(embed), 'Contents/PlugIns', APPEX_NAME);
  mkdirSync(dirname(target), { recursive: true });
  rmSync(target, { recursive: true, force: true });
  cpSync(appex, target, { recursive: true });
  // 目标 app 里还有 Electron 的框架与 Helper，它们由 electron-builder（CSC_*）签过；
  // 这里只重签外层，不能加 --deep（会把已签好的嵌套代码改坏）。
  sign(resolve(embed));
  console.log(`[quicklook] 已嵌入：${target}`);
} else {
  buildHostApp(appex);
  console.log(`[quicklook] 宿主：${join(outDir, HOST_NAME)}`);
}

console.log(`[quicklook] 签名身份：${isAdhoc ? 'ad-hoc（仅本机可用）' : identity}`);
if (flag('--register')) register();
const tf = flag('--test');
if (tf && typeof tf === 'string') test(tf);
console.log('[quicklook] 完成');
