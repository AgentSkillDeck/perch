import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The web visit page's script (agentskilldeck.github.io/perch/visit/): `npm run build:visit` → out/visit.
// A stable entry name (visit.js) so the website's hand-written page can load it; Three.js and the rigs go in a
// lazy chunk (scene.ts) that loads after the words are on screen.
export default defineConfig({
  root: resolve(__dirname, 'src/web/visit'),
  base: './',
  publicDir: false,
  build: {
    outDir: resolve(__dirname, 'out/visit'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    modulePreload: false,
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: resolve(__dirname, 'src/web/visit/main.ts'),
      output: {
        entryFileNames: 'visit.js',
        chunkFileNames: 'visit-[name]-[hash].js',
      },
    },
  },
});
