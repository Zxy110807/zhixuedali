import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
export default defineConfig({root,base:'./',plugins:[react()],cacheDir:'node_modules-cache-embed',publicDir:false,
  build:{outDir:'dist-embed',assetsInlineLimit:64*1024*1024,cssCodeSplit:false,modulePreload:false,
    rolldownOptions:{input:fileURLToPath(new URL('embed.html',import.meta.url)),output:{inlineDynamicImports:true}}}});
