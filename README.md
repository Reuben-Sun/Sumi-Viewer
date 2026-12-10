# Sumi Viewer

漫画 / PDF 阅读器 + MCOMIC 漫画容器编辑器。

**简体中文** · [English](README.en.md) · [日本語](README.ja.md) · [帮助](https://reuben-sun.github.io/Sumi-Viewer/zh-Hans/help.html) · [隐私说明](https://reuben-sun.github.io/Sumi-Viewer/zh-Hans/privacy.html) · [海报](docs/posters/zh-Hans) · [MIT 许可](LICENSE)

[![总览](docs/posters/thumb/zh-Hans/01-hero.webp)](docs/posters/zh-Hans/01-hero.png)

## 为什么用它

### 一、整套漫画，收进一个能读懂的文件

CBZ、PDF、散图文件夹，导入时打成 **MCOMIC**：一个文件装下全部页面、封面、作者与标签。图片默认转 WebP q92，
黑白页在无损与有损之间择小保存。文件仍然留在你自己的目录里，Sumi 只建索引——Finder、资源管理器、
任何别的软件都还能打开它。

### 二、整理靠标签，而标签写在文件里

标签是唯一会写进文件的东西，而且只在你说「写回文件」时才写：MCOMIC 写进自身的 `meta.tags`（快存，只追加），
其他格式写到同目录的 `<文件名>.sumi.json`，原文件一个字节都不动。换一台电脑、重装、索引丢了，标签都跟着文件回来。
资料库里按系列聚合、按星级筛选、侧栏直接看到每个文件夹有多少本——几千本也找得到那一本。

### 三、快，是因为该预读的都预读了

翻页闪白是最破坏阅读的一件事，根因是「新页还没解码好，旧页已经撤掉」。Sumi 的做法是**预解码双缓冲**：
下一两页提前解码好，翻页时新旧两页在同一帧替换；跳页时继续显示旧页，等目标页解码完再切。
结果是常规翻页零延迟、零白帧，拖进度条也不会闪一圈加载动画。

双页对开时不是把两张图并排，而是按版式算好对页、中间留一道极淡的书脊阴影——看起来是一本书摊开，
不是两个窗口拼在一起。

### 四、编辑不重写整个文件

改一页就重写整本 800 MB，是很常见的做法，也很容易在写一半断电时毁掉文件。Sumi 的保存是**快存**：
新数据追加到文件尾，`fdatasync`，再写另一侧的头部槽，`fdatasync`。任何一个时刻断电，都能退回到上一完整版本。
改动攒多了，状态栏会提示「可整理」，点一下才真正重写瘦身。

替换某张图时**页面 ID 保持不变**，所以你的书签、阅读进度、连读位置全都还在。

### 五、在系统里，它就是一本能预览的漫画

macOS 装了 Quick Look 缩略图扩展：Finder 里直接显示封面，空格键就能翻看；Windows 附带资源管理器缩略图、
预览窗格与属性处理器，右键就能看到封面、页数与作者。手机上不装别的东西，从系统的「打开方式」选 Sumi 就进书架。

### 六、一套文件，三块屏

Mac、Windows、Android 读同一份 `.mcomic`。界面也是同一套：手机上把导入收进一个「+」、标签条只占一行，
平板自动多列，桌面上铺开侧栏。一台设备上整理好，拷到另一台接着读。

没有服务器与账号：不联网、不收集、不自动更新、不推送。设置里的隐私说明逐条列出数据位置与每条权限的用途。

## 功能

| | |
|---|---|
| <a href="docs/posters/zh-Hans/02-reader.png"><img src="docs/posters/thumb/zh-Hans/02-reader.webp" alt="阅读" width="320"></a> | **阅读**<br>单页 / 双页 / 条漫，自动识别右→左日漫方向，适配宽度或整页。书签与进度按页面 ID 记录，重排或替换图片后依然有效。读到本卷末尾会出现「读完了 · 下一卷」卡片，再翻一次才打开下一本。 |
| <a href="docs/posters/zh-Hans/03-library.png"><img src="docs/posters/thumb/zh-Hans/03-library.webp" alt="资料库" width="320"></a> | **资料库**<br>监视文件夹自动扫描；文件被移动或改名，扫描时按 size + 指纹认回来。系列按卷号聚合，1–5 星评分可筛选排序，标签与备注随手可加。侧栏直接显示每个文件夹里有多少本。 |
| <a href="docs/posters/zh-Hans/04-editor.png"><img src="docs/posters/thumb/zh-Hans/04-editor.webp" alt="编辑" width="320"></a> | **编辑 MCOMIC**<br>拖拽排序、插入、替换、删除、设封面、反转页序，全部可撤销。导入即转码：CBZ / PDF / 图片文件夹 → 默认 WebP q92，黑白页在无损与有损之间择小保存。可导出为 CBZ 或图片文件夹。 |
| <a href="docs/posters/zh-Hans/05-dark.png"><img src="docs/posters/thumb/zh-Hans/05-dark.webp" alt="深色" width="320"></a> | **深色模式**<br>跟随系统外观，阅读器与资料库一起换，公式、代码、表格同步换色。 |

| | |
|---|---|
| <a href="docs/posters/zh-Hans/06-language.png"><img src="docs/posters/thumb/zh-Hans/06-language.webp" alt="三语" width="320"></a> | **三语界面**<br>简体中文 / English / 日本語，默认跟随系统语言。界面、菜单栏、帮助页面一起切，选择记在本地。 |
| <a href="docs/posters/zh-Hans/07-preview.png"><img src="docs/posters/thumb/zh-Hans/07-preview.webp" alt="系统预览" width="320"></a> | **系统预览**<br>封面与前几页存在文件里：macOS 走 Quick Look 缩略图扩展，Windows 带资源管理器缩略图 / 预览窗格 / 属性处理器，不打开软件也认得出。 |

## 平台

- **桌面**（macOS / Windows，Electron）：资料库、阅读器、MCOMIC 编辑器。Windows 附带资源管理器缩略图 / 预览窗格 / 属性处理器，macOS 附带 Quick Look 缩略图扩展。
- **Android**（Capacitor）：书架、继续阅读、SMB 局域网读取、手势密码。
- **iPadOS**：后续，复用同一套 Web UI。

格式规范见 [`temp/comic-format-design.md`](temp/comic-format-design.md)，开发大纲见 [`docs/PLAN.md`](docs/PLAN.md)。

## 设计取舍

几处刻意的决定，能解释这个软件为什么长这样：

| 决定 | 原因 |
|---|---|
| 核心库用 TypeScript 而不是 Rust | 三个平台（Electron / Capacitor / CLI）共用同一份读写代码；Rust 只留给必须原生实现的 shell 扩展与 Quick Look |
| 文件留在原处，只建索引 | 用户的书不该被软件"接管"；换软件、换机器都不需要迁移 |
| 保存只追加，不重写 | 断电安全 + 保存几乎是瞬时的；代价是文件会变胖，用「整理空间」手动回收 |
| 替换图片保持页面 ID | 书签与阅读进度是阅读体验的一部分，不该因为一次修图就全丢掉 |
| 词表放在共享包（`@sumi/i18n`） | 桌面、移动、主进程菜单用同一份文案，同一个词不会在两处译得不一样；测试校验三份字典的键与占位符完全一致 |
| 不做自动更新 | 自动更新是唯一会主动联网的东西；宁可让用户自己下载 |

更多实现细节（二进制布局、Fast Save 的两阶段提交、Android 的 SAF 随机读、shell 扩展的 COM 注册点）见下方「关键实现说明」。

## 文档与站点

[reuben-sun.github.io/Sumi-Viewer](https://reuben-sun.github.io/Sumi-Viewer/)（GitHub Pages，`website/` 目录）：
三语的帮助与隐私说明，外加[海报页](https://reuben-sun.github.io/Sumi-Viewer/posters/zh-Hans/)。
应用里「设置 → 关于」会用系统浏览器打开对应语言的页面，语言跟随界面设置。

## 关键实现说明

| 设计文档 | 实现 |
|---|---|
| Rust `mcomic-core` | TypeScript `@sumi/core`，二进制布局逐字节遵循规范（XXH3 用 hash-wasm，zstd 解压 fzstd，压缩用 Node 内置 zstd） |
| Fast Save §6.3 | 新块追加 → fdatasync → 写入另一 Header 槽 → fdatasync；崩溃 / 撕裂写均回退上一版本（有测试） |
| 撤销最近保存 §6.4 | `Editor.undoLastSave()` 将上一槽内容以更高 seq 重新提交 |
| Compact §4.2 | 临时文件 → sync → rename；页面块原样拷贝（不重新编码），相同内容去重 |
| 封面 §3.7 | 编辑器生成 ≤512px WebP 封面块；黑白页无损与有损择小 |
| 进度 §8.3 | 以 `page_id` 为键，重排 / 替换后仍指向同一页 |
| 三语界面 | `@sumi/i18n` 一份词表，桌面 / 移动 / 主进程菜单共用；缺键回退中文，繁体回退英语 |
| 主题 | 语义令牌（`tokens.css`），浅色 / 深色 / 跟随系统；原生标题栏与菜单栏同步 |
| Android 读取 | SAF 持久授权引用原文件；随机读走 WebView 拦截路由 `/_sumi/read`（二进制，免 base64） |
| Android 阅读体验 | 沉浸式全屏 + 常亮；音量键翻页（仅阅读器内占用，由 `MainActivity.dispatchKeyEvent` 转发到 `@sumi/reader` 的 `externalNav` 通道）；顶栏/底条高度用 CSS 变量，舞台按变量让位 |
| 跳页 / 书签 / 连翻 | `@sumi/reader`：点页码输入（`parsePageInput` 支持 `12`、`12/300`、全角、小数，超范围钳到首尾）；按住左右区域 480ms 后每 320ms 自动翻页，移动或双指即停 |
| 阅读亮度 | Android `WindowManager.LayoutParams.screenBrightness`（-1 跟随系统，0.05~1 固定），退出阅读器还原 |
| 标签写回 | MCOMIC 写 `meta.tags`（快存，只追加）；CBZ/PDF 写同目录 `<文件>.sumi.json`（不动原文件）。索引时若库条目丢失，用随行 JSON 把标签找回来 |
| 压缩包自动转换 | 拖入 / 打开的 `.cbz`、`.zip` 默认按当前编码设置转码写成 `原名.mcomic`，原包不动；多个压缩包各转一本；`Shift` 拖入则跳过转换 |
| macOS 缩略图 | Swift `QLThumbnailProvider` + Rust 静态库（复用 Windows 扩展的解析器，新增 C ABI）；手写 Info.plist / entitlements，`scripts/build-quicklook.mjs` 一条命令构建签名注册 |

## 后续

- iPadOS 文件插件 + Quick Look 扩展（复用本仓库解析逻辑）
- 口令加密（AEAD）、Trailer（SHA-256）、ThumbnailCache 块
- Android `DocumentsProvider`
- 应用内自动更新（可选，默认关闭）

## 海报

七张 2880×1800 的介绍图，三语各一套，放在 [`docs/posters/`](docs/posters)。

```bash
node scripts/posters/make-demo-books.mjs   # 从原始插画打演示书库
node scripts/posters/capture-shots.mjs     # 用真实应用截各语言的窗口图
node scripts/posters/render-posters.mjs    # 渲染海报
```

文案在 `scripts/posters/src/strings.js`，版式在 `scripts/posters/src/*.html`。截图是中间产物（89 MB），已 gitignore。

---

# 开发与构建

以下内容面向要改这个仓库的人。只想用的话，去 [Releases](https://github.com/Reuben-Sun/Sumi-Viewer/releases) 下载安装包即可。

## 仓库结构

```
packages/core       @sumi/core     MCOMIC v1 读写（纯 TS，三端共用）：双头部槽、XXH3 校验、Fast Save、Compact、撤销、CBZ 读写、自然排序
packages/reader     @sumi/reader   共享阅读器 React 组件：单页 / 双页 / 条漫、RTL、缩放、手势、预取 LRU；MCOMIC / PDF(pdf.js) / CBZ 数据源
packages/i18n       @sumi/i18n     三语文案与查词（桌面、移动、主进程菜单共用同一份词表）
packages/cli        @sumi/cli      mcomic 命令行（info / verify / pack / unpack / compact / edit）
packages/shell-ext  Rust COM DLL：Windows 缩略图 / 预览窗格 / 属性处理器 + macOS Quick Look 的 C ABI
apps/desktop        Electron 桌面端
apps/mobile         Capacitor 移动端（Android；iOS 预留）
website             GitHub Pages：三语帮助与隐私页、海报页
scripts/posters     海报的截图与渲染脚本
```

## 开发环境

需要 Node 22.12+（推荐 24）。

```bash
npm install
npm test                 # 单元测试
npm run typecheck

npm run dev:desktop      # Electron + Vite 热更新
npm run build:cli && npm run cli -- info some.mcomic

npm run dev:mobile       # 浏览器中调试移动端 UI（Web 回落文件访问）
```

端到端测试会用真实应用跑一遍（需先构建）：

```bash
npm run e2e              # 16 个套件：资料库、导入、写回、评分、三语、菜单、站点、阅读器边界、主题截图、视觉审计
```

## 构建 macOS 安装包

```bash
npm run package:mac                  # → apps/desktop/release/SumiViewer-<ver>-mac-<arch>.dmg
npm run package:mac -- --arch arm64 # 只打一个架构
```

流程：构建 → electron-builder 出 `.app` → 构建并嵌入 Quick Look 扩展（Rust 静态库 + Swift，通用二进制）→ 重新签名 → 打 DMG → 挂载逐项校验（架构、扩展、签名、不含 Windows DLL、UTI 声明）。

签名默认 ad-hoc（本机可用，发给别人会被 Gatekeeper 拦）。要正式分发：

```bash
# 1) 公证凭据一次性存进钥匙串（应用专用密码，不是 Apple ID 密码）
xcrun notarytool store-credentials sumi \
  --apple-id you@example.com --team-id TEAMID --password <app-specific-password>

# 2) 用同一身份签主包与扩展
export CSC_NAME="Developer ID Application: 你的名字 (TEAMID)"

# 3) 打 DMG → 提交公证 → 装订票据
npm run package:mac -- --identity "$CSC_NAME" --notarize --notary-profile sumi
```

`--notarize` 会先检查身份：没有 Developer ID 证书时立即退出，不会白打一遍包。

## 构建 Windows 安装包

```bash
npm run dist:win         # → apps/desktop/release/SumiViewer-Setup-<ver>-<arch>.exe
```

安装器会注册 `.mcomic`（ProgID `MComic.Document`）、`.cbz`、`.pdf` 文件关联，以及系统集成（见下节）。
生产环境请配置 EV 代码签名（`CSC_LINK` / `CSC_KEY_PASSWORD`）。在 macOS 上交叉构建安装器需先 `softwareupdate --install-rosetta`（makensis 为 x86 工具）。

### Windows 系统集成（缩略图 / 预览窗格 / 属性）

`packages/shell-ext` 是一个 Rust 编写的进程内 COM DLL，注册三个 COM 类：

| 接口 | 作用 | 注册点 |
|---|---|---|
| `IThumbnailProvider` | 资源管理器大图标/超大图标视图显示封面 | `ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}` |
| `IPreviewHandler` | 预览窗格显示封面 + 前 3 页 + 页数 | `ShellEx\{8895B1C6-B41F-4C1C-A562-0D564250836F}` |
| `IPropertyStore` | “详细信息”与搜索可读标题/作者/标签/页数 | `ShellEx\{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}` |

实现要点：同时支持 `IInitializeWithStream`（网盘占位文件）与 `IInitializeWithFile`；缩略图只读头部 + 封面块，封面损坏回落页 0，再失败返回 `E_FAIL` 让 Explorer 用默认图标；加密文件直接回落默认图标；无全局可变业务状态，可被 `dllhost.exe` 多线程并发调用。

```bash
rustup target add x86_64-pc-windows-gnullvm aarch64-pc-windows-gnullvm
node scripts/build-shell-ext.mjs --both   # → apps/desktop/shell-ext/*.dll
cd packages/shell-ext/crate && cargo test  # 解析器测试（读取 TS 核心库生成的真实文件）
```

安装后用「设置 → Windows 系统集成」可启用/停用与自检；安装器默认已按当前用户注册（HKCU，无需管理员）。

## 构建 Android 安装包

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

## 发版

推送 `v*` tag 后，GitHub Actions（`.github/workflows/release.yml`）会自动构建并发布到 Release：

```bash
npm run release -- 0.4.1 --push      # 改版本号 → 提交 → 打 tag → 推送
```

- `scripts/release.mjs` 会同时改所有工作区包的 `package.json`、`package-lock.json`、Rust `Cargo.toml` / `Cargo.lock` 与安卓的 `versionName` / `versionCode`（自动 +1）。要求工作区干净、在 `main`、不落后远端。不加 `--push` 时只在本地提交和打 tag，方便先检查。
- 产物：macOS arm64 / x64 两个 DMG（含 Quick Look 扩展）、Windows x64 / arm64 两个安装包（含缩略图扩展）、配置了签名时的 Android APK，以及 `SHA256SUMS.txt`。更新记录按上一个 tag 之后的提交自动生成。
- 版本号带 `-`（如 `0.5.0-beta.1`）会发成预发布。
- 发版前想先验证：Actions → release → Run workflow，把 `publish` 设为 false 只构建不发布。
- 整条流程约 10 分钟，Windows 最慢。

**Android 签名**：CI 只有在仓库配置了下面 4 个 Secrets（Settings → Secrets and variables → Actions）时才会出签名版 APK 并发布；没配置时只构建调试版存档，不发布——CI 的调试签名每次都不同，用户装了之后无法覆盖升级。

| Secret | 内容 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | keystore 文件的 base64：`base64 -i sumi-release.jks \| pbcopy` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | 密钥别名 |
| `ANDROID_KEY_PASSWORD` | 密钥密码（与 keystore 密码相同可不填） |

必须用和本地 `keystore.properties` 相同的那个 keystore，否则已经装了旧版的用户无法升级。

## 许可

本项目以 [MIT 许可](LICENSE) 发布：可以自由使用、修改、分发，包括商用，保留版权声明即可。

第三方组件（各自的许可）：

| 组件 | 用途 | 许可 |
|---|---|---|
| [pdf.js](https://mozilla.github.io/pdf.js/) | PDF 渲染 | Apache-2.0 |
| [jcifs-ng](https://github.com/AgNO3/jcifs-ng) | Android 的 SMB | LGPL-2.1 |
| [Electron](https://www.electronjs.org/) / [Capacitor](https://capacitorjs.com/) | 桌面与安卓外壳 | MIT |

MCOMIC 格式本身由 Sumi 定义与读写，规范见 [`temp/comic-format-design.md`](temp/comic-format-design.md)。

联系方式：[2824016820@qq.com](mailto:2824016820@qq.com)
