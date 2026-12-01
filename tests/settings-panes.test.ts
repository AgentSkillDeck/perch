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
