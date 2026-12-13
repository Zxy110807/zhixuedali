export async function check({visit,archive,send,evaluate,until,shot,wait},mode){
 const click=sel=>evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
 for(const [width,height] of mode==='final'?[[1600,900],[390,844]]:[[1600,900]]){
  const name=mode==='final'?`08-${width}`:'06';
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await visit(archive,'scene=boot&freeze=1&time=12');await shot(name+'-boot');
  await click('[data-action="skip"]');await until(`__dali.state==='archive'`);await wait(700);await shot(name+'-archive');
  await click('[data-action="search"]');await wait(350);await shot(name+'-index');await click('[data-action="close-modal"]');
  await click('[data-action="open"]');await until(`__dali.state==='detail'&&rhine.stats().cameraDetail>.998`);await shot(name+'-detail-model');
  const url=await evaluate('location.href');
  await evaluate(`window.addEventListener('message',e=>window.lastCabinMessage=[e.origin,e.data,location.origin])`);await click('[data-action="launch"]');await shot(name+'-cabin-loading');await wait(450);console.log(await evaluate(`({open:document.querySelector('dialog').open,state:document.querySelector('dialog').dataset.state,msg:window.lastCabinMessage,src:document.querySelector('iframe')?.src})`));await until(`document.querySelector('dialog').dataset.state==='ready'`);await wait(450);
  const child=(await send('Page.getFrameTree')).frameTree.childFrames?.find(f=>decodeURI(f.frame.url).includes('智学达理-实验舱.html'));
  if(!child)throw Error('Experiment frame missing');
  const {executionContextId}=await send('Page.createIsolatedWorld',{frameId:child.frame.id,worldName:'experiment-ui-check'});
  const inFrame=async expression=>(await send('Runtime.evaluate',{expression,contextId:executionContextId,returnByValue:true})).result.value;
  if(!await inFrame("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='暂停');if(!b)return false;b.click();return true})()"))throw Error('Pause control missing');
  await wait(120);if(!await inFrame("[...document.querySelectorAll('button')].some(b=>b.textContent==='继续')"))throw Error('Experiment did not pause');
  await shot(name+'-cabin');
  const rect=()=>evaluate(`document.querySelector('dialog').getBoundingClientRect().toJSON()`);
  let r=await rect();if(width>760){let x=r.x+80,y=r.y+20;
   for(const [type,dx,dy] of [['mousePressed',0,0],['mouseMoved',48,22],['mouseReleased',48,22]])await send('Input.dispatchMouseEvent',{type,x:x+dx,y:y+dy,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
   if(Math.abs((await rect()).x-r.x)<30)throw Error('Cabin drag failed');
   await click('[data-max]');if((await rect()).width!==width)throw Error('Maximize failed');await click('[data-max]');
  }else if(r.width!==width||r.height!==height)throw Error('Mobile cabin size');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',windowsVirtualKeyCode:27});await until(`!document.querySelector('dialog').open && !document.documentElement.classList.contains('cabin-open')`);
  if(await evaluate('location.href')!==url||!await evaluate(`document.activeElement.dataset.action==='launch'&&__dali.state==='detail'`))throw Error('Return to detail failed');
  await evaluate('rhine.select(0)');await wait(800);await click('[data-action="open"]');await until(`rhine.stats().cameraDetail>.998 && __dali.state==='detail'`);await shot(name+'-detail-lab');
  if(!await evaluate('document.documentElement.scrollWidth<=innerWidth'))throw Error('Horizontal overflow');
  console.log(`${width}x${height}: launch, ready, bounds, close, focus, URL and overflow checks passed`);
 }
}
