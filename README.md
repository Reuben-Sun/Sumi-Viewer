# Sumi Viewer 墨

漫画 / PDF 阅读器 + MCOMIC 漫画容器编辑器。

- **Windows 编辑器**（Electron）：Eagle 式资料库（文件留在原处，只建索引）、MCOMIC 编辑（拖拽排序 / 插入 / 删除 / 替换 / 封面 / 元数据 / 撤销重做 / Fast Save / 整理空间）、导入（图片文件夹 / CBZ / PDF，压缩包拖入默认转 MCOMIC）、导出（CBZ / 图片）、阅读器
- **Android 阅读器**（Capacitor）：书架、继续阅读、MCOMIC / PDF / CBZ 阅读、“用其他应用打开”
- **iPadOS**（后续）：复用移动端 Web UI，`npx cap add ios` + iOS 版文件插件

格式规范见 [`temp/comic-format-design.md`](temp/comic-format-design.md)，开发大纲见 [`docs/PLAN.md`](docs/PLAN.md)。

## 仓库结构

```
packages/core     @sumi/core    MCOMIC v1 读写（纯 TS，三端共用）：双头部槽、XXH3 校验、Fast Save、Compact、撤销、CBZ 读写、自然排序
packages/reader   @sumi/reader  共享阅读器 React 组件：单页 / 双页 / 条漫、RTL、缩放、手势、预取 LRU；MCOMIC / PDF(pdf.js) / CBZ 数据源
packages/cli      @sumi/cli     mcomic 命令行（info / verify / pack / unpack / compact / edit）
packages/shell-ext   Rust COM DLL：Windows 缩略图 / 预览窗格 / 属性处理器
apps/desktop      Electron 桌面端（Windows 为主，macOS 可构建）
apps/mobile       Capacitor 移动端（Android；iOS 预留）
```

## 开发

需要 Node 22.12+（推荐 24）。

```bash
npm install
npm test                 # core 单元测试
npm run typecheck

npm run dev:desktop      # Electron + Vite 热更新
npm run build:cli && npm run cli -- info some.mcomic

npm run dev:mobile       # 浏览器中调试移动端 UI（Web 回落文件访问）
```

## 打包

### Windows

```bash
npm run dist:win         # → apps/desktop/release/SumiViewer-Setup-<ver>-<arch>.exe
```

安装器会注册 `.mcomic`（ProgID `MComic.Document`）、`.cbz`、`.pdf` 文件关联，以及 Windows 系统集成（见下节）。
生产环境请配置 EV 代码签名（`CSC_LINK` / `CSC_KEY_PASSWORD`）。在 macOS 上交叉构建安装器需先 `softwareupdate --install-rosetta`（makensis 为 x86 工具）。

### Windows 系统集成（缩略图 / 预览窗格 / 属性）

`packages/shell-ext` 是一个 Rust 编写的进程内 COM DLL，注册三个 COM 类：

| 接口 | 作用 | 注册点 |
|---|---|---|
| `IThumbnailProvider` | 资源管理器大图标/超大图标视图显示封面 | `ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}` |
| `IPreviewHandler` | 预览窗格显示封面 + 前 3 页 + 页数 | `ShellEx\{8895B1C6-B41F-4C1C-A562-0D564250836F}` |
| `IPropertyStore` | “详细信息”与搜索可读标题/作者/标签/页数 | `ShellEx\{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}` |

实现要点：同时支持 `IInitializeWithStream`（网盘占位文件）与 `IInitializeWithFile`；缩略图只读头部 + 封面块，封面损坏回落页 0，再失败返回 `E_FAIL` 让 Explorer 用默认图标；加密文件直接回落默认图标；无全局可变业务状态，可被 `dllhost.exe` 多线程并发调用。

构建与验证：

```bash
rustup target add x86_64-pc-windows-gnullvm aarch64-pc-windows-gnullvm
node scripts/build-shell-ext.mjs --both   # → apps/desktop/shell-ext/*.dll
cd packages/shell-ext/crate && cargo test  # 解析器测试（读取 TS 核心库生成的真实文件）
```

安装后用「设置 → Windows 系统集成」可启用/停用与自检；安装器默认已按当前用户注册（HKCU，无需管理员）。

### Android

需要 JDK 21 与 Android SDK（platform 37、build-tools）。

```bash
npm run build:android    # → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
cd apps/mobile && npx cap open android   # 用 Android Studio 打开
```

`JAVA_HOME` 必须是 JDK 21（Android Studio 自带的 JBR 即可：`/Applications/Android Studio.app/Contents/jbr/Contents/Home`）。

装到真机：

```bash
ADB=~/Library/Android/sdk/platform-tools/adb
$ADB install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

vivo / OPPO 等机型需要先在开发者选项里允许「USB 安装」，否则会报 `INSTALL_FAILED_ABORTED: User rejected permissions`。

真机调试 WebView（debug 包运行中）：

```bash
node scripts/android-eval.mjs "document.querySelector('.sumi-pageno')?.textContent"
node scripts/android-eval.mjs --json "({w: innerWidth, h: innerHeight})"
```

发布包签名（`keystore.properties` 与本机 keystore 都不入库）：

```bash
cd apps/mobile/android
keytool -genkeypair -v -keystore sumi-release.jks -alias sumi \
  -keyalg RSA -keysize 2048 -validity 10000
printf 'storeFile=sumi-release.jks\nstorePassword=***\nkeyAlias=sumi\nkeyPassword=***\n' > keystore.properties
./gradlew assembleRelease   # → apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

没有 `keystore.properties` 时 release 任务照常编译（不签名），日常 `assembleDebug` 不受影响。
R8 会保留 Capacitor 插件（`proguard-rules.pro` 里按注解保留），已在真机验证过 release 包的 SAF 导入与大文件随机读。

发布版请在 `apps/mobile/android/app/build.gradle` 配置 `signingConfigs`，然后 `npm run android:release -w @sumi/mobile`。
### macOS 缩略图（Quick Look 扩展）

Finder 里的封面缩略图由 `apps/desktop/macos/quicklook/SumiThumbnailProvider.swift` 提供，
解析直接复用 `packages/shell-ext` 的 Rust 解析器（和 Windows Shell 扩展同一份代码，
新增 C ABI：`packages/shell-ext/src/ffi.rs`）。

不需要 Xcode 工程，一条命令构建 + 注册 + 自检：

```bash
npm run build:quicklook -- --register --test /path/to/book.mcomic
# → apps/desktop/release/quicklook/SumiThumbnail.appex（ad-hoc 签名）
# → 宿主 apps/desktop/release/quicklook/Sumi Viewer.app（含 com.sumi.mcomic 的 UTI 声明）
# → thumbnail.png：QLThumbnailGenerator 实际生成的图（和 Finder 图标视图同一条链路）
```

`qlmanage -t` 对"只有缩略图扩展、没有预览扩展"的类型会一直等（扩展进程都不会启动），
所以自检走 `QLThumbnailGenerator`；用它生成的 PNG 就是对 Finder 显示的缩略图。

把扩展装进真正的 app：

```bash
npm run dist:mac
npm run build:quicklook -- --embed "apps/desktop/release/mac/Sumi Viewer.app"
```

注意：

- 本地是 ad-hoc 签名（`codesign --sign -`），够开发用；分发必须 Developer ID + 公证，
  否则新系统会拒绝加载扩展。
- 宿主 app 的 `Info.plist` 必须声明 `UTExportedTypeDeclarations`（`com.sumi.mcomic`），
  否则 `.mcomic` 只是动态 UTI，QuickLook 根本不会想到我们；这一步 electron-builder 已在
  `electron-builder.yml` 的 `mac.extendInfo` 里配好。
- 扩展是沙箱的（`com.apple.security.app-sandbox`），只能读系统交给它的那个文件。
- 换过扩展二进制后要重启 `quicklookd`，脚本在 `--register` 里已经做了。

#### 签名：ad-hoc / Apple Development / Developer ID

| 身份 | 能做什么 | 怎么来 |
|---|---|---|
| `-`（ad-hoc，默认） | 本机能用；发给别人 Gatekeeper 直接拦，扩展也可能不加载 | 无需配置 |
| `Apple Development` | 本机开发更"正式"（钥匙串里有私钥就能签），仍**不能分发**，证书一年过期 | Xcode 登录 Apple ID 后自动生成（免费账号即可） |
| `Developer ID Application` | 可分发 + 可公证，用户装完不再需要"右键 → 打开" | **需要付费 Apple Developer Program**，在 Xcode → Settings → Accounts → Manage Certificates → `+` → Developer ID Application |

先看本机有什么：

```bash
security find-identity -v -p codesigning
# 1) ... "Apple Development: 你的名字 (TEAMID)"   ← 只有这个就配不出 Developer ID
```

用现成身份签扩展 + 打 DMG：

```bash
export ID="Apple Development: 你的名字 (TEAMID)"        # 或 Developer ID Application: ...
npm run package:mac -- --arch arm64 --identity "$ID"
```

要正式分发（Developer ID + 公证）：

```bash
# 1) 公证凭据一次性存进钥匙串（应用专用密码，不是 Apple ID 密码）
xcrun notarytool store-credentials sumi \
  --apple-id you@example.com --team-id TEAMID --password <app-specific-password>

# 2) 让 electron-builder 用同一身份签主包与 Electron 框架（它会带 JIT 等 entitlements）
export CSC_NAME="Developer ID Application: 你的名字 (TEAMID)"

# 3) 打 DMG → 提交公证 → 装订票据
npm run package:mac -- --identity "$CSC_NAME" --notarize --notary-profile sumi
```

`--notarize` 会先检查身份：没有 Developer ID 证书时立即退出，不会白打一遍包。
CI 想启用同样需要：证书导出成 `.p12` 存 `CSC_LINK`（base64）或 `CSC_NAME` + 证书导入步骤，
外加公证凭据（`NOTARY_PROFILE` 指向预先存好的钥匙串 profile，或 App Store Connect API Key）。

## 发版

推送 `v*` tag 后，GitHub Actions（`.github/workflows/release.yml`）会自动构建并发布到 Release，不用再手动上传：

```bash
npm run release -- 0.2.0 --push      # 改版本号 → 提交 → 打 tag → 推送
```

- `scripts/release.mjs` 会同时改 `package.json`、`apps/desktop`、`apps/mobile`、`package-lock.json` 与安卓的 `versionName` / `versionCode`（自动 +1）。要求工作区干净、在 `main`、不落后远端。不加 `--push` 时只在本地提交和打 tag，方便先检查。
- 产物：macOS arm64 / x64 两个 DMG（含 Quick Look 扩展）、Windows x64 / arm64 两个安装包（含缩略图扩展）、配置了签名时的 Android APK，以及 `SHA256SUMS.txt`。更新记录按上一个 tag 之后的提交自动生成。
- 版本号带 `-`（如 `0.2.0-beta.1`）会发成预发布。
- 发版前想先验证：Actions → release → Run workflow，默认只构建不发布。
- 整条流程约 10 分钟，Windows 最慢。

**Android 签名**：CI 只有在仓库配置了下面 4 个 Secrets（Settings → Secrets and variables → Actions）时才会出签名版 APK 并发布；没配置时只构建调试版存档，不发布——CI 的调试签名每次都不同，用户装了之后无法覆盖升级。

| Secret | 内容 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | keystore 文件的 base64：`base64 -i sumi-release.jks \| pbcopy` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | 密钥别名 |
| `ANDROID_KEY_PASSWORD` | 密钥密码（与 keystore 密码相同可不填） |

必须用和本地 `keystore.properties` 相同的那个 keystore，否则已经装了旧版的用户无法升级。

本机打 macOS 包：`npm run package:mac`（与 CI 同一个脚本，产物在 `apps/desktop/release/`）。

## 关键实现说明

| 设计文档 | 实现 |
|---|---|
| Rust `mcomic-core` | TypeScript `@sumi/core`，二进制布局逐字节遵循规范（XXH3 用 hash-wasm，zstd 解压 fzstd，压缩用 Node 内置 zstd） |
| Fast Save §6.3 | 新块追加 → fdatasync → 写入另一 Header 槽 → fdatasync；崩溃 / 撕裂写均回退上一版本（有测试） |
| 撤销最近保存 §6.4 | `Editor.undoLastSave()` 将上一槽内容以更高 seq 重新提交 |
| Compact §4.2 | 临时文件 → sync → rename；页面块原样拷贝（不重新编码），相同内容去重 |
| 封面 §3.7 | 编辑器生成 ≤512px WebP 封面块；黑白页无损与有损择小 |
| 进度 §8.3 | 以 `page_id` 为键，重排 / 替换后仍指向同一页 |
| Android 读取 | SAF 持久授权引用原文件；随机读走 WebView 拦截路由 `/_sumi/read`（二进制，免 base64） |
| Android 阅读体验 | 沉浸式全屏 + 常亮；音量键翻页（仅阅读器内占用，由 `MainActivity.dispatchKeyEvent` 转发到 `@sumi/reader` 的 `externalNav` 通道）；顶栏/底条高度用 CSS 变量，舞台按变量让位，UI 显示时不遮画面 |
| 跳页 / 书签 / 连翻 | `@sumi/reader`：点页码输入（`parsePageInput` 支持 `12`、`12/300`、全角、小数，超范围钳到首尾）；书签以 `page_id` 为键（重排后仍指向同一页），面板可跳转/删除；按住左右区域 480ms 后每 320ms 自动翻页，移动或双指即停 |
| 阅读亮度 | Android `WindowManager.LayoutParams.screenBrightness`（-1 跟随系统，0.05~1 固定），退出阅读器还原；UI 百分比下限 10% 防止拖到全黑 |
| 导入文件夹 | SAF `ACTION_OPEN_DOCUMENT_TREE` + `DocumentsContract` 递归扫描（深度 3），绕开 vivo 等选择器不列未知扩展名（`.mcomic`）的问题，也支持一次导入整个合集 |
| 标签写回 | 「写回文件」：MCOMIC 写 `meta.tags`（快存，只追加）；CBZ/PDF 写同目录 `<文件>.sumi.json`（不动原文件）。索引时若库条目丢失，用随行 JSON 把标签找回来 |
| macOS 缩略图 | Swift `QLThumbnailProvider`（`apps/desktop/macos/quicklook/`）+ Rust 静态库（`packages/shell-ext` 的 `mcomic_cover_bytes`）；手写 Info.plist / entitlements，`scripts/build-quicklook.mjs` 一条命令构建签名注册；`--identity` 可换 Apple Development / Developer ID，真身份自动带 hardened runtime + 时间戳 |
| 压缩包自动转换 | 拖入 / 打开的 `.cbz`、`.zip` 默认按当前编码设置转码（默认 WebP q92，黑白与无损择小）写成 `原名.mcomic`，原包不动；多个压缩包各转一本；`Shift` 拖入则跳过转换，直接当书入库 |

## 后续

- iPadOS 文件插件 + Quick Look 扩展（macOS 侧同构实现，复用本仓库解析逻辑）
- 口令加密（AEAD）、Trailer（SHA-256）、ThumbnailCache 块
- Android `DocumentsProvider`
