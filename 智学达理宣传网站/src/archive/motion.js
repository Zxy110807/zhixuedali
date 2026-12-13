(() => {
  const stage = document.querySelector('#stage');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || stage.classList.contains('reduce-motion');
  const fine = matchMedia('(hover:hover) and (pointer:fine)');
  function viewport(){stage.style.setProperty('--mobile-width',innerWidth);stage.style.setProperty('--mobile-scale',innerWidth/720)}
  viewport();window.addEventListener('resize',viewport);
  new MutationObserver(()=>{if(innerWidth<760)window.__dali?.scene?.resize()}).observe(stage,{attributes:true,attributeFilter:['data-mode']});
  const title = document.querySelector('#column-name');
  const slot = document.querySelector('.brand div');
  slot.innerHTML='智学达理 · <b class="subject-slot"></b> 档案馆';
  const word=slot.firstElementChild;
  function syncSubject(){
    const text=title.textContent;if(word.textContent===text)return;
    word.textContent=text;
    if(!reduced())word.animate([{transform:'translateY(5px) rotateX(75deg)'},{transform:'none'}],{duration:280});
    if(title.children.length===0){title.replaceChildren(...Array.from(text,(char,i)=>{const span=document.createElement('span');span.textContent=char;if(!reduced())span.animate([{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],{duration:250,delay:65*i});return span}))}
  }
  new MutationObserver(syncSubject).observe(title,{childList:true});syncSubject();
  const cursor=document.createElement('i');cursor.className='target-cursor';cursor.setAttribute('aria-hidden','true');document.body.append(cursor);
  const wipe=document.createElement('div');wipe.className='read-wipe';wipe.innerHTML='<b>READ!</b>';wipe.setAttribute('aria-hidden','true');document.body.append(wipe);
  const next=document.querySelector('[data-action="open"]');let opening=false;
  document.addEventListener('click',e=>{if(e.target.closest('[data-action="open"]') && !reduced() && !opening){e.preventDefault();e.stopImmediatePropagation();opening=true;wipe.classList.add('play');setTimeout(()=>{next.click();opening=false},175);setTimeout(()=>wipe.classList.remove('play'),410)}},true);
  const interactive='a[href],button:not(:disabled),input,select';
  let target=null;
  document.addEventListener('pointermove',e=>{
    const el=e.target.closest?.(interactive);if(target!==el){target?.style.removeProperty('translate');target=el}
    if(!el||!fine.matches||reduced()||document.querySelector('dialog[open]')){cursor.hidden=true;return}
    const r=el.getBoundingClientRect();cursor.hidden=false;
    Object.assign(cursor.style,{left:r.left-5+'px',top:r.top-5+'px',width:r.width+10+'px',height:r.height+10+'px'});
    if(el.matches('.read-file,[data-action="launch"]'))el.style.translate=`${(e.clientX-r.left-r.width/2)*.045}px ${(e.clientY-r.top-r.height/2)*.08}px`;
    if(el.matches('.result-row')){el.style.setProperty('--spot',100*(e.clientX-r.left)/r.width+'%')}
  });
  document.addEventListener('pointerleave',()=>cursor.hidden=true);cursor.hidden=true;
  window.addEventListener('click',e=>{if(reduced()||!e.detail||!fine.matches)return;for(let i=0;i<7;i++){const spark=document.createElement('i');spark.className='click-spark';document.body.append(spark);spark.style.left=e.clientX+'px';spark.style.top=e.clientY+'px';const angle=i*360/7;spark.animate([{transform:`rotate(${angle}deg) translateX(4px)`},{transform:`rotate(${angle}deg) translateX(27px) scaleX(.3)`,opacity:0}],{duration:260}).onfinish=()=>spark.remove()}},true);
  const results=document.querySelector('#modal-root');new MutationObserver(()=>{results.querySelectorAll('.result-row').forEach((row,i)=>row.style.setProperty('--delay',Math.min(i,8)*24+'ms'))}).observe(results,{childList:true,subtree:true});
  const id=document.querySelector('#object-id');let countTimer;
  new MutationObserver(()=>{if(!reduced()&&id.textContent!==id.dataset.num){const value=Number(id.textContent.slice(3));id.dataset.num=id.textContent;clearInterval(countTimer);id.dataset.roll='NO.000';id.classList.add('rolling');let tick=0;countTimer=setInterval(()=>{id.dataset.roll='NO.'+String(Math.round(value*++tick/7)).padStart(3,'0');if(tick===7){clearInterval(countTimer);id.classList.remove('rolling')}},30)}}).observe(id,{childList:true});
  const code=document.querySelector('.file-title');let codeTimer;
  new MutationObserver(()=>{if(reduced())return;clearInterval(codeTimer);let tick=0;code.classList.add('decoding');codeTimer=setInterval(()=>{code.dataset.roll='FILE NUMBER: X-'+String(Math.floor(Math.random()*1000)).padStart(3,'0');if(++tick===5){clearInterval(codeTimer);code.classList.remove('decoding')}},28)}).observe(document.querySelector('#selected-title'),{subtree:true,childList:true,characterData:true});
  document.querySelector('.system-footer').insertAdjacentHTML('afterbegin','<b class="build-meta">BUILD 2026.12.11 · 63 FILES · CEL v2</b>');
  document.body.insertAdjacentHTML('beforeend','<svg width="0" height="0" aria-hidden="true"><filter id="line-boil"><feTurbulence type="fractalNoise" baseFrequency=".07" numOctaves="2" result="noise"/><feDisplacementMap in="SourceGraphic" in2="noise" scale="1.6"/></filter></svg>');
})();
