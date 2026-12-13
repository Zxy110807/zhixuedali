import {motion, coarse} from './scenes/shared.js';

const targetSelector = '.button,.text-link,.masthead nav a,.header-platform,.demo-tabs button,.bench-shell,.hero-stats div,.section-heading h2,.archive-portal .portal-enter,#learning .learning-card,#architecture [data-arch-route],#architecture .arch-node,.closing-index > div,.footer .brand';
const textSelector = 'p,h1,h2,h3,a,button,li,dt,dd,label,span';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (point, rect) => Math.hypot(Math.max(rect.left-point.x, 0, point.x-rect.right), Math.max(rect.top-point.y, 0, point.y-rect.bottom));
const intersection = (a, b) => Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left)) * Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));

export function companion() {
  const el = document.createElement('div');
  el.id = 'promo-companion';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<svg viewBox="0 0 44 40" overflow="visible">
    <ellipse cx="22" cy="38" rx="15" ry="2" fill="#17151c"/>
    <g class="companion-actor" stroke="#17151c" stroke-width="3" stroke-linejoin="round">
      <g class="companion-body"><path class="companion-silhouette" d="M1.5 23C1.5 8 9 1.5 22 1.5S42.5 8 42.5 23C42.5 32 35 36.5 22 36.5S1.5 32 1.5 23Z" fill="#fffaf0"/><path d="M4 26l7 2" stroke="#ff7554"/><path d="M34 27l6-2" stroke="#648de8"/></g>
      <g class="companion-feet" fill="#fffaf0"><path d="M12 34v4.5h7V35M26 35v3.5h7V34"/></g>
      <g class="companion-antenna"><path d="M22 7q-5-6 2-4" fill="none"/><circle cx="27" cy="3" r="2" fill="#ffe05a"/></g>
      <g class="companion-eyes" fill="#17151c" stroke="none"><circle cx="17" cy="22" r="2"/><circle cx="28" cy="22" r="2"/></g>
      <g class="companion-closed" fill="none" stroke-width="2"><path d="M14 23h6m5 0h6"/></g>
      <ellipse cx="12" cy="26" rx="2.5" ry="1.2" fill="#ffb4a2" stroke="none"/>
    </g>
    <text class="companion-z" x="37" y="6" fill="#ffe05a" stroke="#17151c" stroke-width=".5" font-size="12" font-family="monospace">z</text>
    <g class="companion-sparks" fill="#17151c" stroke="#ffe05a" stroke-width=".7">${Array.from({length:5},(_,i)=>`<path style="--spark:${i}" d="M0-4 1-1 4 0 1 1 0 4-1 1-4 0-1-1Z"/>`).join('')}</g>
  </svg>`;
  document.body.append(el);
  const pointer = {x:0,y:0};
  let targets=[], texts=[], dirty=true, inside=false, current=null, seat=null, hop=null;
  let position={x:0,y:0}, lastMove=0, nextChoice=0, scrollUntil=0, choicePending=false;
  let blinkAt=performance.now()+3200, blinkUntil=0, jumpAt=-1000, raf=0;
  const visible = node => node.checkVisibility({opacityProperty:true, visibilityProperty:true});
  const refresh = () => {
    targets = [...document.querySelectorAll(targetSelector)].filter(visible).map(node=>({node,rect:node.getBoundingClientRect()})).filter(({rect:r})=>r.width&&r.height&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight);
    texts = [...document.querySelectorAll(textSelector)].filter(node=>!el.contains(node)&&node.textContent.trim()&&visible(node)).map(node=>({node,rect:node.getBoundingClientRect()})).filter(({rect:r})=>r.width&&r.height&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight);
    dirty=false;
  };
  const pointFor = (r, selected) => {
    if(selected.edge==='bottom') return {x:r.left+selected.offset,y:r.bottom,angle:180};
    if(selected.edge==='right') return {x:r.right,y:r.top+selected.offset,angle:90};
    if(selected.edge==='left') return {x:r.left,y:r.top+selected.offset,angle:-90};
    return {x:r.left+selected.offset,y:r.top,angle:0};
  };
  const bodyBox = p => p.angle===-90 ? {left:p.x-40,right:p.x,top:p.y-22,bottom:p.y+22} : p.angle===90 ? {left:p.x,right:p.x+40,top:p.y-22,bottom:p.y+22} : p.angle===180 ? {left:p.x-22,right:p.x+22,top:p.y,bottom:p.y+40} : {left:p.x-22,right:p.x+22,top:p.y-40,bottom:p.y};
  const candidatesFor = target => {
    const r=target.rect;
    const top={edge:r.top<70?'bottom':'top',offset:clamp(pointer.x-r.left,16,Math.max(16,r.width-16))};
    const right={edge:'right',offset:clamp(pointer.y-r.top,16,Math.max(16,r.height-16))};
    const left={edge:'left',offset:right.offset};
    return [top,right,left].map(candidate=>{
      const point=pointFor(r,candidate), box=bodyBox(point);
      const area=texts.filter(({node})=>node!==target.node&&!node.contains(target.node)&&!target.node.contains(node)).reduce((sum,{rect})=>sum+intersection(box,rect),0);
      const outside=Math.max(0,-box.left)+Math.max(0,box.right-innerWidth)+Math.max(0,-box.top)+Math.max(0,box.bottom-innerHeight);
      return {...candidate,area,point,outside};
    });
  };
  const choose = now => {
    if(dirty) refresh();
    const stage=document.elementFromPoint(pointer.x,pointer.y)?.closest('.demo-stage,.demo-visual,input[type="range"],[role="slider"]');
    const options=stage ? targets.filter(t=>t.node.matches('.bench-shell,.demo-tabs button')) : targets;
    const nearby=options.map(target=>({...target,distance:distance(pointer,target.rect)})).filter(t=>t.distance<=260).sort((a,b)=>a.distance-b.distance||a.rect.width*a.rect.height-b.rect.width*b.rect.height);
    const next=nearby[0];
    if(!next)return;
    const active=targets.find(t=>t.node===current);
    if(active&&next.node!==current&&next.distance+40>=distance(pointer,active.rect))return;
    if(next.node===current)return;
    const candidates=candidatesFor(next);
    seat=candidates.find(c=>c.area===0&&c.outside===0)||candidates.sort((a,b)=>a.area-b.area||a.outside-b.outside)[0];
    const end=seat.point;
    const start=current ? {...position} : {x:end.x,y:-45};
    const length=Math.hypot(end.x-start.x,end.y-start.y);
    const apex=clamp(40+length*.25,40,90);
    hop={start,started:now,duration:clamp(380+length*.18,380,560),apex,samples:[]};
    current=next.node;
    el.dataset.target=current.id||current.className||current.textContent.trim();
    el.dataset.edge=seat.edge;
    window.promoCompanion.candidates=candidates.map(({edge,area,outside})=>({edge,area,outside}));
    window.promoCompanion.hop=hop;
  };
  const invalidate = () => {dirty=true; schedule();};
  function schedule(){if(!raf)raf=requestAnimationFrame(frame);}
  function frame(now){
    raf=0;
    el.hidden=motion.matches||coarse.matches;
    el.style.opacity=inside&&!el.hidden?'1':'0';
    if(el.hidden)return;
    if(dirty)refresh();
    if(inside&&choicePending&&now>=scrollUntil&&now>=nextChoice&&!hop){
      choicePending=false;choose(now);nextChoice=now+100;
    }
    if(current&&seat){
      const end=pointFor(current.getBoundingClientRect(),seat);
      let progress=1;
      if(hop){
        progress=clamp((now-hop.started)/hop.duration,0,1);
        const arc=4*progress*(1-progress);
        const heightDifference=Math.abs(end.y-hop.start.y);
        // This amplitude puts the quadratic vertex exactly h above the higher endpoint.
        const amplitude=(heightDifference+2*hop.apex+2*Math.sqrt(hop.apex*(heightDifference+hop.apex)))/4;
        position={x:hop.start.x+(end.x-hop.start.x)*progress,y:hop.start.y+(end.y-hop.start.y)*progress-amplitude*arc};
        hop.apexY=Math.min(hop.start.y,end.y)-hop.apex;
        hop.samples.push({x:position.x,y:position.y,p:progress,end:{x:end.x,y:end.y}});
        if(progress===1){window.promoCompanion.lastHop=hop;hop=null;}
      }else position={x:end.x,y:end.y};
      const age=now-jumpAt, jump=age<440?Math.sin(Math.PI*age/440)*12:0;
      const sleep=now-lastMove>6000;
      if(now>blinkAt){blinkUntil=now+130;blinkAt=now+2500+Math.random()*2500;}
      el.dataset.state=hop?'hop':sleep?'sleep':'perched';
      el.classList.toggle('is-sleeping',sleep);
      el.classList.toggle('is-blinking',now<blinkUntil);
      el.classList.toggle('is-hopping',!!hop);
      el.classList.toggle('is-jumping',age<440);
      // 导航栏（.masthead）是 sticky 的：站在上面时要跟着它固定，不能随文档滚走；
      // 站到正文上时改用页面坐标，并且层级压到导航栏之下，滚动时会从导航栏底下穿过。
      const onMasthead=!!current.closest('.masthead');
      el.dataset.layer=onMasthead?'masthead':'page';
      const pointX=onMasthead?position.x:position.x+scrollX;
      const pointY=onMasthead?position.y:position.y+scrollY;
      el.style.transform=`translate3d(${pointX-22}px,${pointY-40-jump}px,0) rotate(${end.angle}deg)`;
      const squash=hop ? 1+.13*Math.cos(progress*Math.PI*2) : 1;
      el.style.setProperty('--squash',squash);
      el.style.setProperty('--look-x',`${clamp((pointer.x-position.x)*.018,-2,2)}px`);
      el.style.setProperty('--look-y',`${clamp((pointer.y-position.y)*.012,-1.5,1.5)}px`);
      Object.assign(window.promoCompanion,{target:current,edge:seat.edge,position:{...position},endpoint:end,overlap:seat.area});
    }
    if(inside||hop)schedule();
  }
  window.promoCompanion={element:el,candidates:[]};
  addEventListener('pointermove',event=>{
    if(event.pointerType==='touch')return;
    const moved=event.movementX!==0||event.movementY!==0||event.clientX!==pointer.x||event.clientY!==pointer.y;
    if(!moved)return;
    const now=performance.now();
    pointer.x=event.clientX;pointer.y=event.clientY;inside=true;lastMove=now;
    if(now>=scrollUntil)choicePending=true;
    schedule();
  },{passive:true});
  addEventListener('pointerdown',()=>{jumpAt=performance.now();schedule();});
  document.addEventListener('pointerover',event=>{if(current?.contains(event.target)){jumpAt=performance.now();schedule();}});
  const leave=()=>{inside=false;schedule();};
  document.documentElement.addEventListener('pointerleave',leave);
  addEventListener('blur',leave);
  addEventListener('scroll',()=>{
    scrollUntil=performance.now()+500;choicePending=false;
    // Keep the stored edge and offset, even when scrolling interrupts a hop.
    hop=null;invalidate();
  },{passive:true,capture:true});
  addEventListener('resize',invalidate);
  motion.addEventListener('change',invalidate);coarse.addEventListener('change',invalidate);
  schedule();
}
