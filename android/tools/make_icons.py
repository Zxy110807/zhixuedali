"""用 logo 生成安卓图标：自适应图标的前景层，加上旧版方形和圆形图标。

用法：
    python tools/make_icons.py <logo 图片> <app/src/main/res 目录>

logo 需要是白底彩色图案（和网站用的那张一样）。图标底色统一成纯白，
所以前景层里的白底直接保留，和背景层拼起来看不出接缝。
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SRC = Path(sys.argv[1])
RES = Path(sys.argv[2])

# 每个密度下 1dp 是多少像素，以及旧版图标和自适应图标前景层的尺寸。
DENSITIES = {
    'mdpi': 1,
    'hdpi': 1.5,
    'xhdpi': 2,
    'xxhdpi': 3,
    'xxxhdpi': 4,
}
LEGACY_DP = 48
ADAPTIVE_DP = 108
SAFE_DP = 66  # 自适应图标里一定不会被裁掉的圆


def load_logo():
    image = Image.open(SRC).convert('RGB')
    pixels = np.asarray(image).astype(np.int16)
    ink = pixels.min(axis=2) < 240
    ys, xs = np.where(ink)
    box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    logo = image.crop(box)

    # 抠掉四周白边后，边缘会带一点 JPEG 的灰边；统一成纯白，免得在白底上显出一圈脏。
    cropped = np.asarray(logo).astype(np.int16)
    cropped[cropped.min(axis=2) >= 244] = 255
    return Image.fromarray(cropped.astype(np.uint8))


def circle_fit(logo):
    """图案最远的一笔离中心有多远（以图案宽度为 1），用来算出放进圆里最多能占多宽。"""
    ink = np.asarray(logo).min(axis=2) < 240
    ys, xs = np.where(ink)
    width, height = logo.size
    dx = (xs + 0.5) / width - 0.5
    dy = (ys + 0.5) / width - 0.5
    return float(np.sqrt(dx * dx + dy * dy).max())


def paste_centered(canvas, logo, width):
    height = round(width * logo.size[1] / logo.size[0])
    scaled = logo.resize((round(width), height), Image.LANCZOS)
    x = (canvas.size[0] - scaled.size[0]) // 2
    y = (canvas.size[1] - scaled.size[1]) // 2
    canvas.paste(scaled, (x, y))


def rounded_square(size, radius):
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius * 4, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def circle(size):
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def main():
    logo = load_logo()
    reach = circle_fit(logo)
    # 图案放进一个圆里，宽度最多是直径的 0.5 / reach。
    in_circle = 0.5 / reach
    print(f'logo {logo.size[0]}x{logo.size[1]}，放进圆里最宽能占直径的 {in_circle:.3f}')

    for name, scale in DENSITIES.items():
        folder = RES / f'mipmap-{name}'
        folder.mkdir(parents=True, exist_ok=True)

        size = round(LEGACY_DP * scale)
        safe_width = in_circle * 0.96
        square_width = 0.78

        legacy = Image.new('RGB', (size, size), (255, 255, 255))
        paste_centered(legacy, logo, size * square_width)
        legacy.putalpha(rounded_square(size, round(size * 0.22)))
        legacy.save(folder / 'ic_launcher.png')

        round_icon = Image.new('RGB', (size, size), (255, 255, 255))
        paste_centered(round_icon, logo, size * safe_width)
        round_icon.putalpha(circle(size))
        round_icon.save(folder / 'ic_launcher_round.png')

        canvas = round(ADAPTIVE_DP * scale)
        foreground = Image.new('RGB', (canvas, canvas), (255, 255, 255))
        paste_centered(foreground, logo, SAFE_DP * scale * safe_width)
        foreground.save(folder / 'ic_launcher_foreground.png')
        print(f'{name}: {size}px 旧版，{canvas}px 前景')


main()
