import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import props from '../../assets/props.glb?inline';
import logo from '../../assets/logo3d.glb?inline';
import cassette from '../../assets/cassette-cel.glb?inline';
export {T};
export const motion = matchMedia('(prefers-reduced-motion: reduce)');
export const coarse = matchMedia('(pointer: coarse)');
const gradient = new T.DataTexture(new Uint8Array([64,156,252]),3,1,T.RedFormat);
gradient.minFilter=gradient.magFilter=T.NearestFilter; gradient.needsUpdate=true;
export const toon = (color,map=null) => new T.MeshToonMaterial({color,map,gradientMap:gradient});
const ink=new T.MeshBasicMaterial({color:0x17151c,side:T.BackSide});
export function outline(mesh,width){
  if(mesh.material.transparent || mesh.material.map) return;
  const geometry=mesh.geometry.clone(), pos=geometry.attributes.position, normal=geometry.attributes.normal;
  for(let i=0;i<pos.count;i++)pos.setXYZ(i,pos.getX(i)+width*normal.getX(i),pos.getY(i)+width*normal.getY(i),pos.getZ(i)+width*normal.getZ(i));
  const hull=new T.Mesh(geometry,ink); hull.name='Ink'; mesh.add(hull);
}
const cache=new Map();
export async function asset(name){
  if(!cache.has(name))cache.set(name,(async()=>{
    const url={props,logo,cassette}[name];const model=(await new GLTFLoader().loadAsync(url)).scene;
    if(name==='cassette'){model.getObjectByName('Glass_Sweep').visible=false;return model;}
    const meshes=[];model.traverse(o=>{if(o.isMesh)meshes.push(o)});
    for(const mesh of meshes){const m=mesh.material;if(!m.map)mesh.material=toon(m.color);if(name==='props'||name==='logo')outline(mesh,name==='props'?.012:.019);}
    return model;
  })());
  return (await cache.get(name)).clone(true);
}
export function lights(scene){scene.add(new T.HemisphereLight(0xfff8ec,0xc2c6fa,1.6));const light=new T.DirectionalLight(0xfff8ef,2.4);light.position.set(-3,5,6);scene.add(light);}
export function renderer(id){return rendererFor(document.querySelector(id));}
export function rendererFor(canvas){const r=new T.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'});r.setPixelRatio(Math.max(1,Math.min(devicePixelRatio,2)));r.setClearColor(0,0);return r;}
export function canvasMap(canvas){const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;return tex;}
