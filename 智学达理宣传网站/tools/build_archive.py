"""Build the standalone archive from read-only inputs, preserving untouched bytes."""
import argparse
import base64
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path('D:/学科档案馆-赛璐璐风格.html')
PROMO = Path('D:/智学达理宣传网站.html')
SRC = ROOT / 'src/archive'


def build(stage):
    html = SOURCE.read_bytes().decode('utf-8')
    hook = 'Ff=new Qd($(`#three-scene`)),await Promise.all('
    patches = [
        ('design marker', '<html lang="zh-CN">', '<html lang="zh-CN" data-zcode-design>'),
        ('scene and boot hook', hook, hook.replace('await Promise', 'window.__dali={boot:df,scene:Ff,app:Ff,records:hd,raw:ud,get state(){return ff}},await Promise')),
        ('archive stylesheet', '</style>', (SRC / 'cel.css').read_text('utf8') + ((SRC/'motion.css').read_text('utf8') if stage>=8 else '') + '</style>'),
        ('archive interactions', '</body>', '<script>' + (SRC / 'cel.js').read_text('utf8') + ((SRC/'motion.js').read_text('utf8') if stage>=8 else '') + '</script>\r\n</body>'),
    ]
    if stage >= 3:
        def span(name, start, end):
            for token in (start, end):
                if html.count(token) != 1:
                    raise SystemExit(f'{name}: expected one boundary {token!r}, found {html.count(token)}')
            a = html.index(start)
            return html[a:html.index(end, a + len(start))]
        tag = '<script type="application/octet-stream" id="cassette-glb">'
        if html.count(tag) != 1:
            raise SystemExit('cassette payload: expected exactly one cassette script')
        old = html.split(tag,1)[1].split('</script>',1)[0]
        blob = base64.b64encode((ROOT/'assets/cassette-cel.glb').read_bytes()).decode('ascii')
        materials = (SRC/'cassette-materials.js').read_text('utf8').replace('/* OPTICAL_SETUP */',(SRC/'glass-material.js').read_text('utf8'))
        # Every 3D surface has one constant palette. Only title/card canvases fade.
        palettes = 'prepare(e){for(const m of e.children){const p=this.palettes.get(m.userData.surface);if(!p)continue;m.material=p.high.clone();m.material.onBeforeCompile=p.high.onBeforeCompile;m.material.customProgramCacheKey=p.high.customProgramCacheKey}}apply(e,t){for(const m of e.children){if(!m.userData.surface)m.material.opacity=t}}'
        patches.extend([
            ('replace original cassette bytes', tag+old+'</script>', tag+blob+'</script>'),
            ('new cartridge and wall materials',span('material loop','a=r.clone();if(a.envMapIntensity=.6','}await this.createPreviewCards(n)'), materials),
            ('constant surface palettes',span('palette methods','prepare(e){for(let t of e.children){let e=t,n=e.userData.surface','dispose(e){for(let t of e.children){let e=t,n=e.material'), palettes),
            ('three light bands on lit surfaces', 'opaque_fragment:`#ifdef OPAQUE', '''opaque_fragment:`#if defined(STANDARD)
float celLight = dot(outgoingLight,vec3(.2126,.7152,.0722)) / max(.025,dot(diffuseColor.rgb,vec3(.2126,.7152,.0722)));
outgoingLight = diffuseColor.rgb * (.82 + .11*step(.64,celLight) + .07*step(1.04,celLight));
#endif
#ifdef OPAQUE'''),
            ('soft cast shadows','this.light.shadow.radius=4;', 'this.light.shadow.radius=4;this.light.shadow.intensity=.4;'),
            ('antialias composer','this.composer=new Qu(this.renderer),this.composer.addPass','this.composer=new Qu(this.renderer),this.composer.renderTarget1.samples=this.composer.renderTarget2.samples=4,this.composer.addPass'),
            ('disable AO and bokeh at initialization','this.composer.addPass(this.bokeh),this.composer.addPass(new od)','this.ao.enabled=this.bokeh.enabled=false,this.composer.addPass(this.bokeh),this.composer.addPass(new od)'),
            ('disable AO and bokeh on quality change','this.ao.enabled=e,this.bokeh.enabled=e','this.ao.enabled=false,this.bokeh.enabled=false'),
            ('initial resolution floor','Math.min(devicePixelRatio,1.5)*Math.min(innerWidth/1920,innerHeight/1080)','Math.min(2,Math.max(1.5,devicePixelRatio*1.5))'),
            ('resize resolution floor','Math.min(devicePixelRatio,this.highQuality?1.5:.85)*Math.min(innerWidth/1920,innerHeight/1080)','Math.min(2,Math.max(1.5,devicePixelRatio*1.5))'),
            # Archive cameras sit 28–140 units from the prop. A near plane of .1
            # cannot reliably resolve the .001–.003 offsets between its surfaces.
            ('precision for physical recesses','camera=new oo(34,16/9,.1,300);composer','camera=new oo(34,16/9,4,300);composer'),
            ('selected title recess','r.position.set(-1.36,3.04,.255)','r.position.set(-1.36,3.04,.173)'),
            ('selected card size','this.selectedPreview=new qr(new ta(3.2,1.86)','this.selectedPreview=new qr(new ta(3.28,1.94)'),
            ('wall card size','let a=new ta(3.2,1.86),o=new Float32Array(e*2)','let a=new ta(3.28,1.94),o=new Float32Array(e*2)'),
            ('selected card recess','this.selectedPreview.position.set(-.2,1.23,.278)','this.selectedPreview.position.set(-.2,1.23,.123)'),
            ('wall card recess','new G(-.2,1.23,.281)','new G(-.2,1.23,.123)'),
            ('omit sweep from outgoing copy', 'this.model.clone(!0);this.appearance.prepare(e)', 'this.model.clone(!0);const oldSweep=e.children.find(m=>m.userData.surface===`Glass_Sweep`);if(oldSweep)e.remove(oldSweep);this.appearance.prepare(e)'),
            ('start sweep on selection change', 'this.selectedSlot=n,this.selectedCell=a,o&&', 'if(o&&this.glassSweep){this.sweepPending=true;this.sweepStart=-Infinity}this.selectedSlot=n,this.selectedCell=a,o&&'),
            ('advance selected sweep', 'if(this.last=e,this.clock=e,!this.loaded)return;let r=', 'if(this.last=e,this.clock=e,!this.loaded)return;if(this.glassSweep){if(this.sweepPending&&this.lift.value>=.39&&(!this.targetDetail||this.detail>.96)){this.sweepPending=false;this.sweepStart=performance.now()}const u=(performance.now()-this.sweepStart)/800;this.glassSweep.visible=u>=0&&u<1&&!this.reduced&&!this.sweepMotion.matches;this.sweepPhase.value=u}let r='),
        ])
    if stage >= 4:
        old_label = 'drawLabel(e){if(!this.labelTexture)return;let t=this.labelCanvas.getContext(`2d`);t.fillStyle=`#e6e2d9`,t.fillRect(0,0,1024,440),t.fillStyle=`#171713`,t.fillRect(12,12,1e3,6),t.fillRect(12,419,1e3,3),t.font=`bold 81px MiSans`,t.fillText(`DALI ARCHIVE`,22,116),t.font=`32px MiSans`,t.fillStyle=`#878476`,t.fillText(`INTERNAL DATABASE`,25,174),t.fillStyle=`#171713`,t.font=`bold 130px MiSans`,t.fillText(`NO.`+String(e+1).padStart(3,`0`),22,360),t.fillRect(782,32,221,39),t.fillStyle=`#eee9de`,t.font=`24px MiSans`,t.fillText(`D A / I S`,809,61),t.fillStyle=`#171713`,t.font=`bold 64px MiSans`,t.fillText(`INFO`,830,143),t.drawImage(this.labelMark,790,242,210,98),this.labelTexture.needsUpdate=!0}'
        patches.extend([
            ('record title label', old_label, (SRC / 'draw-label.js').read_text('utf8').strip()),
            ('load title glyphs before first label', 'this.drawLabel(gd),this.drawSelectedPreview(gd)',
             'await document.fonts.load(`bold 64px MiSans`,hd.map(r=>r.plainTitle+r.department+r.kind).join(``)),this.drawLabel(gd),this.drawSelectedPreview(gd)'),
        ])
    if stage >= 6:
        old = '<a class="solid-button" href="${e.source}" target="_blank" rel="noopener">开始实验<span>↗</span></a>'
        new = '<button class="solid-button" data-action="launch" data-src="${e.source}">开始实验<span>→</span></button><a class="external-lab" href="${e.source}" target="_blank" rel="noopener">新窗口打开 ↗</a>'
        patches.append(('launch local cabin', old, new))
        patches.append(('pause hidden archive rendering', 'Ff?.update(t,n),Ff&&ff===`detail`', '!document.documentElement.classList.contains(`cabin-open`)&&Ff?.update(t,n),Ff&&ff===`detail`'))
    if stage >= 7:
        tags = '<div class="keyword-chips">${(ud.find(item=>e.source.endsWith(`/`+item.id))?.keywords??[]).map(word=>`<span>${md(word)}</span>`).join(``)}</div>'
        hint = '<p class="play-hint"><b>玩法</b> ${e.kind===`虚拟实验`?`拖动器材、调参数，看现象怎么变`:`拖动滑块，看模型怎么解题`}</p>'
        patches.append(('catalog introduction', '<div class="tab-panel">${qf()}</div>', '<div class="tab-panel">${qf()}'+tags+'</div>'+hint))
    for name, old, new in patches:
        count = html.count(old)
        if count != 1:
            raise SystemExit(f'{name}: expected one target, found {count}')
        html = html.replace(old, new)
    output = ROOT / '学科档案馆.html'
    output.write_bytes(html.encode('utf8'))
    # The standalone promo has a separate build.
    print(f'{len(patches)} patches applied; {output.stat().st_size:,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--stage', type=int, default=8, choices=[1, 3, 4, 6, 7, 8])
    build(parser.parse_args().stage)
