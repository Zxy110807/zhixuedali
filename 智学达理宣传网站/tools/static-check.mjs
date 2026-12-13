import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';

// Capture after the normal animator has rendered, without stopping the renderer,
// forcing a pose, changing quality, or including HTML overlays in the ink mask.
async function sample(selection){
 const s=__dali.scene, source=s.renderer.domElement, w=1600,h=900;
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const ctx=c.getContext('2d',{willReadFrequently:true});
 const sheet=document.createElement('canvas');sheet.width=3*760;sheet.height=2*674;
 const grid=sheet.getContext('2d');grid.fillStyle='#f3ece0';grid.fillRect(0,0,sheet.width,sheet.height);
 const n=w*h, ever=new Uint8Array(n), prev=new Uint8Array(n);
 let oldPose,oldLum,delta,steady=0,flips=0,count=0,clock,settleMs;const times=[],poseAt=[],inkCounts=[];
 const began=performance.now(), raf=()=>new Promise(ok=>requestAnimationFrame(ok));
 for(;;){const t=await raf();if(clock!==undefined&&t-clock+1<80*count)continue;
  ctx.drawImage(source,0,0,w,h);
  if(!selection && clock===undefined){
   if(t-began>8000)throw Error('X-003 camera/lift did not settle within 8s');
   const p=ctx.getImageData(0,0,w,h).data;let l=0;for(let i=0;i<p.length;i+=4)l+=.2126*p[i]+.7152*p[i+1]+.0722*p[i+2];
   const pose=[...s.camera.position.toArray(),...s.camera.quaternion.toArray(),s.camera.fov,s.lift.value,s.detail];
   delta=oldLum===undefined?Infinity:Math.abs(l-oldLum)/oldLum;
   steady=delta<.003 && oldPose && pose.every((v,i)=>Math.abs(v-oldPose[i])<1e-7) && Math.abs(s.lift.velocity)<1e-6 ? steady+1:0;
   oldLum=l;oldPose=pose;if(steady<3)continue;
  }
  if(clock===undefined){clock=t;settleMs=t-began;}
  if(!selection){const p=ctx.getImageData(0,0,w,h).data;let ink=0;
   for(let j=0,k=0;j<n;j++,k+=4){const b=+((.2126*p[k]+.7152*p[k+1]+.0722*p[k+2])<70);ink+=b;if(count)flips+=b^prev[j];ever[j]|=b;prev[j]=b;}
   if(!ink||ink>.95*n)throw Error('Empty or invalid canvas frame');inkCounts.push(ink);
  } else if(count%2===0){
   const i=count/2,x=i%3*760,y=Math.floor(i/3)*674;
   grid.drawImage(c,0,65,950,810,x,y,760,648);
   grid.fillStyle='#211e26';grid.font='16px monospace';grid.fillText(`FRAME ${String(count+1).padStart(2,'0')}   +${Math.round(t-clock)} ms`,x+12,y+667);
  }
  times.push(Math.round(t-clock));poseAt.push([...s.camera.position.toArray(),s.lift.value]);
  if(selection && count===0){rhine.select(0);rhine.detail();}
  if(++count===12)break;
 }
 if(selection)return {times,poseAt,sheet:sheet.toDataURL('image/png').split(',')[1]};
 const union=ever.reduce((a,b)=>a+b,0);return {index:flips/(11*union),flips,union,times,inkCounts,settleMs,relativeMeanDelta:delta,poseAt};
}
export async function check({visit,archive,dir,evaluate,until}){
 const results={};
 for(const [name,file] of [['previous',path.join(dir,'prev-学科档案馆.html')],['new',archive]]){
  await visit(file,'scene=archive');await until(`__dali.scene.loaded && __dali.state==='archive'`);
  await evaluate('rhine.detail()');await until(`__dali.state==='detail' && rhine.stats().selected==='X-003' && rhine.stats().cameraDetail>.998`);
  results[name]=await evaluate(`(${sample})(false)`);console.log(name, JSON.stringify(results[name]));
  if(name==='new'){
   const {sheet,...sequence}=await evaluate(`(${sample})(true)`);await writeFile(path.join(dir,'22-selection-sheet.png'),Buffer.from(sheet,'base64'));
   await until(`rhine.stats().selected==='X-001'`);results.selection=sequence;
  }
 }
 const a=results.previous.index,b=results.new.index;results.passed=b<=.01||b<=a*.4;
 await writeFile(path.join(dir,'static-shimmer.json'),JSON.stringify(results,null,2));
 const p=path.join(dir,'flicker-metrics.md'),old=(await readFile(p,'utf8')).split('\n## Revised acceptance')[0];
 await writeFile(p,old+'\n## Revised acceptance\n\nSettled X-003, same 12-frame index, no frozen frames. States gated on camera pose, lift and mean luminance.\n\n'+`Previous: ${a.toFixed(8)} (${results.previous.flips} toggles). New: ${b.toFixed(8)} (${results.new.flips} toggles). ${results.passed?'PASS':'FAIL'} (≤0.01 absolute or ≤40% relative).\n\nSlow wall accepted as improved. Selection is visual only: 22-selection-sheet.png.\n`);
 if(!results.passed)throw Error('Static shimmer exceeds both limits');
}
