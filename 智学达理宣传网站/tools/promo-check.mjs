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
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq; const timer=setTimeout(()=>reject(Error(`Timeout: ${method}`)),45000);timer.unref();pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});sock.send(JSON.stringify({id,method,params}))});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value};
  const until=async expression=>{const end=Date.now()+20000; do{if(await evaluate(`Boolean(${expression})`))return; await wait(200)}while(Date.now()<end);throw Error(`State timeout: ${expression}`)};
  await send('Runtime.enable'); await send('Log.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
  const visit=async(file,query)=>{const url=pathToFileURL(file);url.search=query;await send('Page.navigate',{url:url.href});await until(`location.href===${JSON.stringify(url.href)} && window.rhine && !document.querySelector('#loading')`)};
  const shot=async(name,supplied)=>{const data=supplied||(await send('Page.captureScreenshot',{format:'png'})).data;await writeFile(path.join(dir,name+'.png'),Buffer.from(data,'base64'));console.log(name+'.png')};
  const url=pathToFileURL(path.join(root,'智学达理宣传网站.html'));
  if(process.argv[2]==='probe'){await send('Page.navigate',{url:url.href});await until(`document.querySelector('#tab-equilibrium')`);await evaluate(`document.querySelector('#tab-equilibrium').click()`);await wait(1800);console.log(await evaluate(`({mount:document.querySelector('#equilibrium-mount')?.innerHTML.slice(0,350),studio:!!document.querySelector('.closing-glow')})`));console.log(JSON.stringify(errors).slice(0,2400))}else if(process.argv[2]==='final'){await (await import('./promo-final-check.mjs')).check({send,evaluate,until,shot,wait,url})}else{throw Error('Use final to run promo acceptance checks')}
  console.log('Browser error count:',errors.length);if(errors.length){console.log(JSON.stringify(errors.slice(0,2)).slice(0,2600));if(process.argv[2]!=='routes')process.exitCode=1;}
  await send('Browser.close').catch(()=>{});
}finally{sock?.close();edge.kill();await wait(600);await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(e=>console.warn(e.message))}
