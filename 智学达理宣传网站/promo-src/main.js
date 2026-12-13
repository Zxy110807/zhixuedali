import {motion,coarse,rendererFor} from './scenes/shared.js';
import {hero} from './scenes/hero.js';
import {companion} from './companion.js';
import {sections} from './scenes/sections.js';
const info=window.promoMetrics={contexts:0,frames:{},calls:0};
function typeMotion(){
 const slot=document.querySelector('.word-slot'),words=['实验模型','函数图像','化学反应','生命过程'];let index=0;
 setInterval(()=>{if(motion.matches){slot.textContent=words[0];return}if(document.hidden||slot.closest('h1').matches(':hover')||slot.getBoundingClientRect().bottom<0)return;index=(index+1)%4;slot.textContent=words[index];slot.animate([{transform:'perspective(400px) rotateX(-72deg)',opacity:.2},{transform:'perspective(400px) rotateX(0)',opacity:1}],{duration:360,easing:'ease-out'});},2400);
 const stats=document.querySelector('.hero-stats');const observer=new IntersectionObserver(entries=>{if(!entries[0].isIntersecting)return;observer.disconnect();if(motion.matches)return;for(const el of stats.querySelectorAll('dd')){const target=el.textContent;const start=performance.now();const timer=setInterval(()=>{const phase=Math.min(1,(performance.now()-start)/750);el.textContent=String(Math.round(Number(target)*(1-(1-phase)**3))).padStart(target.startsWith('0')?target.length:1,'0');if(phase===1)clearInterval(timer)},32);}});observer.observe(stats);
}
function sectionMotion(){
 const reveal=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('split-in');reveal.unobserve(e.target)}}));
 for(const h of document.querySelectorAll('.section-heading h2,.closing-copy h2')){const nodes=[...h.childNodes];h.setAttribute('aria-label',h.textContent);let delay=0;for(const n of nodes){if(n.nodeType!==3)continue; const frag=document.createDocumentFragment();for(const ch of n.textContent){const span=document.createElement('span');span.className='split-letter';span.setAttribute('aria-hidden','true');span.style.setProperty('--delay',`${delay++*28}ms`);span.textContent=ch;frag.append(span)}n.replaceWith(frag)}reveal.observe(h);}
 for(const b of document.querySelectorAll('.button')){b.addEventListener('pointermove',e=>{if(motion.matches||coarse.matches)return;const r=b.getBoundingClientRect();b.style.translate=`${(e.clientX-r.left-r.width/2)*.08}px ${(e.clientY-r.top-r.height/2)*.1}px`});b.addEventListener('pointerleave',()=>b.style.removeProperty('translate'));}
 const strip=document.createElement('div');strip.className='subject-strip';strip.setAttribute('aria-hidden','true');const words='单摆周期　 /　 函数图像　 /　 动态平衡　 /　 血液循环　 /　 平抛运动　 /　 概率分布　 /　 ';for(let i=0;i<2;i++){const span=document.createElement('span');span.textContent=words.repeat(3);strip.append(span)}document.querySelector('#workbench').before(strip);
}
/* 视口同步说明：
   旧实现把一块 fixed 全屏 canvas 裁成 6 个 scissor 视口，每帧用 getBoundingClientRect()
   把画布"追"到元素位置上——主线程永远比合成器滚动晚 1~3 帧，所以滑动时会滞后。
   新实现给每个视图一块自己的 <canvas>，直接嵌在它所属的 div.promo-slot / .hero-art 里，
   由浏览器合成器随文档一起位移，滚动时不再需要重新定位，位置零滞后。 */
async function start(){
 typeMotion();sectionMotion();companion();if(new URLSearchParams(location.search).has('nogl'))return;
 info.stage='hero-loading';
 const heroView=await hero();info.stage='hero-ready';
 const sectionViews=await sections();info.stage='sections-ready';
 const views=[heroView,...sectionViews];
 info.stage='canvases';
 for(const view of views){
   if(!view.el)continue;
   const canvas=document.createElement('canvas');
   canvas.className='promo-canvas';canvas.setAttribute('aria-hidden','true');
   view.el.append(canvas);
   view.gl=rendererFor(canvas);view.w=0;view.h=0;info.contexts++;
 }
 let raf=0,prev=0,lastVisible=false;
 const observe=new IntersectionObserver(entries=>{for(const entry of entries){const view=views.find(v=>v.el===entry.target);if(view)view.visible=entry.isIntersecting}schedule()});
 views.forEach(view=>view.el&&observe.observe(view.el));
 function schedule(){if(!raf&&!document.hidden)raf=requestAnimationFrame(frame)}
 function frame(ms){raf=0;const t=ms/1000,dt=Math.min(.35,t-prev);prev=t;
   const visible=views.filter(v=>v.visible&&v.gl&&(!motion.matches||!v.el.matches('.hero-art')));
   lastVisible=!!visible.length;let calls=0;
   for(const view of visible){
     const r=view.el.getBoundingClientRect();if(r.width<=0||r.height<=0)continue;
     const w=Math.round(r.width),h=Math.round(r.height);
     if(view.w!==w||view.h!==h){view.w=w;view.h=h;view.gl.setSize(w,h,false)}
     view.update(motion.matches?5:t,r);view.gl.render(view.scene,view.camera);
     calls+=view.gl.info.render.calls;view.ready();
     const key=view.el.id||view.el.classList[0];info.frames[key]=(info.frames[key]||0)+1;
   }
   info.calls=calls;info.peak=Math.max(info.peak||0,info.calls);if(!motion.matches)schedule();
 }
 document.querySelector('.arch-shell').addEventListener('click',schedule);addEventListener('resize',schedule);addEventListener('scroll',schedule,{passive:true});motion.addEventListener('change',schedule);document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0}else schedule()});schedule();
}
start().catch(error=>{document.documentElement.dataset.promoFallback=error.message;console.warn('Promo 3D fallback:',error);});
window.addEventListener('pageshow',(e)=>{
  if(!e.persisted)return;
  // Reinitialize companion when page is restored from bfcache (only if it is gone,
  // so window listeners are never duplicated).
  if(!document.getElementById('promo-companion'))companion();
  document.documentElement.dataset.promoRestored=String(Date.now());
});
