import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
const metrics=png=>{const r=spawnSync('D:/utils/Python/python.exe',['-I','-c',`from PIL import Image
import io,sys,numpy as np
im=np.asarray(Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')); y=(im[:,:,0]*.2126+im[:,:,1]*.7152+im[:,:,2]*.0722); print(y.mean(),100*(y<60).mean(),y.std())`],{input:png});if(r.status!==0)throw Error(r.stderr.toString());return r.stdout.toString().trim().split(' ').map(Number)};
export async function check({visit,archive,dir,send,evaluate,until,shot,wait},mode){
 const results=[];
 for(const [label,file] of mode==='settled'?[['baseline',path.join(dir,'baseline.html')],['after',archive]]:[['glass',archive]]){
  await visit(file,'scene=boot&freeze=1&time=12');await evaluate(`document.querySelector('[data-action="skip"]').click()`);
  for(const state of ['archive','detail']){
   if(state==='detail')await evaluate('rhine.detail()');
   await until(`document.querySelector('#stage').dataset.mode==='${state}' && rhine.stats().selected==='X-003' && rhine.stats().selectionPhase==='settled' && ${state==='detail'?'rhine.stats().cameraDetail>.998':'rhine.stats().cameraDetail<.002'} ${label==='baseline'?'':'&& __dali.scene.loaded'}`);
   await wait(1500);const clip=await evaluate(`(()=>{const c=document.querySelector('#three-scene canvas'),s=document.createElement('style');s.id='shade-isolate';s.textContent='body * {visibility:hidden!important} #three-scene canvas{visibility:visible!important} *::before,*::after{visibility:hidden!important}';document.head.append(s);const r=c.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
   if(clip.width!==1600||clip.height!==900)throw Error('Unexpected crop');
   const capture=async()=>Buffer.from((await send('Page.captureScreenshot',{format:'png',clip})).data,'base64');
   let prev=metrics(await capture())[0],delta=Infinity;const start=Date.now();let png,mean,dark,sd;
   while(Date.now()-start<6000){await wait(300);png=await capture();[mean,dark,sd]=metrics(png);delta=Math.abs(mean-prev)/prev;if(delta<.005&&sd>1)break;prev=mean}
   if(delta>=.005||sd<=1)throw Error('Frame did not settle '+state);
   await writeFile(path.join(dir,`settled-${label}-${state}.png`),png);results.push({label,state,dark,mean,delta});console.log(results.at(-1));
   if(label==='after' && state==='archive'){
    await evaluate(`(()=>{const s=__dali.scene;window.__inkProbe=[];s.scene.traverse(o=>{if(o.material?.name==='Ink_Lines'){__inkProbe.push([o,o.visible]);o.visible=false}});if(__inkProbe.length<2)throw Error('Missing wall/model ink');})()`);
    await evaluate('new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))');await wait(300);
    console.log('Archive ink-off diagnostic [mean, dark %, stddev]',metrics(await capture()));
    await evaluate('__inkProbe.forEach(([o,v])=>o.visible=v)');
   }
   await evaluate(`document.querySelector('#shade-isolate').remove()`);await wait(450);
   if(label!=='baseline')await shot((mode==='settled'?'10':'11')+'-'+state);
  }
 }
 if(mode==='glass'){
  const s='__dali.scene';
  const check=await evaluate(`(()=>{let s=__dali.scene;return s.instances.filter(m=>m.material.name.startsWith('Glass_')).map(m=>[m.material.name,m.renderOrder,m.material.opacity,m.material.depthWrite,m.count])})()`);
  if(check.length!==2||!check.every(([n,order,alpha,dw,count])=>order>=5&&!dw&&count>1&&((n==='Glass_Glint'&&alpha===.8)||(n==='Glass_Spark'&&alpha===1))))throw Error('Wall material check '+JSON.stringify(check));
  // Hold the first actually rendered mid-travel frame, not a manually positioned band.
  await evaluate(`(()=>{const s=__dali.scene, original=s.update;s.update=function(...args){if(s.__held)return;original.apply(this,args);if(s.glassSweep.visible&&s.sweepPhase.value>=.38&&s.sweepPhase.value<=.85){s.__held=s.sweepPhase.value}};s.__resume=()=>{delete s.update;delete s.__held};rhine.select(0);rhine.detail()})()`);
  await until(`${s}.__held`);console.log('Captured selection sweep phase',await evaluate(`${s}.__held`));await shot('11-sweep');await evaluate(`${s}.__resume()`);await until(`!${s}.glassSweep.visible`);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await evaluate('rhine.select(2)');await wait(300);
  if(!await evaluate(`${s}.sweepMotion.matches && !${s}.glassSweep.visible && ${s}.glassSweep.parent===${s}.model && !${s}.instances.some(m=>m.material.name==='Glass_Sweep')`))throw Error('Reduced motion or sweep ownership');console.log('Wall, selected-only ownership, completion and reduced-motion checks passed',check);
 }
 await writeFile(path.join(dir,`settled-${mode}.json`),JSON.stringify(results,null,2));
}
