import {lazy,Suspense,useEffect,type ComponentType} from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter,Routes,Route,useParams,useLocation} from 'react-router-dom';
import '@fontsource/noto-sans-sc/chinese-simplified-400.css';
import '@fontsource/noto-sans-sc/chinese-simplified-700.css';
import '@fontsource/noto-sans-sc/chinese-simplified-900.css';
import '@fontsource/barlow-condensed/700.css';
import './styles.css';
import {AppProvider} from './lib/store';
import {GestureProvider} from './lib/gesture';
import {byId} from './lib/catalog';

const files=import.meta.glob<{default:ComponentType}>(['./labs/*.tsx','./models/*.tsx']);
const pages=Object.fromEntries(Object.entries(files).map(([path,load])=>[path.replace(/^.*\/(\w+)\.tsx$/,'$1').toLowerCase(),lazy(load)]));
const platform='https://tokennext.top/dali';
function notify(type:string,extra={}){if(parent!==window)parent.postMessage({type,...extra},'*')}
function Ready({id}:{id:string}){useEffect(()=>{document.documentElement.dataset.ready=id;notify('dali-embed-ready',{id,title:byId[id].title});return()=>{delete document.documentElement.dataset.ready}},[id]);return null}
function Fallback(){return <article><h1>这个档案可以在平台上打开</h1><a href={platform} target="_blank" rel="noopener">在智学达理平台打开 ↗</a></article>}
function Experiment(){const {id=''}=useParams();const {pathname}=useLocation();const Page=pages[id];if(!Page||pathname!==`/${byId[id]?.kind}/${id}`)return <Fallback/>;return <Suspense fallback={<p>实验舱准备中…</p>}><Page key={id}/><Ready id={id}/></Suspense>}
document.addEventListener('click',e=>{const link=(e.target as Element).closest('a');const href=link?.getAttribute('href');if(href?.startsWith('#/')&&!/^#\/(lab|model)\/[\w-]+$/.test(href)){e.preventDefault();e.stopPropagation();window.open(platform+href.slice(1),'_blank','noopener')}},true);
window.addEventListener('keydown',e=>{if(e.key==='Escape')notify('dali-embed-esc');if(e.key==='Tab' && parent!==window){const list=[...document.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select,textarea,[tabindex="0"]')].filter(n=>n.getClientRects().length);if((e.shiftKey&&document.activeElement===list[0])||(!e.shiftKey&&document.activeElement===list.at(-1))){e.preventDefault();notify('dali-embed-tab',{back:e.shiftKey})}}});
createRoot(document.getElementById('root')!).render(<HashRouter><AppProvider><GestureProvider><Routes><Route path="lab/:id" element={<Experiment/>}/><Route path="model/:id" element={<Experiment/>}/><Route path="*" element={<Fallback/>}/></Routes></GestureProvider></AppProvider></HashRouter>);
