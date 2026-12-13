import {T, asset, canvasMap, lights, toon, outline, motion, coarse} from './shared.js';
import logoUrl from '../../assets/team-logo.png?inline';

const ink=0x17151c, palette=[0xffe05a,0xff7554,0xa7b5ff,0x75d9bd];
function slot(id,parent,before=null){
  const el=document.createElement('div');el.id=id;el.className='promo-slot';el.setAttribute('aria-hidden','true');
  parent.insertBefore(el,before);return el;
}
function view(el,height){
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,160);camera.position.z=55;lights(scene);
  return {el,scene,camera,fit(rect){const half=height/2;camera.top=half;camera.bottom=-half;camera.right=half*rect.width/rect.height;camera.left=-camera.right;camera.updateProjectionMatrix()},ready(){el.classList.add('rendered')}};
}
function tracking(el){
  const point=new T.Vector2(100,100);el.addEventListener('pointermove',event=>{const r=el.getBoundingClientRect();point.set((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2)});el.addEventListener('pointerleave',()=>point.set(100,100));return point;
}
async function image(src){const img=new Image();img.src=src;await img.decode();return img;}

function label(text){const c=document.createElement('canvas');c.width=320;c.height=72;const ctx=c.getContext('2d');ctx.fillStyle='#17151c';ctx.fillRect(0,0,320,72);ctx.fillStyle='#fff3d4';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 38px sans-serif';ctx.fillText(text,160,36);const sprite=new T.Sprite(new T.SpriteMaterial({map:canvasMap(c),depthTest:false}));sprite.scale.set(2.3,.52,1);return sprite;}
function graph(){
  const parent=document.querySelector('#learning'),el=slot('knowledge-graph',parent,parent.querySelector('.learning-grid')),v=view(el,4.3),group=new T.Group();v.scene.add(group);
  const names=['单摆周期','摆长','周期','质量','函数图像','坐标轴','化学反应','动态平衡','生命过程','血液循环','重力加速度','实验读数'];
  const nodes=names.map((name,i)=>{const x=(i%6-2.5)*1.6+(i>=6?.55:0), y=(i>=6?-.8:.8)+.33*Math.sin(i*2.72);const mesh=new T.Mesh(new T.SphereGeometry(i%3===0?.38:.25,20,14),toon(palette[i%4]));mesh.position.set(x,y,Math.cos(i)*.65);outline(mesh,.025);group.add(mesh);return mesh});
  const ends=[];nodes.forEach((n,i)=>{for(const j of [i+1,i+6,i+5])if(nodes[j]&&(i%6!==5||j===i+6)&&n.position.distanceTo(nodes[j].position)<3.2)ends.push(n.position,nodes[j].position)});group.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(ends),new T.LineBasicMaterial({color:ink})));
  const tags=names.map(label);tags.forEach(s=>{s.visible=false;group.add(s)});const ray=new T.Raycaster(),pointer=tracking(el);
  v.update=(t,r)=>{v.fit(r);group.scale.setScalar(Math.min(1,v.camera.right/5.5));group.rotation.y=.25*Math.sin(t*.33);group.rotation.z=.045*Math.sin(t*.23);group.updateMatrixWorld(true);v.camera.updateMatrixWorld();ray.setFromCamera(pointer,v.camera);const hit=ray.intersectObjects(nodes,false)[0]?.object;nodes.forEach((n,i)=>{n.scale.setScalar(1+.22*Math.max(0,Math.cos(t*2-i*.65))**8);tags[i].visible=hit===n;tags[i].position.copy(n.position).y+=.62});};return v;
}
function stack(){
  const panel=document.querySelector('.arch-trace'),el=slot('architecture-stack',panel,panel.querySelector('.arch-steps')),v=view(el,4.8),rig=new T.Group();v.scene.add(rig);rig.rotation.set(.44,-.55,0);
  const slabs=[0,1,2].map(i=>{const g=new T.Group();const box=new T.Mesh(new T.BoxGeometry(3.5,.22,2),toon(palette[i]));g.add(box);g.add(new T.LineSegments(new T.EdgesGeometry(box.geometry),new T.LineBasicMaterial({color:ink})));const edge=new T.Mesh(new T.BoxGeometry(3.44,.06,.05),new T.MeshBasicMaterial({color:ink}));edge.position.set(0,.01,1.025);g.add(edge);g.userData.edge=edge;rig.add(g);return g;});
  v.update=(t,r)=>{v.fit(r);const active=['simulation','guidance','progress'].indexOf(document.querySelector('.arch-shell').dataset.route);el.dataset.active=String(active);slabs.forEach((g,i)=>{const y=(1-i)*.85+(i===active?.4:0);g.position.y=motion.matches?y:T.MathUtils.lerp(g.position.y,y,.18);g.userData.edge.material.color.setHex(i===active?0xffffff:ink);});rig.rotation.y=-.55+.10*Math.sin(t*.4);};return v;
}
function ribbon(before,id,color){
  const el=slot(id,before.parentElement,before),v=view(el,2);
  // Many cross sections allow a continuous wave on all four faces of the ribbon.
  const geometry=new T.BoxGeometry(28,.34,.48,100,1,1),mesh=new T.Mesh(geometry,toon(color));const pos=geometry.attributes.position,base=pos.array.slice();const lines=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:ink}));v.scene.add(mesh,lines);const edges=new Float32Array(4*100*6);lines.geometry.setAttribute('position',new T.BufferAttribute(edges,3));mesh.rotation.x=lines.rotation.x=.45;
  v.update=(t,r)=>{v.fit(r);mesh.scale.x=lines.scale.x=v.camera.right/14;const phase=scrollY*.003+(motion.matches?0:t*.3);const wave=x=>.42*Math.sin(x*.58+phase)+.12*Math.cos(x*1.1+phase);
    for(let i=0;i<pos.count;i++)pos.setY(i,base[i*3+1]+wave(base[i*3]));pos.needsUpdate=true;let k=0;for(const y of [-.17,.17])for(const z of [-.24,.24])for(let j=0;j<100;j++)for(const step of [j,j+1]){const x=-14+28*step/100;edges[k++]=x;edges[k++]=y+wave(x);edges[k++]=z+.003}lines.geometry.attributes.position.needsUpdate=true;};return v;
}
async function closing(){
  const index=document.querySelector('.closing-index'),el=slot('closing-particles',index,index.firstChild),v=view(el,3.4);
  const c=document.createElement('canvas');c.width=240;c.height=150;const ctx=c.getContext('2d');ctx.drawImage(await image(logoUrl),0,0,240,150);const pixels=ctx.getImageData(0,0,240,150).data,valid=[];for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>200)valid.push(i/4);
  const count=coarse.matches?1600:4000,geometry=new T.BufferGeometry(),coords=new Float32Array(count*3),ends=new Float32Array(count*3),colors=[],color=new T.Color();for(let i=0;i<count;i++){const p=valid[(i*7919)%valid.length];ends.set([(p%240-120)/55,(75-Math.floor(p/240))/55,.08*Math.sin(i*2.4)],i*3);color.setRGB(pixels[p*4]/255,pixels[p*4+1]/255,pixels[p*4+2]/255,T.SRGBColorSpace);colors.push(color.r,color.g,color.b)}
  geometry.setAttribute('position',new T.BufferAttribute(coords,3));geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));const map=document.createElement('canvas');map.width=map.height=32;const pen=map.getContext('2d');pen.fillStyle='white';pen.beginPath();pen.arc(16,16,14,0,2*Math.PI);pen.fill();const particles=new T.Points(geometry,new T.PointsMaterial({vertexColors:true,size:.048,map:canvasMap(map),alphaTest:.3}));particles.frustumCulled=false;v.scene.add(particles);const p=tracking(el);let start;
  v.update=(t,r)=>{v.fit(r);start??=t;const spread=motion.matches?0:Math.max(0,1-(t-start)/1.3)**2;for(let i=0;i<count;i++){const j=i*3,dx=ends[j]-p.x*v.camera.right,dy=ends[j+1]-p.y*v.camera.top,d=Math.hypot(dx,dy),push=Math.max(0,1-d/.8);coords[j]=ends[j]+spread*4*Math.sin(i*2.5)+push*dx*2;coords[j+1]=ends[j+1]+spread*2*Math.cos(i*4.8)+push*dy*2;coords[j+2]=ends[j+2]+spread*Math.sin(i)}geometry.attributes.position.needsUpdate=true;el.dataset.formed=String(spread===0)};return v;
}
export async function sections(){const views=[graph(),stack(),await closing(),ribbon(document.querySelector('#workbench'),'ribbon-bench',palette[0]),ribbon(document.querySelector('#learning'),'ribbon-learning',palette[2])];document.documentElement.classList.add('promo-scenes');return views;}
