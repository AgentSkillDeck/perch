import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// The onnxruntime-web runtime the Whisper pipeline needs. Shipped locally (out/renderer/ort) so no code is ever
// fetched from a CDN at runtime (review H4); stt.ts points wasmPaths at it.
const ORT_FILES = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

// Renderer-only build. Main and preload are compiled by tsc (see tsconfig.build.json).
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [
    {
      // onnxruntime-web also references its wasm via import.meta.url, which Vite would emit as a hashed asset the
      // runtime never uses; drop those and copy the one runtime pair we do use to a stable path instead.
      name: 'local-ort-runtime',
      generateBundle(_opts, bundle) {
        for (const k of Object.keys(bundle)) if (/ort-wasm-simd-threaded.*\.wasm$/.test(k)) delete bundle[k];
      },
      closeBundle() {
        const src = resolve(__dirname, 'node_modules/onnxruntime-web/dist');
        const dst = resolve(__dirname, 'out/renderer/ort');
        mkdirSync(dst, { recursive: true });
        for (const f of ORT_FILES) copyFileSync(resolve(src, f), resolve(dst, f));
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
        popover: resolve(__dirname, 'src/renderer/popover/index.html'),
        note: resolve(__dirname, 'src/renderer/note/index.html'),
      },
    },
  },
});
