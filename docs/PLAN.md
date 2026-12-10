# Sumi Viewer 开发大纲

> 依据：`temp/comic-format-design.md`（MCOMIC v1 格式设计）

## 0. 技术路线调整（相对设计文档）

| 设计文档 | 本项目实现 | 原因 |
|---|---|---|
| Rust `mcomic-core` + uniffi | **TypeScript `@sumi/core`**（纯 TS，无 DOM / Node 依赖） | 统一 Electron + WebView 技术栈，一份代码三端运行；二进制格式与 Rust 版逐字节兼容，以后可补 Rust 版给 Shell 扩展用 |
| WinUI3 / Compose / SwiftUI | **Electron**（Windows 编辑器）+ **Capacitor**（Android / iPadOS 阅读器） | Electron 不能跑在 Android/iPadOS 上；Capacitor 复用同一套 Web UI，后续 `npx cap add ios` 即可上 iPadOS |
| SQLite 库 | JSON 库索引（桌面 userData / 移动端 IndexedDB） | 避免原生模块交叉编译；库只是索引，本体仍是独立文件 |
| libwebp | Chromium 内置 WebP 编码（OffscreenCanvas，quality=1 为无损） | 免原生依赖，Worker 并行 |

## 1. 仓库结构（npm workspaces）

```
packages/
  core/      @sumi/core    MCOMIC 读写、Fast Save、Compact、校验、撤销、自然排序、图片嗅探、ZIP(CBZ) 随机读
  reader/    @sumi/reader  共享阅读器 UI（React）：单页/双页/条漫滚动、RTL、缩放、预取 LRU；BookSource（mcomic/pdf/cbz）
  cli/       @sumi/cli     mcomic 命令行：info / verify / pack / unpack / compact / edit
apps/
  desktop/   Electron：素材库(Eagle 式) + 编辑器 + 阅读器，electron-builder 打 Windows NSIS 安装包，文件关联
  mobile/    Capacitor：Android 阅读器（库视图 + 阅读器 + SAF 导入 + "用其他应用打开"），iPadOS 预留
```

## 2. 里程碑

### M1 核心格式库 `@sumi/core` + CLI
- 常量/枚举（附录 A），Header Slot 128B（A/B 双槽、XXH3 校验、seq 选择）
- Block 头 40B、8 字节对齐、ccodec raw/zstd/lz4（zstd 压缩可注入，解压内置 fzstd）
- Metadata JSON、PageTable 64B 条目（UUID page_id、冗余尺寸/编码/校验）、Cover 块
- `Archive`：只读打开、`cover()`、`pageBytes(i)`、`verify(level)`、D 级一致性校验、槽回退
- `Editor`：Insert/Remove/Move/Replace/SetCover/SetMeta 命令、撤销/重做、Fast Save、undoLastSave、Compact、garbage_ratio
- `pack`：从图片列表一次成型
- 工具：自然排序、图片格式与尺寸嗅探（png/jpeg/webp/gif/avif）、ZIP 中央目录随机读取（CBZ）
- 测试：往返、0/1 页、损坏注入、头槽撕裂、Fast Save 崩溃模拟、Compact

### M2 共享阅读器 `@sumi/reader`
- BookSource 抽象：`pageCount / pageSize(i) / getPage(i) → Blob`
  - MComicSource（随机读）、PdfSource（pdf.js + Range 传输）、ZipSource（CBZ）
- 视图：单页、双页（首页单独）、竖向条漫滚动（按目录尺寸预排布）
- 阅读方向 LTR/RTL，键盘/点击区/滑动/双指缩放/双击缩放
- 预取 + LRU 内存上限，损坏页占位
- 进度以 page_id 为键

### M3 Windows 编辑器（Electron）
- 素材库：添加文件夹扫描、封面缓存、搜索、标签、系列合集、最近阅读、文件移动重认（size+mtime+hash）
- 导入：图片文件夹（自然排序）/ CBZ / PDF（150–200 DPI 渲染）/ 拖拽图片 → 转码（保留原图 / WebP / JPEG，灰度无损择优）→ 打包
- 编辑器：缩略图网格、多选、拖拽重排、删除、插入、替换、设封面、元数据面板、阅读方向、撤销/重做、Fast Save、另存为、整理空间(Compact)、导出 CBZ / 图片目录
- 导入：`.cbz` / `.zip` 拖入默认转 MCOMIC（按编码设置转码并落盘，原包不动；多包各转一本；Shift 拖入保持原样入库）
- 标签：库层标签只存 `library.json`；「写回文件」把标签落到文件上——MCOMIC 写 `meta.tags`，其他写同目录 `<文件>.sumi.json`，索引时用随行 JSON 兜底恢复
- 评分：1–5 星（存 `library.json`，不写文件），详情栏点击/方向键改星、多选批量、右键菜单；侧栏按星级筛选、可按评分排序；书封下的星条默认关闭，在设置里开启
- 文件夹行显示其中书数（含子文件夹），随扫描结果更新
- 阅读器窗口，文件关联 `.mcomic/.cbz/.pdf`，单实例 + 命令行打开
- electron-builder：Windows x64 NSIS

### M4 Android 阅读器（Capacitor）
- 原生插件 `SumiFiles`（Java）：SAF 多选导入、随机读取 readRange、删除、VIEW intent 接收
- 库视图：封面网格、搜索、排序、进度显示、删除
- 阅读器：沉浸式全屏、横屏双页、RTL、手势
- intent-filter：`.mcomic / application/pdf / .cbz`、`image/x-mcomic`
- 已完成并在折屏真机（Android 16 / 2200×2480）验证：SAF 导入（含 212MB ZIP 真实文件）、MCOMIC / PDF / CBZ 打开、进度恢复、双击缩放、滑动翻页、横屏双页、返回书架
- 真机修复：顶栏压住画面 35px（工具栏高度改为 CSS 变量，舞台按变量让位）、打开失败提示 `[object Object]`（统一 `errText`）、打开失败不释放文件句柄
- Android 专属：图标与启动页（复用桌面版图标）、音量键翻页（仅阅读器内占用）、阅读亮度（窗口亮度覆写）
- 阅读功能：点页码跳页（全角/`12/300`/小数/超范围钳位）、书签（page_id 为键，面板跳转与删除，桌面端同样接入）、长按左右区域连续翻页
- 导入：文件夹导入（SAF 目录树递归扫描）——vivo 等机型的选择器不列 `.mcomic`，逐个选文件在这里根本走不通
- 打包：release 签名配置（可选 `keystore.properties`）+ Capacitor 插件的 R8 保留规则，release 包已在真机验证

### M5 Windows 系统集成（已完成）
- `packages/shell-ext`：Rust COM DLL，`IThumbnailProvider` / `IPreviewHandler` / `IPropertyStore`
- macOS：同一份 Rust 解析器导出 C ABI（`src/ffi.rs`），Swift `QLThumbnailProvider` 扩展负责 Finder 缩略图；
  `scripts/build-quicklook.mjs` 不用 Xcode 工程即可构建 / 注册 / 自检（`QLThumbnailGenerator`）
- `IInitializeWithStream` + `IInitializeWithFile`；封面块快速路径、页 0 回落、加密回落默认图标
- HKCU 每用户注册（NSIS 安装/卸载钩子）+ 应用内启用/停用/自检
- 交叉编译 x64 / arm64（rustup + llvm-mingw），解析器测试读取 TS 核心库产物

### 后续（不在本轮）
- iPadOS（`cap add ios`）、macOS Quick Look **预览**扩展（空格预览封面 + 前 N 页）与 Spotlight 元数据导入器
- macOS 分发：`--identity` / `--notarize` 已接通（真身份自动 hardened runtime + 时间戳，公证前校验证书类型）；
  只差 Developer ID Application 证书（需付费开发者计划）
- 加密（AEAD）、Trailer（SHA-256）、ThumbnailCache 块、SAF DocumentsProvider、多版本历史环
- Android：书签分组 / 阅读统计 / 目录（MCOMIC v2）/ 双栏横屏时的左右手翻页区可调
