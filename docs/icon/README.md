# Sumi Viewer 图标

白底上一笔蓝色的墨线画出一本展开的书。和 Sumi Markdown 的图标（一笔画的钢笔）是同一套画法，
两个 App 在 Dock 里看得出是一家人。

![选定方案](variants/placement-2.png)

## 设计

中心线是一串控制点，用**三次 B 样条**连起来，所以曲率处处连续——没有直线接圆弧的“卡顿”。
线条粗细只沿长度缓慢变化（按书写方向的压力在约 260 单位的距离上平均），起笔与收笔渐细。
墨迹画成**一条真实轮廓**（沿中心线两侧各偏移一条边、两端半圆收口），而不是密排小圆，
放大后边缘是顺的。笔画内部有一根**锐利的亮线**，沿长度在两端渐隐；整体**左下亮、右上暗**。

书的造型：从书脊顶端起笔，下行走完书脊，转出左页的下沿、外侧、上沿回到书脊，
再写右页的上沿、外侧、下沿，最后从书脊下端垂出一条**书签飘带**、向右上收细消失。

## 方案与选定

`variants/review.png` 是四个候选（A 上扬收笔 / B 书签飘带 / C 翻起的一页 / D 一笔写意），
`variants/placements.png` 是方案 B 的四档位置。选定 **B2：书签飘带、下移 48**
（留白 上 247 / 下 175 / 左右各 186，重心落在视觉中心略偏下）。

## 重新生成

```sh
python3 scripts/make-icon.py --variants      # 全部方案 + 对比图 → docs/icon/variants
python3 scripts/make-icon.py --placements    # 方案 B 的四档位置对比
python3 scripts/make-icon.py --use           # 把已选方案写成各端图标
python3 scripts/make-icon.py --use b 1       # 或临时改用 方案 b / 位置 1
```

`--use` 会写出：

| 目标 | 文件 |
| --- | --- |
| 矢量源文件 | `docs/icon/app-icon.svg` |
| macOS | `apps/desktop/build/icon.icns`（16…1024 全套）、`icon.png` |
| Windows | `apps/desktop/build/icon.ico`（16/24/32/48/64/128/256） |
| 安卓 | `mipmap-*/ic_launcher.png`、`ic_launcher_round.png`（圆形底板）、`ic_launcher_foreground.png`（自适应图标，只有墨迹）、`ic_splash.png`（深底启动页的浅色版） |

小尺寸不是大图缩小：16/24 像素用加粗、去掉亮线与投影的专门版本（`heavy`），
32/64 用略加粗版本（`compact`），128 以上用完整版。16 像素下墨迹必须有约 1.5 像素宽才立得住。

需要 Google Chrome（无头渲染 SVG）与 Pillow。依赖 `iconutil`（macOS 自带）。
