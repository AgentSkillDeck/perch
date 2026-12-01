/**
 * Regression guards for the Opus code review (review/REVIEW.md). Most of these are source-level checks: the
 * defects were in wiring (scheme registration, CSP, bundling) that unit tests cannot exercise without Electron.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
/** repo-relative paths with '/' separators on every platform */
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(ROOT, dir))) {
    const p = `${dir}/${n}`;
    if (statSync(join(ROOT, p)).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('H1: custom schemes', () => {
  it('registerSchemesAsPrivileged is called exactly once, for both schemes, with CORS', () => {
    const calls = walk('src/main').flatMap((f) => (read(f).match(/registerSchemesAsPrivileged\(/g) ?? []).map(() => f));
    expect(calls).toEqual(['src/main/index.ts']);
    const idx = read('src/main/index.ts');
    const block = idx.slice(idx.indexOf('registerSchemesAsPrivileged('), idx.indexOf(']);', idx.indexOf('registerSchemesAsPrivileged(')));
    expect(block).toContain('PET_SCHEME');
    expect(block).toContain('SOUND_SCHEME');
    expect((block.match(/corsEnabled: true/g) ?? []).length).toBe(2);
  });
  it('the overlay CSP allows perch-sound and the settings CSP allows the glTF fetch', () => {
    const overlay = read('src/renderer/overlay/index.html');
    const csp = overlay.match(/content="(default-src[^"]+)"/)![1];
    const connect = csp.split(';').find((d) => d.trim().startsWith('connect-src'))!;
    expect(connect).toContain('perch-sound:');
    expect(connect).toContain('perch-pet:');
    const settings = read('src/renderer/settings/index.html');
    expect(settings).toMatch(/connect-src 'self' perch-pet: blob: data:/);
  });
  it('protocol responses carry access-control-allow-origin', () => {
    expect(read('src/main/packs.ts')).toContain("'access-control-allow-origin': '*'");
    expect(read('src/main/sounds.ts')).toContain("'access-control-allow-origin': '*'");
  });
});

describe('H2: sprite sheets', () => {
  it('loads the sheet with crossOrigin and degrades a tainted canvas to a box hit', () => {
    const src = read('src/renderer/overlay/sprite.ts');
    expect(src.indexOf("img.crossOrigin = 'anonymous'")).toBeLessThan(src.indexOf('img.src = url'));
    expect(src).toMatch(/try \{\s*data = this\.ctx\.getImageData/);
  });
});

describe('H4: no remote code for speech-to-text', () => {
  it('the CSP has no CDN host and the runtime is bundled locally', () => {
    const overlay = read('src/renderer/overlay/index.html');
    expect(overlay).not.toContain('jsdelivr');
    expect(read('src/renderer/overlay/main.ts')).toContain("wasmBaseUrl: new URL('../ort/', location.href).href");
    expect(read('vite.config.ts')).toContain("'ort-wasm-simd-threaded.asyncify.wasm'");
  });
  it('main installs deny-by-default permission handlers', () => {
    const idx = read('src/main/index.ts');
    expect(idx).toContain('setPermissionRequestHandler');
    expect(idx).toContain('setPermissionCheckHandler');
    expect(idx).toMatch(/mediaTypes\.every\(\(t\) => t === 'audio'\)/);
  });
});

describe('M9: app size', () => {
  it('ships no node_modules except the auto-updater (the only runtime npm dependency)', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies?: Record<string, string> };
    // electron-builder copies production `dependencies` only, so this list is exactly what ships in app.asar
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['electron-updater']);
    expect(read('electron-builder.yml')).toContain('electronLanguages: [en]');
  });
});

describe('M11: sound loops', () => {
  it('a stop: id is handled before the sounds-off check and clears run stopAll', () => {
    const main = read('src/renderer/overlay/main.ts');
    const fn = main.slice(main.indexOf('function playSound('), main.indexOf('clips.onMissing'));
    expect(fn.indexOf("startsWith('stop:')")).toBeLessThan(fn.indexOf('if (!soundsOn()) return;'));
    expect(main).toMatch(/perch\.onClearEffects\(\(\) => \{[^}]*clips\.stopAll\(\)/s);
  });
});

describe('M4/M5/L8: renderer lock-down', () => {
  it('every window gets the will-navigate / window.open / webview guard from one app-wide hook', () => {
    const ws = read('src/main/web-security.ts');
    expect(ws).toContain("app.on('web-contents-created'");
    expect(ws).toContain("contents.on('will-navigate'");
    expect(ws).toContain('contents.setWindowOpenHandler(');
    expect(ws).toContain("contents.on('will-attach-webview'");
    expect(read('src/main/index.ts')).toContain('installWebContentsGuards();');
    // the settings window no longer opens arbitrary https:// links
    expect(read('src/main/settings-window.ts')).not.toContain("startsWith('https://')");
  });
  it('settings:* and packs:* handlers check the sender, and settings:set filters keys', () => {
    const ipc = read('src/main/ipc.ts');
    for (const ch of ['settings:get', 'settings:set', 'settings:rescan-brains', 'packs:import', 'packs:remove', 'packs:open-folder']) {
      const at = ipc.indexOf(`'${ch}'`);
      expect(at, ch).toBeGreaterThan(0);
      expect(ipc.slice(at, at + 160), ch).toContain('fromSettings(e)');
    }
    expect(ipc).toContain('pickIpcWritable(partial)');
    expect(ipc).toContain('deps.setKidMode(false)');
    // kid-safe lives in the Den now (settings:set → the grown-up gate above); the tray never writes it directly
    expect(read('src/main/tray.ts')).not.toMatch(/kidMode\s*:/);
  });
});
