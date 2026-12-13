import {T,asset,lights,canvasMap,coarse} from './shared.js';

// Rasterize the original diagram once. The rope and bob move over that plate.
async function cover(){
  const svg=document.querySelector('.hero-diagram').cloneNode(true);
  svg.setAttribute('xmlns','http://www.w3.org/2000/svg');svg.setAttribute('width',420);svg.setAttribute('height',300);
  svg.querySelector('#hero-bob').remove();svg.querySelector('#hero-rope').remove();
  for(const path of svg.querySelectorAll('.hero-reference,.hero-axis')){path.setAttribute('stroke','#767889');path.setAttribute('stroke-dasharray','7 7');path.setAttribute('fill','none');}
  const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));await img.decode();
  const c=document.createElement('canvas');c.width=656;c.height=388;const ctx=c.getContext('2d');const map=canvasMap(c);
  let last=-1;return {map,paint(t){if(t-last<1/24)return;last=t;ctx.fillStyle='#fff2d4';ctx.fillRect(0,0,656,388);ctx.drawImage(img,122,35,490,350);
    ctx.save();ctx.translate(122,35);ctx.scale(490/420,350/300);const a=.52*Math.sin(2*t),x=210+165*Math.sin(a),y=50+165*Math.cos(a);ctx.strokeStyle='#17151c';ctx.lineWidth=6;ctx.beginPath();ctx.moveTo(210,50);ctx.lineTo(x,y);ctx.stroke();ctx.beginPath();ctx.arc(x,y,22,0,Math.PI*2);ctx.fillStyle='#ff7554';ctx.fill();ctx.stroke();ctx.restore();ctx.fillStyle='#17151c';ctx.font='bold 32px sans-serif';ctx.fillText('单摆周期',22,48);ctx.font='22px monospace';ctx.fillText('T = 2π√(L/g)',22,82);map.needsUpdate=true;}};
}
function route(t,i,spread=1){const a=t+.57*i;const x=Math.cos(a)*(i?2.85:3.12),y=Math.sin(a)*(i?1.68:1.05),tilt=i?-.5:.38;return new T.Vector3((x*Math.cos(tilt)-y*Math.sin(tilt))*spread,(x*Math.sin(tilt)+y*Math.cos(tilt))*spread,Math.sin(a)*.9-.4);}
export async function hero(){
 const el=document.querySelector('.hero-art'), scene=new T.Scene(),camera=new T.PerspectiveCamera(33,1,.1,50);lights(scene);
 const rig=new T.Group();scene.add(rig);const logo=await asset('logo');rig.add(logo);
 const mobile=()=>coarse.matches||innerWidth<=680;
 const detail=new T.Group();rig.add(detail);let texture,props=[];
 if(!mobile()){
   const cart=await asset('cassette');cart.scale.setScalar(.83);cart.rotation.set(.12,-.32,-.16);cart.position.set(.12,-1.6,-.56);detail.add(cart);
   texture=await cover();const display=new T.Mesh(new T.PlaneGeometry(3.28,1.94),new T.MeshBasicMaterial({map:texture.map}));display.position.set(-.2,1.23,.15);cart.add(display);
   const lib=await asset('props');props=[...lib.children];for(const p of props){detail.add(p);p.scale.setScalar(.64)}
   for(let i=0;i<2;i++){const orbit=new T.LineLoop(new T.BufferGeometry().setFromPoints(Array.from({length:160},(_,k)=>route(k*2*Math.PI/160,i))),new T.LineBasicMaterial({color:i?0xa7b5ff:0xffda76,transparent:true,opacity:.72}));detail.add(orbit);}
   const dots=Array.from({length:78},(_,i)=>{const a=i*2.39996,r=2.15+(i*19%29)/17;return new T.Vector3(Math.cos(a)*r,Math.sin(a)*r*.76,-1.6)});detail.add(new T.Points(new T.BufferGeometry().setFromPoints(dots),new T.PointsMaterial({color:0xc8ceff,size:.034,transparent:true,opacity:.68})));
 }
 const pieces=['Logo_Left','Logo_Check','Logo_Right'].map(n=>logo.getObjectByName(n));const pointer=new T.Vector2();let born=null,burst=-100;
 const worldBox=new T.Box3(),partBox=new T.Box3();
 function bounds(r){
   const points=[];for(const x of [worldBox.min.x,worldBox.max.x])for(const y of [worldBox.min.y,worldBox.max.y])for(const z of [worldBox.min.z,worldBox.max.z])points.push(new T.Vector3(x,y,z).project(camera));
   const left=r.left+(Math.min(...points.map(p=>p.x))+1)*r.width/2,right=r.left+(Math.max(...points.map(p=>p.x))+1)*r.width/2;
   const top=r.top+(1-Math.max(...points.map(p=>p.y)))*r.height/2,bottom=r.top+(1-Math.min(...points.map(p=>p.y)))*r.height/2;
   return {left,right,top,bottom,width:right-left,height:bottom-top};
 }
 function fit(r,progress){
   rig.updateMatrixWorld(true);worldBox.makeEmpty();rig.traverseVisible(node=>{if(node.geometry){partBox.copy(node.geometry.boundingBox||(node.geometry.computeBoundingBox(),node.geometry.boundingBox)).applyMatrix4(node.matrixWorld);worldBox.union(partBox);}});
   const copy=[...document.querySelectorAll('.hero-copy > *')].map(node=>node.getBoundingClientRect());
   const left=mobile()?r.left+Math.max(0,(r.width-innerWidth*.9)/2):Math.max(r.left+20,...copy.map(box=>box.right+24));
   const right=mobile()?r.right-Math.max(0,(r.width-innerWidth*.9)/2):r.right-35;
   const width=Math.max(100,right-left),targetWidth=mobile()?width*.9:Math.min(700,width*.95);
   const targetHeight=mobile()?r.height*.88:r.height*.85;
   let near=3,far=45;
   for(let i=0;i<16;i++){camera.position.z=(near+far)/2;camera.updateMatrixWorld();camera.updateProjectionMatrix();const b=bounds(r);if(b.width>targetWidth||b.height>targetHeight)near=camera.position.z;else far=camera.position.z;}
   camera.position.z-=mobile()?0:.3*progress;camera.updateMatrixWorld();camera.updateProjectionMatrix();
   let b=bounds(r);const dx=((left+right)/2-(b.left+b.right)/2)*2/r.width,dy=((r.top+r.height*.47)-(b.top+b.bottom)/2)*-2/r.height;
   camera.projectionMatrix.elements[8]-=dx;camera.projectionMatrix.elements[9]-=dy;camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
   b=bounds(r);window.promoMetrics.hero={...b,slot:{left:r.left,right:r.right,top:r.top,bottom:r.bottom},copy:copy.map(box=>box.toJSON()),masthead:document.querySelector('.masthead').getBoundingClientRect().toJSON(),mobile:mobile()};
 }
 addEventListener('pointermove',e=>pointer.set((e.clientX/innerWidth-.5)*2,(e.clientY/innerHeight-.5)*2),{passive:true});
 el.addEventListener('click',e=>{if(e.target.closest('a'))return;const r=el.getBoundingClientRect(),ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),camera);if(ray.intersectObject(logo,true).length)burst=performance.now()/1000;});
 return {el,scene,camera,update(t,r){born??=t;const progress=Number(el.closest('.hero').style.getPropertyValue('--hero-progress'))||0;
   camera.aspect=r.width/r.height;
   detail.visible=!mobile();logo.scale.setScalar(mobile()?.9:.81);logo.position.set(mobile()?0:-.49,mobile()?0:.98,1.1);logo.rotation.set(-.12,.18*Math.sin(t*.62),.055);
   rig.rotation.y=T.MathUtils.lerp(rig.rotation.y,pointer.x*.14,.08);rig.rotation.x=T.MathUtils.lerp(rig.rotation.x,pointer.y*.14,.08);
   const elapsed=t-born,click=t-burst;const separation=2.6*Math.exp(-5*elapsed)*Math.cos(7*elapsed)+(click<1.7?4*Math.sin(click*6)*Math.exp(-4*click):0);
   pieces[0].position.x=-separation;pieces[2].position.x=separation;pieces[1].position.y=separation;
   if(!mobile()){texture?.paint(t);for(const [i,p] of props.entries()){p.position.copy(route(t*.17+i*1.03,i%2,1+.12*progress));p.rotation.set(.08*Math.sin(t+i),.3*Math.sin(t*.72+i),.18*Math.sin(t*.62+i));}}
   fit(r,progress);
 },ready(){el.classList.add('has-3d')}};
}
