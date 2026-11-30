import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Renderer-only build. Main and preload are compiled by tsc (see tsconfig.build.json).
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [
    {
      // onnxruntime-web references a 27 MB wasm via import.meta.url; it is unused under file:// (CDN paths are used), so drop it.
      name: 'drop-ort-wasm',
      generateBundle(_opts, bundle) {
        for (const k of Object.keys(bundle)) if (/ort-wasm-simd-threaded.*\.wasm$/.test(k)) delete bundle[k];
      },
    },
  ],
  build: {
    chunkSizeWarningLimit: 1200,
    outDir: resolve(__dirname, 'out/renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: false,
    rollupOptions: {
      input: {
        overlay: resolve(__dirname, 'src/renderer/overlay/index.html'),
        settings: resolve(__dirname, 'src/renderer/settings/index.html'),
      },
    },
  },
});
