import {fileURLToPath} from 'node:url';
const local = name => fileURLToPath(new URL(name, import.meta.url)).replaceAll('\\','/');
export default {
  root: local('./'), cacheDir: local('./.zcode/promo-cache'), publicDir:false, assetsInclude:['**/*.glb'],
  resolve:{alias:[{find:/^three$/,replacement:local('./lab-embed/node_modules/three/build/three.module.js')},{find:'three/examples',replacement:local('./lab-embed/node_modules/three/examples')}]},
  build:{outDir:local('./.zcode/promo-dist'),emptyOutDir:true,assetsInlineLimit:8_000_000,
    lib:{entry:local('./promo-src/main.js'),formats:['iife'],name:'PromoExperience',fileName:()=>'promo.js'},
    rolldownOptions:{output:{codeSplitting:false}}}
};
