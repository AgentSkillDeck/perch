import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Dev-only rig studio (see main.ts). Never part of the app build.
export default defineConfig({
  root: resolve(__dirname),
  server: { port: 9471, strictPort: true, host: '127.0.0.1', fs: { allow: [resolve(__dirname, '../..')] } },
  logLevel: 'warn',
});
