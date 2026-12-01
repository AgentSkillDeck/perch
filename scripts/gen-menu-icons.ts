/**
 * Build step: the tray's native menu icons (src/main/tray.ts), rendered from the small SVGs below with sharp.
 *
 *   resources/icons/menu/<name>Template.png, <name>Template@2x.png   16 / 32 px, black + alpha (macOS template images)
 *   resources/icons/menu/<name>-light.png, <name>-light@2x.png       white, for dark Windows / Linux menus
 *   resources/icons/menu/<name>-dark.png, <name>-dark@2x.png         ink #1A1D24, for light menus
 *   resources/icons/menu/portrait-<species>.png, portrait-<species>@2x.png  round portrait thumbnails (docs/screenshots/pets)
 *
 * The folder is gitignored and shipped by the existing `resources/icons → icons` extraResource. The tray tolerates a
 * missing icon (the item just has none), so a build without sharp still runs.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const out = join(root, 'resources', 'icons', 'menu');

/** 16-unit grid, stroke icons; `C` is replaced by the colour. */
export const MENU_ICONS: Record<string, string> = {
  den: '<path d="M2.5 7.5L8 3l5.5 4.5V13h-4v-3h-3v3h-4z" fill="none" stroke="C" stroke-width="1.5" stroke-linejoin="round"/>',
  talk: '<path d="M2.5 3.5h11v7h-6l-3.5 2.5v-2.5h-1.5z" fill="none" stroke="C" stroke-width="1.5" stroke-linejoin="round"/>',
  feed: '<path d="M3 8.5a5 5 0 0 0 10 0z" fill="none" stroke="C" stroke-width="1.5" stroke-linejoin="round"/><path d="M6 6c0-1.2 1-1.2 1-2.4M9 6c0-1.2 1-1.2 1-2.4" stroke="C" stroke-width="1.3" stroke-linecap="round" fill="none"/>',
  trick: '<path d="M8 1.8l1.5 4.2 4.3.2-3.4 2.6 1.2 4.2L8 10.6 4.4 13l1.2-4.2L2.2 6.2l4.3-.2z" fill="none" stroke="C" stroke-width="1.4" stroke-linejoin="round"/>',
  pet: '<circle cx="4" cy="7" r="1.5" fill="C"/><circle cx="6.6" cy="4.2" r="1.5" fill="C"/><circle cx="9.4" cy="4.2" r="1.5" fill="C"/><circle cx="12" cy="7" r="1.5" fill="C"/><path d="M8 7.6c2.2 0 3.6 2.3 3.6 3.8 0 1.3-1.3 1.8-3.6 1.1-2.3.7-3.6.2-3.6-1.1 0-1.5 1.4-3.8 3.6-3.8z" fill="C"/>',
  sounds: '<path d="M2.5 6h2.5l3.5-3v10l-3.5-3h-2.5z" fill="C"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.3 3.8a6 6 0 0 1 0 8.4" stroke="C" stroke-width="1.4" fill="none" stroke-linecap="round"/>',
  quiet: '<path d="M12.8 10.2A5.5 5.5 0 0 1 5.8 3.2 5.5 5.5 0 1 0 12.8 10.2z" fill="none" stroke="C" stroke-width="1.5" stroke-linejoin="round"/>',
  agents: '<rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="C" stroke-width="1.5"/><path d="M4.8 6.3l2 1.7-2 1.7M8.5 10h3" stroke="C" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  pause: '<rect x="4" y="3" width="2.6" height="10" rx=".8" fill="C"/><rect x="9.4" y="3" width="2.6" height="10" rx=".8" fill="C"/>',
  resume: '<path d="M5 3l8 5-8 5z" fill="C" stroke="C" stroke-width="1" stroke-linejoin="round"/>',
  update: '<path d="M12.5 8a4.5 4.5 0 1 1-1.4-3.3" fill="none" stroke="C" stroke-width="1.5" stroke-linecap="round"/><path d="M11.8 2v3h-3" fill="none" stroke="C" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  quit: '<path d="M8 2v6" stroke="C" stroke-width="1.6" stroke-linecap="round"/><path d="M4.8 4.6a5 5 0 1 0 6.4 0" fill="none" stroke="C" stroke-width="1.5" stroke-linecap="round"/>',
  login: '<rect x="3" y="7" width="10" height="7" rx="1.5" fill="none" stroke="C" stroke-width="1.5"/><path d="M5.3 7V5.2a2.7 2.7 0 0 1 5.4 0V7" fill="none" stroke="C" stroke-width="1.5"/>',
};

const svg = (body: string, colour: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">${body.replace(/="C"/g, `="${colour}"`)}</svg>`;

async function main(): Promise<void> {
  let sharp: typeof import('sharp');
  try {
    sharp = (await import('sharp')).default as unknown as typeof import('sharp');
  } catch {
    console.warn('[menu-icons] sharp is not installed: menu icons skipped (the tray menu shows no icons)');
    return;
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const variants: [string, string][] = [
    ['Template', '#000000'],
    ['-light', '#ffffff'],
    ['-dark', '#1a1d24'],
  ];
  let n = 0;
  for (const [name, body] of Object.entries(MENU_ICONS)) {
    for (const [suffix, colour] of variants) {
      for (const [scale, tag] of [
        [1, ''],
        [2, '@2x'],
      ] as const) {
        await sharp(Buffer.from(svg(body, colour)), { density: 72 * scale })
          .resize(16 * scale, 16 * scale)
          .png()
          .toFile(join(out, `${name}${suffix}${tag}.png`));
        n++;
      }
    }
  }
  // round portrait thumbnails for Pet ▸ (the gallery portraits frame the pet in the upper middle)
  const pets = join(root, 'docs', 'screenshots', 'pets');
  if (existsSync(pets)) {
    for (const f of readdirSync(pets)) {
      if (!/^[a-z][a-z0-9_-]*\.png$/.test(f) || f.endsWith('-colours.png')) continue;
      const species = f.slice(0, -4);
      for (const [px, tag] of [
        [16, ''],
        [32, '@2x'],
      ] as const) {
        const mask = Buffer.from(`<svg width="${px}" height="${px}"><circle cx="${px / 2}" cy="${px / 2}" r="${px / 2}" fill="#fff"/></svg>`);
        const img = sharp(join(pets, f));
        const meta = await img.metadata();
        const w = meta.width ?? 400;
        const side = Math.round(w * 0.78);
        const left = Math.round((w - side) / 2);
        const top = Math.round((meta.height ?? w) * 0.08);
        await sharp(join(pets, f))
          .extract({ left, top, width: side, height: Math.min(side, (meta.height ?? w) - top) })
          .resize(px, px, { fit: 'cover' })
          .composite([{ input: mask, blend: 'dest-in' }])
          .png()
          .toFile(join(out, `portrait-${species}${tag}.png`));
        n++;
      }
    }
  }
  console.log(`[menu-icons] ${n} icons written to resources/icons/menu`);
}

void main();
