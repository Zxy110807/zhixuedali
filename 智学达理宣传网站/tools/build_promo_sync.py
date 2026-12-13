"""重建宣传页（C 方案：3D 视图自带 canvas 回文档流 + 伴学精灵分层）。

改动点：
  1. 每个 3D 视图在自己的 .promo-slot / .hero-art 内自带 <canvas>，滚动由合成器负责（零滞后）
  2. 伴学精灵：站正文上用页面坐标 + z-index 8（低于导航栏 10，滚动时从导航栏底下穿过）；
     站导航栏（sticky .masthead）上改为 fixed + z-index 26（跟着导航栏钉住不动）

用法： python tools/build_promo_sync.py
产物： 原地更新 智学达理宣传网站.html，并把上一版备份为 智学达理宣传网站-上一版备份.html
"""
from pathlib import Path
import re
import subprocess
import shutil

ROOT = Path(__file__).resolve().parents[1]
NODE = Path('D:/Program Files/nodejs/node.exe')
VITE = ROOT / 'lab-embed/node_modules/vite/bin/vite.js'
TARGET = ROOT / '智学达理宣传网站.html'
BACKUP = ROOT / '智学达理宣传网站-上一版备份.html'

SYNC_CSS = (
    "\n.promo-canvas {position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;}"
    "\n#promo-gl {display:none!important;}"
    "\n#promo-companion {position:absolute;z-index:8;}"
    "\n#promo-companion[data-layer=\"masthead\"] {position:fixed;z-index:26;}"
    "\n"
)


def run_vite():
    if not NODE.exists():
        raise SystemExit(f'node 不存在: {NODE}')
    if not VITE.exists():
        raise SystemExit(f'vite 不存在: {VITE}')
    subprocess.run(
        [str(NODE), str(VITE), 'build', '--configLoader', 'native',
         '--config', str(ROOT / 'vite.promo.config.mjs')],
        cwd=ROOT, check=True)
    bundle_path = ROOT / '.zcode/promo-dist/promo.js'
    if not bundle_path.exists():
        raise SystemExit('vite 没有产出 promo.js')
    return bundle_path.read_text('utf8').replace('</script', '<\\/script')


def splice_bundle(html, bundle):
    blocks = list(re.finditer(r'<script\b[^>]*>(.*?)</script>', html, re.S))
    for m in blocks:
        body = m.group(1)
        if 'promo-companion' in body and 'GLTFLoader' in body:
            print(f'  script 块 {len(body)/1024:.1f} KB -> {len(bundle)/1024:.1f} KB')
            return html[:m.start(1)] + bundle + html[m.end(1):]
    raise SystemExit('找不到 promo bundle 的 script 块')


def splice_style(html):
    tag = f'<style id="promo-sync-patch">{SYNC_CSS}</style>'
    pattern = re.compile(r'<style id="promo-sync-patch">.*?</style>', re.S)
    if pattern.search(html):
        print('  同步补丁样式：已存在，刷新内容')
        return pattern.sub(lambda _: tag, html, count=1)
    print('  同步补丁样式：插入')
    if html.count('</head>') != 1:
        raise SystemExit('</head> 不唯一')
    return html.replace('</head>', tag + '\n</head>')


def main():
    if TARGET.exists():
        shutil.copy2(TARGET, BACKUP)
        print(f'  已备份 -> {BACKUP.name}')
    bundle = run_vite()
    html = TARGET.read_text('utf8')
    html = splice_bundle(html, bundle)
    html = splice_style(html)
    TARGET.write_text(html, encoding='utf8')
    print(f'  写入 {TARGET.name}: {TARGET.stat().st_size:,} bytes')


if __name__ == '__main__':
    main()
