// Run the file:// acceptance checks in a dedicated, temporary Edge profile.
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = path.join(root, 'verification');
const profile = await mkdtemp(path.join(dir, 'edge-'));
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1600,900', 'about:blank'], {stdio:'ignore'});
const errors = [];
let sock;
try {
  let port;
  for(let i=0;i<120&&!port;i++) {try {port=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]} catch {await wait(250)}}
  const pages=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  sock=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,no)=>{sock.onopen=ok;sock.onerror=no});
  let seq=0; const pending=new Map();
  sock.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}else if(m.method==='Runtime.exceptionThrown'||(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')||(m.method==='Log.entryAdded'&&m.params.entry.level==='error'))errors.push(m.params)};
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq; const timer=setTimeout(()=>reject(Error(`Timeout: ${method}`)),45000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});sock.send(JSON.stringify({id,method,params}))});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value};
  const until=async expression=>{const end=Date.now()+90000; do{if(await evaluate(expression))return; await wait(200)}while(Date.now()<end);throw Error(`State timeout: ${expression}`)};
  await send('Runtime.enable'); await send('Log.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
  const visit=async(file,query)=>{const url=pathToFileURL(file);url.search=query;await send('Page.navigate',{url:url.href});await until(`location.href===${JSON.stringify(url.href)} && window.rhine && !document.querySelector('#loading')`)};
  const shot=async name=>{const {data}=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(dir,name+'.png'),Buffer.from(data,'base64'));console.log(name+'.png')};
  const archive=path.join(root,'学科档案馆.html');
  if(process.argv[2]==='static'){await (await import('./static-check.mjs')).check({visit,archive,dir,evaluate,until})}else if(process.argv[2]==='flicker'){await (await import('./flicker-check.mjs')).check({visit,archive,dir,evaluate,until,wait})}else if(['settled','glass'].includes(process.argv[2])){await (await import('./settled-check.mjs')).check({visit,archive,dir,send,evaluate,until,shot,wait},process.argv[2])}else if(['window','final'].includes(process.argv[2])){await (await import('./ui-check.mjs')).check({visit,archive,send,evaluate,until,shot,wait},process.argv[2])}else if(process.argv[2]==='routes'){
    const routes=JSON.parse(await readFile(path.join(root,'lab-embed/shared/catalog.json'),'utf8'));
    const pass=[],fail=[];const url=pathToFileURL(path.join(root,'智学达理-实验舱.html'));
    for(const {kind,id} of routes){url.hash=`/${kind}/${id}`;let start=errors.length;await send('Page.navigate',{url:url.href});let ok=false;
      for(let i=0;i<40;i++){try{ok=await evaluate(`document.documentElement.dataset.ready===${JSON.stringify(id)} && !!document.querySelector('#root h1,#root h2,#root svg,#root canvas')`)}catch{}if(ok)break;await wait(100)}
      await wait(100);(ok&&!errors.slice(start).some(e=>e.exceptionDetails)?pass:fail).push(id);
    }
    console.log({pass,fail});await writeFile(path.join(dir,'routes.json'),JSON.stringify({pass,fail,errors},null,2));if(fail.length)process.exitCode=1;
  }else if(process.argv[2]==='baseline'){
    for(const [file,name] of [[path.join(dir,'baseline.html'),'01-original'],[archive,'01-hook']]){await visit(file,'scene=boot&freeze=1&time=12');await shot(name)}
    const check=await evaluate('({app:!!window.__dali.app,boot:!!__dali.boot,scene:!!__dali.scene.scene,records:__dali.records.length})');console.log(check);if(!check.app||!check.boot||!check.scene||check.records!==63)throw Error('Hook check failed');
  }else{
    await visit(path.join(dir,'baseline.html'),'scene=detail');await until('rhine.stats().cameraDetail>.995');await shot('01-original-detail');
    await visit(archive,'scene=archive');await wait(1800);await shot('03-archive');
    await evaluate('rhine.detail()');await until(`__dali.state==='detail' && __dali.scene.detailVisibility>.99 && rhine.stats().cameraDetail>.995`);await shot('03-detail');
    console.log(await evaluate('({stats:rhine.stats(),instances:__dali.scene.instances.map(i=>[i.material.name,i.count])})'));
    for(const i of await evaluate('[0,2,__dali.records.findIndex(r=>r.plainTitle==="配制一定物质的量浓度的溶液")]')){
      if(i<0)throw Error('Missing label fixture');await evaluate(`rhine.select(${i})`);await until(`rhine.stats().selected===__dali.records[${i}].id && rhine.stats().selectionPhase==='settled'`);await evaluate('rhine.detail()');await until(`__dali.state==='detail' && rhine.stats().cameraDetail>.995`);console.log(await evaluate(`__dali.records[${i}].plainTitle`));await shot('04-selected-'+(i+1));
      const data=await evaluate('__dali.scene.labelCanvas.toDataURL().split(",")[1]');await writeFile(path.join(dir,`04-label-${i+1}.png`),Buffer.from(data,'base64'));
    }
  }
  console.log('Browser error count:',errors.length);if(errors.length){console.log(JSON.stringify(errors.slice(0,2)).slice(0,2600));if(process.argv[2]!=='routes')process.exitCode=1;}
  await send('Browser.close').catch(()=>{});
}finally{sock?.close();edge.kill();await wait(600);await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(e=>console.warn(e.message))}
