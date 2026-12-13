// Executed by the project's CDP harness. Sample the just-rendered WebGL canvas
// in rAF, not the HTML overlays. No frozen time, camera overrides or suspended loop.
import path from 'node:path';
import {writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
export async function check({visit,archive,dir,evaluate,until,wait}){
 const rows=[];
 for(const [build,file] of [['previous',path.join(dir,'prev-学科档案馆.html')],['new',archive]]){
  const hash=createHash('sha256').update(await readFile(file)).digest('hex');
  await visit(file,'scene=archive');
  await until(`__dali.scene.loaded && __dali.state==='archive' && rhine.stats().selectionPhase==='settled'`);
  // Let boot/quality transitions and shader compilation finish in both builds.
  await until(`__dali.scene.idleGain>.98 && __dali.scene.reveal>.999`);
  for(const state of ['archive','detail']){
   if(state==='detail'){
    await evaluate('rhine.detail()');await until(`__dali.state==='detail' && rhine.stats().cameraDetail>.998`);
   }
   const metric=await evaluate(`(async()=>{
    const scene=__dali.scene,src=scene.renderer.domElement,c=document.createElement('canvas');
    c.width=1600;c.height=900;const ctx=c.getContext('2d',{willReadFrequently:true});
    const n=c.width*c.height, ever=new Uint8Array(n),prev=new Uint8Array(n);let flips=0;
    const times=[],inks=[],phases=[];
    return await new Promise((resolve,reject)=>{
     let start;
     function frame(now){try{
      if(start===undefined){start=now;${state==='detail'?'rhine.select(0);rhine.detail();':''}}
      if(now-start+1>=times.length*80 && (!times.length||now-start-times.at(-1)>=48)){
       ctx.drawImage(src,0,0,1600,900);const p=ctx.getImageData(0,0,1600,900).data;
       let count=0;for(let j=0,k=0;j<n;j++,k+=4){const ink=(.2126*p[k]+.7152*p[k+1]+.0722*p[k+2])<70?1:0;
        count+=ink;if(times.length)flips+=ink^prev[j];prev[j]=ink;ever[j]|=ink;}
       if(!count||count>n*.95)throw Error('Invalid rendered canvas: '+count);
       times.push(Math.round(now-start));inks.push(count);phases.push(rhine.stats().selectionPhase);
       if(times.length===12){const union=ever.reduce((a,b)=>a+b,0);resolve({flips,union,index:flips/(11*union),times,inks,phases});return;}
      }requestAnimationFrame(frame);
     }catch(e){reject(e)}}requestAnimationFrame(frame);
    });})()`);
   rows.push({build,state,hash,...metric});console.log(build,state,JSON.stringify(metric));
  }
 }
 const ratios=Object.fromEntries(['archive','detail'].map(s=>[s,rows.find(r=>r.build==='new'&&r.state===s).index/rows.find(r=>r.build==='previous'&&r.state===s).index]));
 const report=['# Ink-toggle measurement','','1600 × 900 canvas; 12 live frames per sequence at 80 ms target intervals. BT.709 luma < 70. Index = toggles / (11 × number of pixels ever ink). Detail starts a selection from X-003 to X-001. Lower is better.','','| Build | Sequence | Toggles | Ever ink | Index | Frame timestamps (ms) |','|---|---|---:|---:|---:|---|',...rows.map(r=>`| ${r.build} | ${r.state} | ${r.flips} | ${r.union} | ${r.index.toFixed(6)} | ${r.times.join(', ')} |`),'',...Object.entries(ratios).map(([s,r])=>`${s}: ${(100*r).toFixed(2)}% of previous (target ≤40%).`)].join('\n');
 await writeFile(path.join(dir,'flicker-metrics.md'),report+'\n');await writeFile(path.join(dir,'flicker-frames.json'),JSON.stringify({rows,ratios},null,2));console.log('Ratios:',ratios);
}
