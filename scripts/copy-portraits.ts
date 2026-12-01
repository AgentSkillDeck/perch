/**
 * Build step: the Settings window's pet cards use the rendered portraits from the gallery
 * (docs/screenshots/pets/<species>.png). They are copied into resources/portraits (gitignored) and shipped as an
 * extra resource; the perch-pet://portrait/<species>.png route serves them.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const src = join(root, 'docs', 'screenshots', 'pets');
const dst = join(root, 'resources', 'portraits');
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
let n = 0;
if (existsSync(src)) {
  for (const f of readdirSync(src)) {
    if (/^[a-z][a-z0-9_-]*\.png$/.test(f) && !f.endsWith('-colours.png')) {
      copyFileSync(join(src, f), join(dst, f));
      n++;
    }
  }
}
console.log(`[portraits] ${n} copied to resources/portraits`);
