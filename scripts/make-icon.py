#!/usr/bin/env python3
"""Sumi Viewer 应用图标：白色圆角方块上，一笔蓝色墨线画出一本展开的书。

与 Sumi Markdown 的图标（钢笔）同一套画法，两个 App 看起来是一个家族：
每个方案是一串控制点，用三次 B 样条连成曲率连续的一笔；墨迹粗细只缓慢变化，起笔与收笔渐细；
笔画里有一根锐利的亮线，沿长度在两端渐隐；整体左下亮、右上暗。
（几何与渲染部分移植自 markdown-editor/Scripts/make-icon.py，设计记录见那边的 docs/icon/history。）

    python3 scripts/make-icon.py --variants     # 全部方案到 docs/icon/variants，附对比图 review.png
    python3 scripts/make-icon.py --use b        # 方案 b 成为正式图标（桌面 / 安卓 / 文件图标）

需要 Google Chrome（无头渲染）与 Pillow。
"""

import math
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "docs/icon")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SIBLING = os.path.expanduser(
    "~/code/markdown-editor/MarkdownEditor/Resources/Assets.xcassets/AppIcon.appiconset/icon_512x512@2x.png")
DESKTOP_BUILD = os.path.join(ROOT, "apps/desktop/build")
ANDROID_RES = os.path.join(ROOT, "apps/mobile/android/app/src/main/res")


# MARK: 书的造型
#
# 坐标在 1024 的方块里（之后按苹果网格缩到 824 的主体内）。书页的几个关键点：
#   书脊上端 / 下端，左右两页的外侧上角 / 下角。上沿从外角向书脊微微下沉，下沉处是书脊；
#   下沉的弧度让“展开的纸”有弹性，而不是两个矩形。

SPINE_TOP = (512, 392)
SPINE_BOTTOM = (512, 742)


def page_edges(side):
    """一侧书页的控制点（side = -1 左页，+1 右页），从书脊下端出发，沿下沿到外角，
    上外侧边，再沿上沿回到书脊上端。拐角用两三个靠近的点收紧，但转弯半径仍大于笔画半宽。"""
    x = lambda dx: 512 + side * dx
    return [
        (x(96), 724), (x(210), 704), (x(292), 700),           # 下沿：从书脊向外略微抬起
        (x(306), 690), (x(312), 610), (x(312), 430),          # 外角 → 外侧边
        (x(308), 352), (x(290), 336),                         # 上外角
        (x(200), 324), (x(110), 340), (x(40), 372),           # 上沿：向书脊下沉
    ]


def reverse(points):
    return list(reversed(points))


def book_outline():
    """从书脊上端起笔：下行书脊 → 左页（下沿、外侧、上沿）回到书脊上端 →
    右页（上沿、外侧、下沿）回到书脊下端。返回控制点，末端停在书脊下端。"""
    left = page_edges(-1)
    right = page_edges(+1)
    return (
        [SPINE_TOP, (512, 470), (512, 650), SPINE_BOTTOM]
        + left
        + [SPINE_TOP]
        + reverse(right)
        + [SPINE_BOTTOM]
    )


def rising_tail():
    """收笔：从书脊下端顺势向下、向右上扬起，渐细消失（与 Sumi Markdown 的收笔同一个动作）。"""
    return [(500, 790), (580, 832), (720, 812), (850, 742), (930, 650)]


def ribbon_tail():
    """收笔：从书脊下端垂下一条书签飘带，向左轻轻摆出再绕回，末端向右上挑起、渐细消失。"""
    return [(508, 798), (496, 850), (502, 894), (528, 916), (566, 910), (586, 884)]


def turning_page():
    """右页上方一页正在翻起：沿右页外侧向上，越过右页上沿形成一道抬起的纸弧，渐细收在书脊上方。"""
    return [(842, 300), (816, 240), (720, 206), (610, 220), (540, 268)]


def minimal_strokes():
    """极简：左页外侧 → 左页上沿 → 书脊 → 右页下沿 → 右页外侧 → 右页上沿，
    不闭合左页下沿，收笔停在右页上沿靠近书脊处，像一笔写意。"""
    left = page_edges(-1)
    right = page_edges(+1)
    lower_left = left[:3]
    return (
        reverse(lower_left)[:1]                    # 从左下外角起笔
        + left[3:]                                 # 左外侧 → 左上沿 → 书脊上端
        + [SPINE_TOP, (512, 470), (512, 650), SPINE_BOTTOM]
        + right                                    # 右下沿 → 右外侧 → 右上沿
    )[:-1] + [(574, 356)]


def book_and_pages():
    """书 + 书页线：外轮廓后，沿右页内部再写两道页线，表示一页页的纸，最后上扬收笔。"""
    return book_outline() + [(600, 690), (700, 676), (790, 668), (800, 600), (700, 600), (610, 612)] + [
        (600, 660), (700, 760), (860, 700), (936, 620)]


DESIGNS = {
    "a": {
        "title": "A 展开的书 · 上扬收笔",
        "points": book_outline() + rising_tail(),
        "width": 30.0, "swing": 0.12,
    },
    "b": {
        "title": "B 展开的书 · 书签飘带",
        # 起笔在书脊顶端：书脊很窄，加长渐粗的行程，否则起笔处会留下一根细刺。
        "points": book_outline() + ribbon_tail(),
        "width": 30.0, "swing": 0.12, "entry": 230.0,
    },
    "c": {
        "title": "C 翻起的一页",
        "points": book_outline() + [(600, 732), (720, 712), (812, 704), (836, 640), (840, 450)] + turning_page(),
        "width": 28.0, "swing": 0.12,
    },
    "d": {
        "title": "D 极简 · 一笔写意",
        "points": minimal_strokes(),
        "width": 32.0, "swing": 0.16,
    },
}

# 方案 B 的下移对比，作为 (标题, nudge)：nudge 是在自动居中之后再平移的量。
PLACEMENTS = [
    ("B0 原位置", (0, 0)),
    ("B1 下移 24", (0, 24)),
    ("B2 下移 48", (0, 48)),
    ("B3 下移 72", (0, 72)),
]

# 已选定的方案：设计 b，位置 PLACEMENTS[2]（下移 48）。
CHOSEN = ("b", 2)

# 构图：墨迹（含粗细）的外接框中心放在这里。苹果网格的视觉中心略高于几何中心。
TARGET_CENTER = (512, 500)

SHEEN_WIDTH = 0.16
SHEEN_PEAK = 0.6
SHEEN_SHAPE = 1.0
ENTRY = 110.0
EXIT = 260.0
END_WIDTH = 0.1
SWING_SPAN = 260.0


# MARK: 几何（移植自 Sumi Markdown）

def bspline(points, per_segment=240):
    """夹持的均匀三次 B 样条：首尾落在端点上，中间处处曲率连续。"""
    control = [points[0]] * 2 + list(points) + [points[-1]] * 2
    samples = []
    for index in range(len(control) - 3):
        p0, p1, p2, p3 = control[index:index + 4]
        for step in range(per_segment):
            t = step / per_segment
            b0 = (1 - t) ** 3 / 6
            b1 = (3 * t ** 3 - 6 * t ** 2 + 4) / 6
            b2 = (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6
            b3 = t ** 3 / 6
            samples.append((
                b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
                b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
            ))
    samples.append(points[-1])
    return samples


def resample(points, spacing=0.8):
    result = [points[0]]
    carried = 0.0
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        length = math.hypot(bx - ax, by - ay)
        if length == 0:
            continue
        position = spacing - carried
        while position <= length:
            t = position / length
            result.append((ax + (bx - ax) * t, ay + (by - ay) * t))
            position += spacing
        carried = (carried + length) % spacing
    return result


def smoothstep(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def gaussian_smooth(values, sigma):
    radius = int(sigma * 3)
    weights = [math.exp(-(k * k) / (2 * sigma * sigma)) for k in range(-radius, radius + 1)]
    result = []
    for index in range(len(values)):
        total = weight_sum = 0.0
        for offset, weight in zip(range(-radius, radius + 1), weights):
            j = min(max(index + offset, 0), len(values) - 1)
            total += values[j] * weight
            weight_sum += weight
        result.append(total / weight_sum)
    return result


def raw_stroke(design, offset, spacing=0.8):
    dx, dy = offset
    points = resample(bspline([(x + dx, y + dy) for x, y in design["points"]]), spacing)
    count = len(points)
    total = (count - 1) * spacing
    downs = []
    for index in range(count):
        a, b = points[max(index - 1, 0)], points[min(index + 1, count - 1)]
        norm = math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0
        downs.append((b[1] - a[1]) / norm)
    swing = gaussian_smooth(downs, SWING_SPAN / spacing / 2.5)
    mean = sum(swing) / count
    discs = []
    for index, (x, y) in enumerate(points):
        s = index * spacing
        entry = design.get("entry", ENTRY)
        taper = min(
            END_WIDTH + (1 - END_WIDTH) * smoothstep(s / entry),
            END_WIDTH + (1 - END_WIDTH) * smoothstep((total - s) / EXIT),
        )
        width = design["width"] * (1 + design["swing"] * (swing[index] - mean)) * taper
        discs.append((x, y, width / 2, s))
    return discs, total


def bounds(discs):
    return (min(x - r for x, y, r, _ in discs), min(y - r for x, y, r, _ in discs),
            max(x + r for x, y, r, _ in discs), max(y + r for x, y, r, _ in discs))


_CENTERING = {}


def centering(design):
    """把墨迹外接框的中心移到 TARGET_CENTER；可用 design["nudge"] 再做微调。"""
    key = id(design)
    if key not in _CENTERING:
        x0, y0, x1, y1 = bounds(raw_stroke(design, (0, 0))[0])
        nx, ny = design.get("nudge", (0, 0))
        _CENTERING[key] = (TARGET_CENTER[0] - (x0 + x1) / 2 + nx, TARGET_CENTER[1] - (y0 + y1) / 2 + ny)
    return _CENTERING[key]


def stroke(design, spacing=0.8):
    return raw_stroke(design, centering(design), spacing)


def tightest_turn(discs, window=12):
    """沿线最小的转弯半径与该处笔画半宽之比（< 1 时轮廓会自我折叠，边缘出现缺口）。"""
    worst = (float("inf"), 0.0, 0.0)
    for i in range(window, len(discs) - window, 4):
        (ax, ay, _, _), (bx, by, r, _), (cx, cy, _, _) = discs[i - window], discs[i], discs[i + window]
        a, b, c = math.hypot(bx - ax, by - ay), math.hypot(cx - bx, cy - by), math.hypot(cx - ax, cy - ay)
        cross = abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
        if cross < 1e-6 or r < 4:
            continue
        radius = a * b * c / (2 * cross)
        if radius / r < worst[0]:
            worst = (radius / r, radius, r)
    return worst


def outline(discs, scale=1.0, step=6):
    """笔画的真实轮廓：一侧边、端头半圆、另一侧边、起点半圆，连成一条闭合路径（Catmull-Rom 连接）。"""
    count = len(discs)

    def frame(index):
        a, b = discs[max(index - 1, 0)], discs[min(index + 1, count - 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        norm = math.hypot(dx, dy) or 1.0
        forward = (dx / norm, dy / norm)
        return forward, (-forward[1], forward[0])

    indices = list(range(0, count, step))
    if indices[-1] != count - 1:
        indices.append(count - 1)
    left, right = [], []
    for index in indices:
        x, y, radius, _ = discs[index]
        _, (nx, ny) = frame(index)
        r = radius * scale
        left.append((x + nx * r, y + ny * r))
        right.append((x - nx * r, y - ny * r))

    def cap(index, ahead):
        x, y, radius, _ = discs[index]
        (fx, fy), (nx, ny) = frame(index)
        r = max(radius * scale, 0.01)
        sign = 1 if ahead else -1
        points = []
        for k in range(1, 12):
            theta = math.pi * k / 12
            c, s_ = math.cos(theta), math.sin(theta)
            points.append((x + sign * (nx * c + fx * s_) * r, y + sign * (ny * c + fy * s_) * r))
        return points

    loop = left + cap(count - 1, True) + list(reversed(right)) + cap(0, False)
    commands = [f"M{loop[0][0]:.2f} {loop[0][1]:.2f}"]
    total = len(loop)
    for index in range(total):
        p0, p1 = loop[index - 1], loop[index]
        p2, p3 = loop[(index + 1) % total], loop[(index + 2) % total]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        commands.append(f"C{c1[0]:.2f} {c1[1]:.2f} {c2[0]:.2f} {c2[1]:.2f} {p2[0]:.2f} {p2[1]:.2f}")
    return "".join(commands) + "Z"


def ink_path(design):
    return outline(stroke(design)[0])


def sheen_path(design):
    discs, _ = stroke(design)
    widest = max(radius for _, _, radius, _ in discs)
    inside = [disc for disc in discs if disc[2] >= 0.45 * widest]
    return outline(inside, SHEEN_WIDTH)


def sheen_mask(design, band=24):
    discs, total = stroke(design)
    paths = []
    for start in range(0, len(discs) - 1, band):
        chunk = [(x, y, r + 3, s) for x, y, r, s in discs[start:start + band + 4]]
        if len(chunk) < 2:
            continue
        middle = chunk[len(chunk) // 2][3] / total
        level = SHEEN_PEAK * math.sin(math.pi * middle) ** SHEEN_SHAPE
        grey = round(255 * level)
        paths.append(f'<path fill="rgb({grey},{grey},{grey})" d="{outline(chunk, step=4)}"/>')
    return "\n        ".join(paths)


# MARK: 输出

def ink_only(design, side=0.60, mono=False, background=None):
    """只有墨迹、没有底板的 SVG：安卓自适应图标的 foreground，以及深色启动页的图形。
    `side` 是墨迹最长边占画布的比例；透明度之外什么都不画。"""
    discs, _ = stroke(design)
    x0, y0, x1, y1 = bounds(discs)
    k = side * 1024 / max(x1 - x0, y1 - y0)
    tx, ty = 512 - (x0 + x1) / 2 * k, 512 - (y0 + y1) / 2 * k
    stops = ('<stop offset="0%" stop-color="#ffffff"/><stop offset="60%" stop-color="#eaf2ff"/>'
             '<stop offset="100%" stop-color="#b9d4f7"/>') if mono else (
            '<stop offset="0%" stop-color="#5aa6ff"/><stop offset="40%" stop-color="#1f7bf0"/>'
            '<stop offset="75%" stop-color="#0b5fcf"/><stop offset="100%" stop-color="#083f96"/>')
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="0" y1="1024" x2="1024" y2="0">{stops}</linearGradient>
  </defs>
  <g transform="translate({tx:.2f} {ty:.2f}) scale({k:.6f})">
    <path fill="url(#ink)" fill-rule="nonzero" d="{ink_path(design)}"/>
  </g>
</svg>
"""


def svg(design, compact=False, mono=False, circle=False, heavy=False):
    """`compact` 为小尺寸用：去掉投影（16 像素时只是一圈灰边）、稍加粗、起收笔不那么尖。
    `mono` 为深色启动页用：墨迹改用浅色渐变。`circle` 把底板换成圆形（安卓 roundIcon）。"""
    if compact:
        design = dict(design, width=design["width"] * 1.22, swing=design.get("swing", 0) * 0.6,
                      entry=design.get("entry", ENTRY) * 0.6)
    if heavy:
        # 16 像素：亮线会变成灰边、投影会变成一圈灰眶，而墨迹只有 0.7 像素宽 —— 这些都让位给墨迹本身。
        # 实测墨迹要宽到约 1.5 像素（×2.2）形状才立得住，再宽就糊成一团。
        design = dict(design, width=design["width"] * 2.2, swing=0.0)
    ink_fill = 'url(#inkLight)' if mono else 'url(#ink)'
    sheen = "" if (compact or heavy) else f'''
      <g mask="url(#sheenFade)">
        <path fill="url(#sheenColor)" fill-rule="nonzero" d="{sheen_path(design)}"/>
      </g>'''
    drop_open, drop_close = ("", "") if (compact or heavy) else ('<g filter="url(#drop)">', "</g>")
    if circle:
        body_shape = '<circle cx="512" cy="512" r="512" fill="url(#body)"/>'
        clip_shape = '<circle cx="512" cy="512" r="512"/>'
        bevel = (
            '<circle cx="512" cy="512" r="508" fill="none" stroke="url(#bevelLight)" stroke-width="6"/>'
            '<circle cx="512" cy="512" r="508" fill="none" stroke="url(#bevelShade)" stroke-width="6"/>'
            '<circle cx="512" cy="512" r="510" fill="none" stroke="#0b1f3a" stroke-opacity="0.08"/>')
    else:
        body_shape = '<rect width="1024" height="1024" rx="228" ry="228" fill="url(#body)"/>'
        clip_shape = '<rect width="1024" height="1024" rx="228" ry="228"/>'
        bevel = (
            '<rect x="3" y="3" width="1018" height="1018" rx="226" ry="226" fill="none" '
            'stroke="url(#bevelLight)" stroke-width="6"/>'
            '<rect x="3" y="3" width="1018" height="1018" rx="226" ry="226" fill="none" '
            'stroke="url(#bevelShade)" stroke-width="6"/>'
            '<rect x="0.5" y="0.5" width="1023" height="1023" rx="227.5" ry="227.5" fill="none" '
            'stroke="#0b1f3a" stroke-opacity="0.08"/>')
    extra_light = """
    <linearGradient id="inkLight" gradientUnits="userSpaceOnUse" x1="180" y1="900" x2="860" y2="200">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#eaf2ff"/>
      <stop offset="100%" stop-color="#b9d4f7"/>
    </linearGradient>""" if mono else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <title>Sumi Viewer App Icon</title>
  <desc>一笔蓝色墨线画出一本展开的书，笔画内有一根更亮的细线，白色圆角方块。
  由 scripts/make-icon.py 生成，请改脚本而不是这个文件。</desc>
  <defs>
    <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#eef2f8"/>
    </linearGradient>
    <linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="180" y1="900" x2="860" y2="200">
      <stop offset="0%" stop-color="#5aa6ff"/>
      <stop offset="40%" stop-color="#1f7bf0"/>
      <stop offset="75%" stop-color="#0b5fcf"/>
      <stop offset="100%" stop-color="#083f96"/>
    </linearGradient>
    <linearGradient id="sheenColor" gradientUnits="userSpaceOnUse" x1="180" y1="900" x2="860" y2="200">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#cfe3ff"/>
    </linearGradient>{extra_light}
    <mask id="sheenFade" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024" style="color-interpolation:sRGB">
        {sheen_mask(design)}
    </mask>
    <linearGradient id="bevelLight" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="1"/>
      <stop offset="45%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="bevelShade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="55%" stop-color="#0b1f3a" stop-opacity="0"/>
      <stop offset="100%" stop-color="#0b1f3a" stop-opacity="0.14"/>
    </linearGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="14"/>
      <feOffset dy="10"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.28"/></feComponentTransfer>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="bleed" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur stdDeviation="5" result="blur"/>
      <feComponentTransfer in="blur" result="soft"><feFuncA type="linear" slope="0.2"/></feComponentTransfer>
      <feMerge><feMergeNode in="soft"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="squircle">{clip_shape}</clipPath>
  </defs>
  <g transform="translate(100 100) scale(0.8047)">
    {drop_open}{body_shape}{drop_close}
    <g clip-path="url(#squircle)">
      <path filter="url(#bleed)" fill="{ink_fill}" fill-rule="nonzero" d="{ink_path(design)}"/>{sheen}
      {bevel}
    </g>
  </g>
</svg>
"""


def render(svg_path, png_path, size=1024):
    subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--window-size={size},{size}",
         f"--default-background-color=00000000", f"--screenshot={png_path}", "file://" + svg_path],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def render_into(design, folder, name, keep_svg=True, **kwargs):
    """把一张 SVG 渲染成 1024 的母图。`keep_svg` 为假时渲染完就删掉中间的 SVG。"""
    svg_path = os.path.join(folder, f"{name}.svg")
    png_path = os.path.join(folder, f"{name}.png")
    with open(svg_path, "w") as file:
        file.write(svg(design, **kwargs))
    render(svg_path, png_path)
    if not keep_svg:
        os.remove(svg_path)
    return png_path


def render_ink(design, folder, name, **kwargs):
    svg_path = os.path.join(folder, f"{name}.svg")
    png_path = os.path.join(folder, f"{name}.png")
    with open(svg_path, "w") as file:
        file.write(ink_only(design, **kwargs))
    render(svg_path, png_path)
    return png_path


def resize(master, size):
    from PIL import Image
    if size == master.width:
        return master
    return master.resize((size, size), Image.LANCZOS)


def save(image, path, colors=256):
    """按图标的实际尺寸存 PNG：不适用的色彩量化一下，否则每个密度都是一张 1024 级的图。"""
    image.save(path, optimize=True, compress_level=9)


def circle_mask(size, inset=0):
    """抗锯齿的圆形蒙版，给安卓 roundIcon 用。"""
    from PIL import Image, ImageDraw
    scale = 4
    mask = Image.new("L", (size * scale, size * scale), 0)
    ImageDraw.Draw(mask).ellipse((inset * scale, inset * scale,
                                  (size - inset) * scale - 1, (size - inset) * scale - 1), fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def font(size):
    from PIL import ImageFont
    for candidate in ("/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
                      "/System/Library/Fonts/STHeiti Medium.ttc"):
        if os.path.exists(candidate):
            return ImageFont.truetype(candidate, size)
    return None


def review_sheet(images, path):
    """每个方案的大图，下方是深色背景上 128 / 64 / 32 / 16 像素的样子。"""
    from PIL import Image, ImageDraw

    column, large = 520, 440
    sheet = Image.new("RGBA", (column * len(images), 790), (226, 230, 236, 255))
    draw = ImageDraw.Draw(sheet)
    title_font, note_font = font(26), font(18)
    for index, (title, note, image) in enumerate(images):
        x = index * column
        sheet.alpha_composite(image.resize((large, large), Image.LANCZOS), (x + 40, 20))
        draw.text((x + 40 + large // 2, 476), title, fill=(31, 35, 40, 255), font=title_font, anchor="mt")
        draw.text((x + 40 + large // 2, 512), note, fill=(110, 118, 130, 255), font=note_font, anchor="mt")
        dark = Image.new("RGBA", (column - 40, 200), (40, 42, 48, 255))
        sheet.alpha_composite(dark, (x + 20, 560))
        for offset, size in ((30, 128), (180, 64), (270, 32), (330, 16)):
            small = image.resize((size, size), Image.LANCZOS)
            sheet.alpha_composite(small, (x + 30 + offset, 560 + (200 - size) // 2))
    sheet.convert("RGB").save(path)


def family_sheet(images, path):
    """和 Sumi Markdown 的图标并排，看在 Dock 里是不是一家人。"""
    from PIL import Image, ImageDraw

    if not os.path.exists(SIBLING):
        return False
    sibling = Image.open(SIBLING).convert("RGBA")
    size, gap = 168, 28
    rows = len(images)
    sheet = Image.new("RGBA", (gap + (size + gap) * 2 + 260, gap + rows * (size + gap)), (246, 247, 249, 255))
    draw = ImageDraw.Draw(sheet)
    label = font(22)
    for row, (title, _, image) in enumerate(images):
        y = gap + row * (size + gap)
        sheet.alpha_composite(sibling.resize((size, size), Image.LANCZOS), (gap, y))
        sheet.alpha_composite(image.resize((size, size), Image.LANCZOS), (gap * 2 + size, y))
        draw.text((gap * 3 + size * 2, y + size // 2), title, fill=(31, 35, 40, 255), font=label, anchor="lm")
    sheet.convert("RGB").save(path)
    return True


def report(name, design):
    discs, total = stroke(design)
    x0, y0, x1, y1 = bounds(discs)
    ratio, radius, half = tightest_turn(discs)
    note = f"留白 上{y0:.0f} 下{1024 - y1:.0f} 左{x0:.0f} 右{1024 - x1:.0f}"
    print(f"  {name}: 长度 {total:.0f}，{note}，最急转弯半径 {radius:.0f} / 半宽 {half:.1f} = {ratio:.2f}"
          + ("  ⚠ 轮廓会折叠" if ratio < 1 else ""))
    return note


def write_variants(names=None):
    from PIL import Image

    folder = os.path.join(ICON_DIR, "variants")
    os.makedirs(folder, exist_ok=True)
    images = []
    for name, design in DESIGNS.items():
        if names and name not in names:
            continue
        note = report(name, design)
        png_path = render_into(design, os.path.dirname(os.path.join(folder, "x")), f"{name}", keep_svg=False)
        images.append((design["title"], note, Image.open(png_path).convert("RGBA")))
    review_sheet(images, os.path.join(folder, "review.png"))
    print("wrote", os.path.relpath(os.path.join(folder, "review.png"), ROOT))
    if family_sheet(images, os.path.join(folder, "family.png")):
        print("wrote", os.path.relpath(os.path.join(folder, "family.png"), ROOT))


def write_placements():
    from PIL import Image

    folder = os.path.join(ICON_DIR, "variants")
    os.makedirs(folder, exist_ok=True)
    images = []
    for index, (title, nudge) in enumerate(PLACEMENTS):
        design = dict(DESIGNS["b"], nudge=nudge, title=title)
        note = report(f"placement-{index}", design)
        png_path = render_into(design, folder, f"placement-{index}", keep_svg=False)
        images.append((title, note, Image.open(png_path).convert("RGBA")))
    review_sheet(images, os.path.join(folder, "placements.png"))
    print("wrote", os.path.relpath(os.path.join(folder, "placements.png"), ROOT))


# 安卓各密度的像素尺寸（1x 为 mdpi）。
DENSITIES = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}


def chosen_design(name=None, placement=None):
    name = name or CHOSEN[0]
    index = CHOSEN[1] if placement is None else placement
    design = dict(DESIGNS[name])
    if index is not None:
        title, nudge = PLACEMENTS[index]
        design["nudge"] = nudge
        design["title"] = f"{design['title']}（{title}）"
    return design


def use(name=None, placement=None):
    """把选定方案写成正式图标：mac/Windows/Linux 的 icns/ico/png、安卓各密度与自适应图标、
    启动页图形，以及 docs/icon/app-icon.svg。"""
    from PIL import Image

    design = chosen_design(name, placement)
    note = report("chosen", design)
    os.makedirs(ICON_DIR, exist_ok=True)

    with tempfile.TemporaryDirectory() as folder:
        # 正式 SVG（矢量源文件）
        svg_path = os.path.join(ICON_DIR, "app-icon.svg")
        with open(svg_path, "w") as file:
            file.write(svg(design))
        print("wrote", os.path.relpath(svg_path, ROOT))

        # 母图：正常版（>=128 用）与紧凑版（<=64 用）
        master = Image.open(render_into(design, folder, "master")).convert("RGBA")
        tiny = Image.open(render_into(design, folder, "tiny", compact=True)).convert("RGBA")
        heavy = Image.open(render_into(design, folder, "heavy", heavy=True)).convert("RGBA")

        def at(size):
            if size <= 24:
                return resize(heavy, size)
            return resize(tiny if size <= 64 else master, size)

        # macOS / Electron
        iconset = os.path.join(folder, "icon.iconset")
        os.makedirs(iconset, exist_ok=True)
        for points in (16, 32, 128, 256, 512):
            for scale in (1, 2):
                image = at(points * scale)
                image.save(os.path.join(iconset, f"icon_{points}x{points}@{scale}x.png"))
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o",
                        os.path.join(DESKTOP_BUILD, "icon.icns")], check=True)
        print("wrote apps/desktop/build/icon.icns")

        at(1024).save(os.path.join(DESKTOP_BUILD, "icon.png"))
        print("wrote apps/desktop/build/icon.png")

        # Windows（.ico 内含多种尺寸，Explorer 各视图各取所需）
        at(256).save(os.path.join(DESKTOP_BUILD, "icon.ico"),
                     sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
        print("wrote apps/desktop/build/icon.ico")

        # 安卓：自适应图标 foreground（只有墨迹）、旧式方形与圆形图标、启动页图形
        # 自适应图标：108dp 画布只有中间 72dp 会被显示（圆角/圆形蒙版再削一圈），
        # 所以墨迹要按 0.60 × 72/108 ≈ 0.42 画，蒙版里看起来才和桌面版的白边一样宽。
        foreground = Image.open(render_ink(design, folder, "foreground", side=0.42)).convert("RGBA")
        splash = Image.open(render_ink(design, folder, "splash", side=0.44, mono=True)).convert("RGBA")
        round_master = Image.open(render_into(design, folder, "round", circle=True)).convert("RGBA")
        for density, factor in DENSITIES.items():
            folder_res = os.path.join(ANDROID_RES, f"mipmap-{density}")
            os.makedirs(folder_res, exist_ok=True)
            size = round(432 * factor)   # 108dp 的 foreground（1x = 432）
            save(resize(foreground, size), os.path.join(folder_res, "ic_launcher_foreground.png"))
            save(resize(splash, size), os.path.join(folder_res, "ic_splash.png"))
            square = round(48 * factor)
            save(at(square), os.path.join(folder_res, "ic_launcher.png"))
            save(resize(round_master, square), os.path.join(folder_res, "ic_launcher_round.png"))
        print("wrote apps/mobile/android/app/src/main/res/mipmap-*/")

    print(f"done：{design['title']}，{note}")


if __name__ == "__main__":
    if "--use" in sys.argv:
        rest = [a for a in sys.argv[sys.argv.index("--use") + 1:] if not a.startswith("--")]
        # --use 或 --use b 或 --use b 2
        use(rest[0] if rest else None, int(rest[1]) if len(rest) > 1 else None)
    elif "--placements" in sys.argv:
        write_placements()
    else:
        names = [a for a in sys.argv[1:] if not a.startswith("--")]
        write_variants(names or None)
