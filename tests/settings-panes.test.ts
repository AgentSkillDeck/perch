import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, BrowserWindow: class {}, screen: {} }));

import { DEFAULT_PANE, SETTINGS_PANES, isSettingsPane } from '../src/shared/settings-panes';
import { SETTINGS_DEFAULT_SIZE, SETTINGS_MIN_SIZE, usableBounds } from '../src/main/settings-window';

const ROOT = join(__dirname, '..');

describe('settings panes', () => {
  it('ids are unique, the default exists, every pane has markup', () => {
    const ids = SETTINGS_PANES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(isSettingsPane(DEFAULT_PANE)).toBe(true);
    expect(isSettingsPane('nope')).toBe(false);
    const html = readFileSync(join(ROOT, 'src/renderer/settings/index.html'), 'utf8');
    for (const id of ids) expect(html, id).toContain(`data-pane="${id}"`);
  });
  it('every tray deep link names a real pane', () => {
    const tray = readFileSync(join(ROOT, 'src/main/tray.ts'), 'utf8');
    const links = [...tray.matchAll(/withLink\([^,]+,\s*'([a-z]+)'\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThanOrEqual(10);
    for (const id of links) expect(isSettingsPane(id), id).toBe(true);
  });
});

describe('settings window bounds', () => {
  const display = { x: 0, y: 0, width: 1440, height: 900 };
  it('defaults are 860x600 with a 720x480 minimum', () => {
    expect(SETTINGS_DEFAULT_SIZE).toEqual({ width: 860, height: 600 });
    expect(SETTINGS_MIN_SIZE).toEqual({ width: 720, height: 480 });
  });
  it('keeps saved bounds on a display, clamps to the minimum and the display, drops off-screen ones', () => {
    expect(usableBounds({ x: 100, y: 80, width: 900, height: 650 }, [display])).toEqual({ x: 100, y: 80, width: 900, height: 650 });
    expect(usableBounds({ x: 100, y: 80, width: 300, height: 200 }, [display])).toEqual({ x: 100, y: 80, width: 720, height: 480 });
    expect(usableBounds({ x: 1000, y: 700, width: 860, height: 600 }, [display])).toEqual({ x: 580, y: 300, width: 860, height: 600 });
    expect(usableBounds({ x: 5000, y: 80, width: 860, height: 600 }, [display])).toBeNull();
    expect(usableBounds(undefined, [display])).toBeNull();
  });
});

describe('the Den: panes and deep links', () => {
  it('Home is first and the default; Menu bar exists; About carries the stable #updates-row', async () => {
    const { paneForDeepLink, DEEP_LINK_ALIASES } = await import('../src/shared/settings-panes.js');
    expect(SETTINGS_PANES[0].id).toBe('home');
    expect(DEFAULT_PANE).toBe('home');
    expect(isSettingsPane('menubar')).toBe(true);
    const html = readFileSync(join(ROOT, 'src/renderer/settings/index.html'), 'utf8');
    expect(html).toContain('<title>Perch</title>');
    for (const id of ['updates-row', 'updates-status', 'updates-check', 'updates-version', 'home3d', 'needs', 'stats', 'recent', 'quick', 'menuSections']) expect(html, id).toContain(`id="${id}"`);
    for (const v of Object.values(DEEP_LINK_ALIASES)) expect(isSettingsPane(v), v).toBe(true);
    expect(paneForDeepLink(undefined)).toBeNull();
    expect(paneForDeepLink('nope')).toBeNull();
    expect(paneForDeepLink('sounds')).toBe('sounds');
    expect(paneForDeepLink('Watch')).toBe('privacy');
    expect(paneForDeepLink('voice')).toBe('chat');
    expect(paneForDeepLink('updates')).toBe('about');
    expect(paneForDeepLink('settings')).toBe('home');
    expect(paneForDeepLink('menu')).toBe('menubar');
  });
  it('every pane id is its own deep link', async () => {
    const { paneForDeepLink } = await import('../src/shared/settings-panes.js');
    for (const p of SETTINGS_PANES) expect(paneForDeepLink(p.id)).toBe(p.id);
  });
  it('the Den preload adds only den:home and den:act, both sender-checked in main', () => {
    const preload = readFileSync(join(ROOT, 'src/preload/settings.ts'), 'utf8');
    const used = [...preload.matchAll(/ipcRenderer\.(?:on|send|invoke)\('([^']+)'/g)].map((m) => m[1]);
    expect(used.filter((c) => c.startsWith('den:')).sort()).toEqual(['den:act', 'den:home']);
    const main = readFileSync(join(ROOT, 'src/main/menu/index.ts'), 'utf8');
    expect(main).toMatch(/ipcMain\.on\(DEN_CH\.act, \(e, raw: unknown\) => \{\s*if \(!fromDen\(e\)\) return;\s*const a = parseMenuAction\(raw, HOME_ACTION_TYPES\)/);
    expect(main).toMatch(/ipcMain\.handle\(DEN_CH\.home, \(e\) => \(fromDen\(e\)/);
  });
  it('the Den window is titled Perch and shows in the Dock only while open', () => {
    const src = readFileSync(join(ROOT, 'src/main/settings-window.ts'), 'utf8');
    expect(src).toContain("title: 'Perch',");
    expect(src).toMatch(/app\.dock\.show\(\)/);
    expect(src).toMatch(/on\('closed'[\s\S]{0,80}hideFromDock\(\)/);
    const index = readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8');
    expect(index).toContain("app.on('second-instance', openDen)");
    expect(index).toContain("app.on('activate', openDen)");
  });
});
