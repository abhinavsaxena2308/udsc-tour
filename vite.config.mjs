import { defineConfig } from 'vite';

// package.json stays "type": "commonjs" so `node server.js` keeps working;
// this file is ESM because of its .mjs extension.
export default defineConfig({
  root: 'web',
  base: './',
  publicDir: 'public',            // web/public -> dist/ as-is (sounds)
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',             // main.js uses top-level await
    assetsInlineLimit: 0,         // never inline .glb / .json into the JS bundle
    chunkSizeWarningLimit: 1200,     // three + postprocessing + meshopt simplifier in one chunk (~350 KB gzip)
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});
