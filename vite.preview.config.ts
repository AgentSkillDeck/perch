import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Dev-only: `npx vite --config vite.preview.config.ts` → http://localhost:5179/
export default defineConfig({
  root: resolve(__dirname, 'src/renderer/preview'),
  server: { port: 5179, strictPort: true },
});
