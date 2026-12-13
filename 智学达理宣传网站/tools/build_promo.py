"""Build the workspace's standalone promo without installing dependencies."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path('D:/智学达理宣传网站.html')
NODE = Path('D:/Program Files/nodejs/node.exe')

def build():
    subprocess.run([NODE, ROOT/'lab-embed/node_modules/vite/bin/vite.js', 'build',
                    '--configLoader', 'native', '--config', ROOT/'vite.promo.config.mjs'],
                   cwd=ROOT, check=True)
    bundle = (ROOT/'.zcode/promo-dist/promo.js').read_text('utf8').replace('</script', '<\\/script')
    css = (ROOT/'promo-src/promo.css').read_text('utf8')
    html = SOURCE.read_bytes().decode('utf8')
    patches = [('<html lang="zh-CN">', '<html lang="zh-CN" data-zcode-design>'),
               ('<meta charset="utf-8">',
                '<meta charset="utf-8">\n  <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">\n  <meta http-equiv="Pragma" content="no-cache">'),
               ('<em>实验模型动起来</em>', '<em><span class="word-slot">实验模型</span>动起来</em>'),
               ('</style>', css+'\n</style>'),
               ('</body>', '<canvas id="promo-gl" aria-hidden="true"></canvas>\n<script>'+bundle+'</script>\n</body>')]
    for match, replacement in patches:
        if html.count(match) != 1:
            raise SystemExit(f'Expected one patch target {match!r}, found {html.count(match)}')
        html = html.replace(match, replacement)
    output = html.encode('utf8')
    if len(output) > 8_000_000:
        raise SystemExit(f'Promo exceeds size budget: {len(output):,} bytes')
    destination = ROOT/SOURCE.name
    destination.write_bytes(output)
    print(f'{len(patches)} exact-once patches, {len(output):,} bytes')

if __name__ == '__main__':
    build()
