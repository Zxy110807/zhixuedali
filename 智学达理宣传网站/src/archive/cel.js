(() => {
  const dialog = document.createElement('dialog');
  dialog.className = 'lab-cabin';
  dialog.setAttribute('aria-labelledby','cabin-title');
  dialog.innerHTML = `<header class="cabin-bar"><b class="cabin-id"></b><strong id="cabin-title"></strong><span class="cabin-kind"></span><div class="cabin-tools"><button data-max>最大化</button><a target="_blank" rel="noopener">新窗口打开 ↗</a><button data-close aria-label="关闭实验舱">关闭 ×</button></div></header><div class="cabin-body"><div class="cabin-status" role="status"><i></i><strong></strong><a target="_blank" rel="noopener">新窗口打开 ↗</a></div></div>`;
  document.body.append(dialog);
  const bar = dialog.querySelector('header'), body = dialog.querySelector('.cabin-body');
  const status = body.firstElementChild, max = dialog.querySelector('[data-max]'), close = dialog.querySelector('[data-close]');
  let launcher, frame, timer, request, drag;
  const clamp = (value, high) => Math.max(0,Math.min(value,high));
  function fit() {
    if (!dialog.open || dialog.classList.contains('max') || innerWidth < 760) return;
    const r=dialog.getBoundingClientRect();
    if(r.right>innerWidth || r.left<0)dialog.style.left=clamp(r.left,innerWidth-r.width)+'px';
    if(r.bottom>innerHeight || r.top<0)dialog.style.top=clamp(r.top,innerHeight-r.height)+'px';
  }
  new ResizeObserver(fit).observe(dialog); window.addEventListener('resize',fit);
  function state(value) {
    dialog.dataset.state=value; status.hidden=value==='ready';
    status.querySelector('strong').textContent=value==='error'?'实验舱暂未连接，可在平台继续':'实验舱准备中…';
    status.querySelector('a').hidden=value!=='error';
  }
  function launch(button) {
    const record=window.__dali.records.find(r=>r.source===button.dataset.src);
    if(!record||dialog.open)return;
    launcher=button; request=new URL(record.source).pathname.split('/').slice(-2);
    dialog.querySelector('.cabin-id').textContent=record.id;
    dialog.querySelector('#cabin-title').textContent=record.plainTitle;
    dialog.querySelector('.cabin-kind').textContent=record.kind;
    dialog.querySelectorAll('a').forEach(a=>a.href=record.source);
    dialog.removeAttribute('style'); dialog.classList.remove('max'); max.textContent='最大化';
    state('loading'); dialog.showModal(); close.focus(); document.documentElement.classList.add('cabin-open');
    frame=document.createElement('iframe');frame.title=record.plainTitle;
    frame.addEventListener('error',()=>state('error'));
    frame.src='./智学达理-实验舱.html#/'+request.join('/'); body.prepend(frame);
    timer=setTimeout(()=>state('error'),15000);
  }
  window.addEventListener('click',e=>{const b=e.target.closest?.('[data-action="launch"]');if(b){e.preventDefault();e.stopImmediatePropagation();launch(b)}},true);
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{clearTimeout(timer);frame?.remove();frame=null;drag=null;document.documentElement.classList.remove('cabin-open');launcher?.focus({preventScroll:true})});
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()});
  max.onclick=()=>{max.textContent=dialog.classList.toggle('max')?'还原':'最大化';fit()};
  bar.onpointerdown=e=>{if(innerWidth<760||e.target.closest('button,a')||dialog.classList.contains('max'))return;const r=dialog.getBoundingClientRect();drag=[e.clientX-r.left,e.clientY-r.top];bar.setPointerCapture(e.pointerId)};
  bar.onpointermove=e=>{if(drag){dialog.style.left=clamp(e.clientX-drag[0],innerWidth-dialog.offsetWidth)+'px';dialog.style.top=clamp(e.clientY-drag[1],innerHeight-dialog.offsetHeight)+'px'}};
  bar.onlostpointercapture=()=>{drag=null};
  window.addEventListener('keydown',e=>{if(!dialog.open)return;e.stopImmediatePropagation();if(e.key==='Escape'){e.preventDefault();dialog.close()}},true);
  window.addEventListener('message',e=>{if(!dialog.open||e.source!==frame?.contentWindow||e.origin!==(location.protocol==='file:'?'null':location.origin))return;
    if(e.data?.type==='dali-embed-ready'&&e.data.id===request[1]){clearTimeout(timer);state('ready')}
    else if(e.data?.type==='dali-embed-esc')dialog.close();else if(e.data?.type==='dali-embed-tab')(e.data.back?close:max).focus();
  });
})();
