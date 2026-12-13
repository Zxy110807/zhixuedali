import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
const root='D:/浦客松/智学达理宣传网站',dir=path.join(root,'verification');
const profile=await mkdtemp(path.join(dir,'shade-edge-'));
const edge=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--window-size=1600,900','about:blank'],{stdio:'ignore'});
let sock;const errors=[];
try{
 let port;for(let i=0;i<120&&!port;i++){try{port=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{await wait(250)}}
 const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();sock=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,no)=>{sock.onopen=ok;sock.onerror=no});
 let seq=0;const pending=new Map();sock.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}else if(m.method==='Runtime.exceptionThrown'||(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error'))errors.push(m.params)};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>reject(Error('CDP timeout '+method)),45000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});sock.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 const until=async expression=>{for(let i=0;i<450;i++){if(await ev(expression))return;await wait(200)}throw Error('timeout '+expression)};
 const frames=async()=>ev('new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))');
 await send('Runtime.enable');await send('Log.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
 const visit=async(file,query)=>{const u=pathToFileURL(file);u.search=query;await send('Page.navigate',{url:u.href});await until(`location.href===${JSON.stringify(u.href)}&&window.rhine&&!document.querySelector('#loading')`)};
 const hide=`(()=>{const c=document.querySelector('#three-scene canvas');for(const s of ['#archive-ui','.brand','.system-nav','.powered','.system-footer','#inspection-marks','#inspection-text','.scene-atmosphere','.cel-modal','.cabin-backdrop','.scanlines','.halftone','.paper-grain','.target-cursor','.click-spark'])document.querySelectorAll(s).forEach(e=>{if(!e.contains(c))e.style.setProperty('display','none','important')});return c.getBoundingClientRect().toJSON()})()`;
 const crop=async name=>{const rect=await ev(`document.querySelector('#three-scene canvas').getBoundingClientRect().toJSON()`);const r=await send('Page.captureScreenshot',{format:'png',clip:{x:rect.x,y:rect.y,width:rect.width,height:rect.height,scale:1}});await writeFile(path.join(dir,name+'.png'),Buffer.from(r.data,'base64'));console.log(name+'.png',JSON.stringify(rect))};
 const rows=[];
 for(const [file,variant] of [[path.join(dir,'baseline.html'),'baseline'],[path.join(root,'学科档案馆.html'),'current']])for(const state of ['archive','detail']){
  await visit(file,state==='archive'?'scene=archive':'scene=detail');
  if(variant==='current')await until(`__dali.scene.loaded===true&&__dali.state===${JSON.stringify(state)}`);
  else if(state==='detail')await until('rhine.stats().cameraDetail>.995');else await wait(1400);
  console.log('state',variant,state,await ev(`({state:window.__dali?.state,loaded:window.__dali?.scene?.loaded,canvasData:(document.querySelector('#three-scene canvas')?.toDataURL()||'').length,parent:(()=>{let c=document.querySelector('#three-scene canvas'),a=[];while(c){a.push([c.tagName,c.id,c.className,getComputedStyle(c).display,getComputedStyle(c).visibility,c.getBoundingClientRect().toJSON()]);c=c.parentElement}return a})(),body:getComputedStyle(document.body).backgroundColor})`));
  await ev(hide);await frames();
  const clipName=`shade-${variant}-${state}-all`;await crop(clipName);rows.push({variant,state,image:clipName});
  if(variant!=='current')continue;
  const toggles=[['no-Ink_Outline','Ink_Outline'],['no-Ink_Lines','Ink_Lines'],['no-AO','AO'],['no-shadow','SHADOW']];
  for(const [label,target] of toggles){
   const exp=target==='AO'?`(()=>{let a=__dali.scene.ao;window.__shadeSaved={ao:a.enabled};a.enabled=false;return true})()`:
    target==='SHADOW'?`(()=>{let s=__dali.scene;window.__shadeSaved={shadow:s.renderer.shadowMap.enabled,casters:[]};s.renderer.shadowMap.enabled=false;s.scene.traverse(o=>{if(o.material){for(const m of(Array.isArray(o.material)?o.material:[o.material]))m.needsUpdate=true}});return true})()`:
    `(()=>{const root=__dali.scene.scene, names=new Set([${JSON.stringify(target)}]), saved=[];root.traverse(o=>{const mats=o.material?(Array.isArray(o.material)?o.material:[o.material]):[];if(mats.some(m=>names.has(m.name.replace(/\\.\\d+$/,'')))){saved.push([o,o.visible]);o.visible=false}});window.__shadeSaved={objects:saved};return saved.length})()`;
   const count=await ev(exp);if(!count)console.log('toggle matched 0',label);await frames();await crop(`shade-current-${state}-${label}`);
   await ev(target==='AO'?`__dali.scene.ao.enabled=window.__shadeSaved.ao`:
    target==='SHADOW'?`(()=>{const s=__dali.scene;s.renderer.shadowMap.enabled=window.__shadeSaved.shadow;s.scene.traverse(o=>{if(o.material){for(const m of(Array.isArray(o.material)?o.material:[o.material]))m.needsUpdate=true}})})()`:
    `window.__shadeSaved.objects.forEach(([o,v])=>o.visible=v)`);await frames();
  }
 }
 await writeFile(path.join(dir,'shade-images.json'),JSON.stringify(rows,null,2));console.log('browser errors',errors.length);if(errors.length)console.log(JSON.stringify(errors.slice(0,3)).slice(0,1500));
}finally{sock?.close();edge.kill();await wait(500);await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(()=>{})}
