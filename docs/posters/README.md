# 产品海报

七张 2880×1800 的产品介绍图，每张都有简体中文、English、日本語三个版本，分别在 `zh-Hans/`、`en/`、`ja/`。
全部可以重新生成：改文案、换布局、换截图，都不需要图像软件。

| 文件 | 内容 |
|---|---|
| `01-hero.png` | 总览：一句话说清是什么 + 多端同框（Mac 窗口、平板、手机） |
| `02-reader.png` | 双页对开、四种模式、预解码双缓冲、方向与适配、书签与进度 |
| `03-library.png` | 系列聚合、1–5 星评分、标签与备注、文件夹计数 |
| `04-editor.png` | MCOMIC 编辑：快存、替换不改 ID、整理空间、导入即转码 |
| `05-dark.png` | 深色模式（阅读器与资料库同时换） |
| `06-language.png` | 三语界面：设置页与书架并排 |
| `07-preview.png` | 系统预览：Finder 画廊视图（真实 Quick Look 缩略图）+ Windows / Android 说明 |

README 里引用的是 `thumb/<lang>/*.webp`（宽 1400，约 70 KB，点击打开原图）——
PNG 单张 2~3 MB，直接嵌进 GitHub README 首屏会很慢。缩略图由 `render-posters.mjs` 从 PNG 现生成，
`--no-thumbs` 可以跳过。

## 目录

- `scripts/posters/src/`：每张海报一个 HTML，`poster.css` 是共用样式，`strings.js` 是三语文案，
  `i18n.js` 按 `?lang=` 填入文案和对应语言的截图。页面是 1440×900 的 CSS 像素，按 2 倍渲染成 2880×1800。
- `scripts/posters/shots/<语言>/`：从真实应用截的窗口图（不入库）。浅色不加后缀，深色带 `-dark`。
- `scripts/posters/capture-mobile-shots.mjs`：手机 / 平板界面的截图。移动端是 Capacitor 应用，
  这里用无头 Chrome 打开 `apps/mobile/dist`，通过隐藏的文件选择框走真实导入流程，截书架与阅读器。
  产物与桌面截图同目录，文件名以 `mobile-` 开头。
- `scripts/posters/capture-shots.mjs` / `render-posters.mjs`：截图脚本与渲染脚本。

## 重新生成

```sh
# 1) 准备演示书库（从原始插画打包成 .mcomic，放在 /tmp/sumi-poster-demo/books）
node scripts/posters/make-demo-books.mjs

# 2) 用真实应用截各语言的窗口图（约 2 分钟）
node scripts/posters/capture-shots.mjs            # 三种语言
node scripts/posters/capture-shots.mjs ja         # 只截日语

# 2b) 手机 / 平板截图（先出前端产物）
npm run build -w @sumi/mobile
node scripts/posters/capture-mobile-shots.mjs     # 三种语言

# 3) 渲染海报
node scripts/posters/render-posters.mjs           # 全部海报、三种语言
node scripts/posters/render-posters.mjs 01-hero   # 只渲染某几张
LANGS="ja" node scripts/posters/render-posters.mjs
```

浏览器里打开 `scripts/posters/src/03-library.html?lang=ja` 可以直接预览。

需要 Google Chrome（用它的无头模式渲染）。

## 改文案或布局

文案在 `scripts/posters/src/strings.js`，三种语言用同样的键；位置调对应 HTML 里 `<style>` 的 `left` / `top` / `width`。

## 演示素材说明

演示书用的是 `Downloads/flat` 里的插画，只挑选了衣着完整、构图妥当的几张组成八本虚构的书
（`冬の余光`、`夏の残響`、`春の余白 短編集`、`秋の手紙 短編集`、`画集 墨と光`）。
这些图只用于截图演示，不随仓库分发（`.gitignore` 已排除截图中间产物）。
