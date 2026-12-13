import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

export async function check({send,evaluate,until,shot,wait,url}) {
  const root=fileURLToPath(new URL('../',import.meta.url));
  const dir=path.join(root,'verification');
  const q=JSON.stringify;
  const report={perches:[],hops:[],screenshots:[]};
  const screenshot=async name=>{await shot(name);report.screenshots.push(path.join(dir,name+'.png'));};
  const go=async(sel,offset=80)=>{await evaluate(`scrollTo({top:scrollY+document.querySelector(${q(sel)}).getBoundingClientRect().top-${offset},behavior:'instant'})`);await wait(600);};
  const move=async(sel,fx=.5,fy=.5)=>{const [x,y]=await evaluate(`(()=>{const r=document.querySelector(${q(sel)}).getBoundingClientRect();return [r.left+r.width*${fx},r.top+r.height*${fy}]})()`);await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});};
  const click=sel=>evaluate(`document.querySelector(${q(sel)}).click()`);
  const load=async target=>{await send('Page.navigate',{url:target});await until('document.readyState==="complete"');};
  const promoReady=async()=>{await until(`document.querySelector('.hero-art.has-3d')||document.documentElement.dataset.promoFallback`);assert.equal(await evaluate('document.documentElement.dataset.promoFallback'),undefined);};
  const save=async()=>writeFile(path.join(dir,'promo-revise-results.json'),JSON.stringify(report,null,2));
  try {
    // Freeze the original page's drifting CSS wall at the same animation time in both pages.
    const archiveCapture=async(target,name,isPromo)=>{
      await load(target);
      if(isPromo)await promoReady();
      await go('#archive',80);
      await evaluate(`document.querySelector('#promo-companion')?.style.setProperty('visibility','hidden');document.querySelector('.archive-portal').getAnimations({subtree:true}).forEach(a=>{a.pause();a.currentTime=4000;})`);
      await wait(1100);
      const rect=await evaluate(`document.querySelector('#archive').getBoundingClientRect().toJSON()`);
      await screenshot(name);
      return rect;
    };
    const originalRect=await archiveCapture(pathToFileURL('D:/智学达理宣传网站.html').href,'40-archive-original',false);
    const newRect=await archiveCapture(url.href,'40-archive-new',true);
    assert(Math.abs(originalRect.top-newRect.top)<1&&Math.abs(originalRect.height-newRect.height)<1,'Archive section geometry differs');
    const pixels=String(execFileSync('D:/utils/Python/python',['-I','-c',
      'from PIL import Image,ImageChops,ImageStat; import sys,json; a=Image.open(sys.argv[1]).convert("RGB"); b=Image.open(sys.argv[2]).convert("RGB"); r=json.loads(sys.argv[3]); box=(int(r["left"]),int(r["top"]),min(a.width,int(r["right"])),min(a.height,int(r["bottom"]))); print(sum(ImageStat.Stat(ImageChops.difference(a.crop(box),b.crop(box))).mean)/3)',
      path.join(dir,'40-archive-original.png'),path.join(dir,'40-archive-new.png'),JSON.stringify(newRect)]));
    report.archiveDiff=Number(pixels.trim());
    console.log('Archive mean absolute difference /255',report.archiveDiff);
    assert(report.archiveDiff<6,'Archive difference exceeds 6/255');
    await evaluate(`document.querySelector('#promo-companion').style.removeProperty('visibility');scrollTo({top:0,behavior:'instant'})`);
    await wait(1600);
    report.hero=await evaluate('promoMetrics.hero');
    console.log('Hero projected bounds',report.hero);
    await screenshot('41-hero');
    const b=report.hero;
    assert(b.width>=600&&b.height>=430,'Hero size target requires re-plan');
    assert(b.left>=b.copy[1].right+24,'Hero h1 gap below 24px');
    assert(b.top>=b.masthead.bottom,'Hero overlaps masthead');
    assert(b.copy.every(r=>b.right<=r.left||b.left>=r.right||b.bottom<=r.top||b.top>=r.bottom),'Hero overlaps copy');
    assert(b.left>=b.slot.left&&b.right<=b.slot.right&&b.top>=b.slot.top&&b.bottom<=b.slot.bottom,'Hero clipped by viewport');
    const sticker=await evaluate(`(()=>{const a=document.querySelector('.hero-sticker'),r=a.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('a')===a})()`);
    assert(sticker,'Hero sticker is not clickable');

    const settle=async selector=>{
      await until(`promoCompanion.target===document.querySelector(${q(selector)})&&promoCompanion.element.dataset.state==='perched'`);
      await wait(480);
      const result=await evaluate(`(()=>{const c=promoCompanion,r=c.target.getBoundingClientRect(),p=c.position;return {selector:${q(selector)},edge:c.edge,overlap:c.overlap,candidates:c.candidates,position:p,rect:r.toJSON(),error:c.edge==='top'?Math.abs(p.y-r.top):c.edge==='bottom'?Math.abs(p.y-r.bottom):c.edge==='right'?Math.abs(p.x-r.right):Math.abs(p.x-r.left),within:c.edge==='top'||c.edge==='bottom'?p.x>=r.left&&p.x<=r.right:p.y>=r.top&&p.y<=r.bottom}})()`);
      report.perches.push(result);console.log('Perch',result);
      if(result.overlap){await screenshot('42-perch-overlap');await save();}
      assert.equal(result.overlap,0,'No zero-overlap perch rule for check target');
      assert(result.error<=4&&result.within,'Companion feet detached from edge');
      return result;
    };
    const checkHop=async label=>{
      const hop=await evaluate(`(()=>{const h=promoCompanion.lastHop;if(!h)return null;return {duration:h.duration,apex:h.apex,start:h.start,samples:Array.from({length:6},(_,i)=>h.samples[Math.round(i*(h.samples.length-1)/5)])}})()`);
      assert(hop&&hop.samples.length===6,'Missing hop frames');
      assert(hop.duration>=380&&hop.duration<=560);
      assert(hop.samples.slice(1,-1).every(s=>s.y<hop.start.y+(s.end.y-hop.start.y)*s.p-5),'Hop lacks parabolic arc');
      const peak=hop.samples.reduce((a,s)=>Math.min(a,s.y),Infinity),last=hop.samples.at(-1);
      report.hops.push({label,...hop,aboveBothEndpoints:peak<Math.min(hop.start.y,last.y)});
      console.log('Hop',label,'six sampled frames, above both endpoints',peak<Math.min(hop.start.y,last.y));
      assert(peak<Math.min(hop.start.y,last.y)-10,'Hop apex must be above both endpoints');
    };
    await move('.hero-actions .button');await settle('.hero-actions .button');
    report.companionSize=await evaluate(`(()=>{const el=promoCompanion.element,style=getComputedStyle(el),body=el.querySelector('.companion-silhouette').getBBox(),feet=el.querySelector('.companion-feet').getBBox();return {width:parseFloat(style.width),height:parseFloat(style.height),paintWidth:body.width+3,paintHeight:feet.y+feet.height+1.5-(body.y-1.5)}})()`);
    assert.equal(report.companionSize.width,44);assert.equal(report.companionSize.height,40);
    assert(Math.abs(report.companionSize.paintWidth-44)<.1&&Math.abs(report.companionSize.paintHeight-40)<.1,'Character artwork does not fill 44x40');
    console.log('Companion visible size',report.companionSize);
    await screenshot('42-perch-button');
    await screenshot('42-frame-0');
    const same=await evaluate(`({target:promoCompanion.element.dataset.target,edge:promoCompanion.edge,x:promoCompanion.position.x})`);
    await move('.hero-actions .button',.55,.5);await wait(200);
    assert(await evaluate(`promoCompanion.element.dataset.target===${q(same.target)}&&promoCompanion.edge===${q(same.edge)}&&Math.abs(promoCompanion.position.x-${same.x})<1`),'Small move changed perch');
    await move('.masthead nav a[data-section="archive"]');
    await until(`promoCompanion.element.dataset.state==='hop'`);
    await screenshot('42-frame-1');await wait(90);await screenshot('42-frame-2');await wait(100);await screenshot('42-frame-3');
    await settle('.masthead nav a[data-section="archive"]');await checkHop('button to archive navigation');
    await screenshot('42-frame-4');
    await wait(6200);assert.equal(await evaluate('promoCompanion.element.dataset.state'),'sleep');await screenshot('42-frame-5');
    execFileSync('D:/utils/Python/python',['-I','-c','from PIL import Image,ImageOps,ImageDraw; import sys; frames=[Image.open(p).convert("RGB") for p in sys.argv[2:]]; sheet=Image.new("RGB",(1200,470),"#fffaf0"); names=["Perch","Takeoff","Mid-hop","Landing","Next perch","Asleep"]; draw=ImageDraw.Draw(sheet); [(sheet.paste(ImageOps.contain(im,(400,210)),((i%3)*400,(i//3)*235+25)),draw.text(((i%3)*400+12,(i//3)*235+6),names[i],fill="#17151c")) for i,im in enumerate(frames)]; sheet.save(sys.argv[1])',path.join(dir,'42-perch-sheet.png'),...Array.from({length:6},(_,i)=>path.join(dir,`42-frame-${i}.png`))]);
    report.screenshots.push(path.join(dir,'42-perch-sheet.png'));
    await go('#workbench',125);await move('#tab-pendulum');await settle('#tab-pendulum');await checkHop('navigation to workbench tab');await screenshot('42-perch-tab');
    const attachment=await evaluate(`({x:promoCompanion.position.x-promoCompanion.target.getBoundingClientRect().left,y:promoCompanion.position.y-promoCompanion.target.getBoundingClientRect().top})`);
    await evaluate('scrollBy({top:200,behavior:"instant"})');await wait(90);
    report.scrollError=await evaluate(`Math.hypot(promoCompanion.position.x-promoCompanion.target.getBoundingClientRect().left-${attachment.x},promoCompanion.position.y-promoCompanion.target.getBoundingClientRect().top-${attachment.y})`);
    console.log('200px scroll attachment error',report.scrollError);assert(report.scrollError<3);
    await wait(650);
    assert(await evaluate(`promoCompanion.target===document.querySelector('#tab-pendulum')&&Math.hypot(promoCompanion.position.x-promoCompanion.target.getBoundingClientRect().left-${attachment.x},promoCompanion.position.y-promoCompanion.target.getBoundingClientRect().top-${attachment.y})<3`),'Stored pointer reselected after scrolling');
    const stationary=await evaluate(`({x:promoCompanion.position.x,y:promoCompanion.position.y})`);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:283.625,y:441.3125});await wait(150);
    assert(await evaluate(`promoCompanion.target===document.querySelector('#tab-pendulum')`),'Stationary pointer reselected perch');
    await go('#archive',80);await move('.archive-portal .portal-enter');await settle('.archive-portal .portal-enter');await checkHop('workbench tab to archive entrance');
    assert(report.hops.some(h=>h.aboveBothEndpoints),'No hop goes above both endpoints');

    const demos=async()=>{
      await go('#workbench');
      for(const id of ['pendulum','galton','equilibrium','blood']){
        await click('#tab-'+id);await until(`!document.querySelector('#panel-${id}').hidden`);
        if(id==='equilibrium'){
          const syringe='#equilibrium-mount [role="slider"][aria-label="注射器体积"]';
          await until(`document.querySelector(${q(syringe)})`);
          const before=await evaluate(`(()=>{const handle=document.querySelector(${q(syringe)});handle.focus();return Number(handle.getAttribute('aria-valuenow'))})()`);
          const increase=before<58,key=increase?'ArrowRight':'ArrowLeft';
          for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:increase?39:37});
          await until(`Number(document.querySelector(${q(syringe)}).getAttribute('aria-valuenow'))===${before+(increase?3:-3)}`);
          console.log('Equilibrium syringe',before,'->',await evaluate(`document.querySelector(${q(syringe)}).getAttribute('aria-valuetext')`));
        }else{
          const before=await evaluate(`(()=>{const panel=document.querySelector('#panel-${id}'),el=panel.querySelector('input[type=range]');el.focus();return {value:el.value,readout:panel.querySelector('.readouts').innerText}})()`);
          for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'End',code:'End',windowsVirtualKeyCode:35});
          let after;
          for(let elapsed=0;elapsed<=1500;elapsed+=50){
            await wait(50);
            after=await evaluate(`({value:document.activeElement.value,readout:document.querySelector('#panel-${id} .readouts').innerText})`);
            if(after.readout!==before.readout)break;
          }
          assert.notEqual(after.value,before.value);assert.notEqual(after.readout,before.readout,'Demo readout did not change within 1500 ms');
          console.log('Demo',id,before,'->',after);
        }
      }
    };
    const features=async()=>{
      for(const [i,route] of ['simulation','guidance','progress'].entries()){
        await go('.arch-trace');await click(`[data-arch-route="${route}"]`);await until(`document.querySelector('#architecture-stack').dataset.active==='${i}'&&!document.querySelector('#arch-${route}').hidden`);
      }
      await go('#studio-preview',200);await until(`document.querySelector('#studio-preview canvas')`);await click('[data-studio-step="1"]');
      const nav=await evaluate(`[...document.querySelectorAll('.masthead a[href^="#"]')].map(a=>[a.hash,!!document.getElementById(a.hash.slice(1))])`);
      assert(nav.length>=4&&nav.every(n=>n[1]));
    };
    await demos();await features();
    const height=await evaluate('document.documentElement.scrollHeight');
    for(let y=0;y<height;y+=350){await evaluate(`scrollTo({top:${y},behavior:'instant'})`);await wait(65);}
    report.metrics=await evaluate('promoMetrics');console.log('Promo rendering metrics',report.metrics);assert.equal(report.metrics.contexts,1);assert(report.metrics.peak<=150);
    await click('.archive-portal');await until(`decodeURI(location.pathname).endsWith('/学科档案馆.html')&&document.querySelector('a[href*="宣传网站"]')`);
    await click('a[href*="宣传网站"]');await until(`location.hash==='#archive'&&document.querySelector('.portal-wall')`);
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await load(url.href+'?reduced=1');await until(`document.documentElement.classList.contains('promo-scenes')`);await go('#learning');await until(`promoMetrics.frames['knowledge-graph']>0`);
    const still=await evaluate(`promoMetrics.frames['knowledge-graph']`);await wait(600);assert.equal(await evaluate(`promoMetrics.frames['knowledge-graph']`),still);
    assert(await evaluate(`getComputedStyle(document.querySelector('#promo-companion')).display==='none'&&getComputedStyle(document.querySelector('.front-sheet')).visibility==='visible'`));await screenshot('43-reduced');
    await send('Emulation.setEmulatedMedia',{features:[]});
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await send('Emulation.setTouchEmulationEnabled',{enabled:true});
    await load(url.href+'?mobile=1');await promoReady();await wait(1600);
    report.mobile=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,contexts:promoMetrics.contexts,hidden:getComputedStyle(document.querySelector('#promo-companion')).display==='none',coarse:matchMedia('(pointer:coarse)').matches,hero:promoMetrics.hero})`);
    console.log('Mobile bounds',report.mobile);assert(report.mobile.width===390&&report.mobile.scroll===390&&report.mobile.contexts===1&&report.mobile.coarse&&report.mobile.hidden);
    assert(report.mobile.hero.left>=19.5&&report.mobile.hero.right<=370.5,'Mobile logo clipped');await screenshot('41-hero-mobile');
    await demos();await features();
    await click('.archive-portal');await until(`decodeURI(location.pathname).endsWith('/学科档案馆.html')&&document.querySelector('a[href*="宣传网站"]')`);await click('a[href*="宣传网站"]');await until(`location.hash==='#archive'&&document.querySelector('.portal-wall')`);
    await load(url.href+'?nogl=1');await until(`location.search==='?nogl=1'&&window.promoMetrics`);
    assert(await evaluate(`promoMetrics.contexts===0&&getComputedStyle(document.querySelector('.front-sheet')).visibility==='visible'&&getComputedStyle(document.querySelector('.portal-wall')).visibility==='visible'`));await screenshot('43-nogl');
    await send('Emulation.setTouchEmulationEnabled',{enabled:false});await send('Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
    await load(url.href+'?nogl=1');await until('window.promoMetrics');assert.equal(await evaluate('promoMetrics.contexts'),0);
    const hashes=JSON.parse(await readFile(path.join(root,'.zcode/promo-revise-inputs.json'),'utf8'));
    for(const [file,before] of Object.entries(hashes)){const after=createHash('sha256').update(await readFile(file)).digest('hex');assert.equal(after,before,`Input changed ${file}`);}
    report.inputsUnchanged=Object.keys(hashes);report.bytes=(await readFile(fileURLToPath(url))).length;report.passed=true;
    await save();console.log('All promo revision assertions passed',JSON.stringify(report,null,2));
  } catch(error) {
    report.error=error.stack;await screenshot('49-revise-failure');await save();throw error;
  }
}
