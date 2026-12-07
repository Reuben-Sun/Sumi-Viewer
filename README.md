# Sumi Viewer 墨

漫画 / PDF 阅读器 + MCOMIC 漫画容器编辑器。

- **Windows 编辑器**（Electron）：Eagle 式资料库、MCOMIC 编辑（拖拽排序 / 插入 / 删除 / 替换 / 封面 / 元数据 / 撤销重做 / Fast Save / 整理空间）、导入（图片文件夹 / CBZ / PDF）、导出（CBZ / 图片）、阅读器
- **Android 阅读器**（Capacitor）：书架、继续阅读、MCOMIC / PDF / CBZ 阅读、“用其他应用打开”
- **iPadOS**（后续）：复用移动端 Web UI，`npx cap add ios` + iOS 版文件插件

格式规范见 [`temp/comic-format-design.md`](temp/comic-format-design.md)，开发大纲见 [`docs/PLAN.md`](docs/PLAN.md)。

## 仓库结构

```
packages/core     @sumi/core    MCOMIC v1 读写（纯 TS，三端共用）：双头部槽、XXH3 校验、Fast Save、Compact、撤销、CBZ 读写、自然排序
packages/reader   @sumi/reader  共享阅读器 React 组件：单页 / 双页 / 条漫、RTL、缩放、手势、预取 LRU；MCOMIC / PDF(pdf.js) / CBZ 数据源
packages/cli      @sumi/cli     mcomic 命令行（info / verify / pack / unpack / compact / edit）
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

NSIS 安装器需在 Windows（或带 Rosetta/wine 的环境）上构建；CI 见 `.github/workflows/build.yml`。
安装器会注册 `.mcomic`（ProgID `MComic.Document`）、`.cbz`、`.pdf` 文件关联。生产环境请配置 EV 代码签名（`CSC_LINK` / `CSC_KEY_PASSWORD`）。

### Android

需要 JDK 21 与 Android SDK（platform 37、build-tools）。

```bash
npm run build:android    # → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
cd apps/mobile && npx cap open android   # 用 Android Studio 打开
```

发布版请在 `apps/mobile/android/app/build.gradle` 配置 `signingConfigs`，然后 `npm run android:release -w @sumi/mobile`。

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

## 后续

- Windows Shell 扩展（`IThumbnailProvider` / `IPreviewHandler`，需原生 COM DLL）
- iPadOS 文件插件 + Quick Look 扩展
- 口令加密（AEAD）、Trailer（SHA-256）、ThumbnailCache 块
- Android `DocumentsProvider`
