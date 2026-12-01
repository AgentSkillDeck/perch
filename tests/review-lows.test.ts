/** Review Lows and Nits with a pure-function surface. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { on: vi.fn(), getPath: () => '/tmp' }, shell: {}, Notification: class {}, dialog: {}, ipcMain: {} }));

import { backupNameFor } from '../src/main/settings-store';
import { loadBudget, loadMemory } from '../src/main/behaviour-store';
import { withoutSelf } from '../src/main/watch/index';
import { stepSession } from '../src/shared/watch/session';
import { stderrSummary } from '../src/main/brain/cli';
import { PET_ID_RE } from '../src/shared/pet-format';
import { sanitizeSettings, defaultSettings, SETTINGS_VERSION } from '../src/shared/settings';
import { toDeviceUser } from '../src/shared/watch/app-names';

describe('L15: a bad settings file is kept, not overwritten', () => {
  it('names a backup for unparsable text and for a newer version, none otherwise', () => {
    expect(backupNameFor('{not json', '/x/settings.json', 5)).toBe('/x/settings.json.bad-5');
    expect(backupNameFor(JSON.stringify({ version: SETTINGS_VERSION + 1 }), '/x/settings.json', 5)).toBe('/x/settings.json.newer-5');
    expect(backupNameFor(JSON.stringify({ version: SETTINGS_VERSION }), '/x/settings.json', 5)).toBeNull();
    expect(backupNameFor(JSON.stringify({ version: 1 }), '/x/settings.json', 5)).toBeNull();
  });
});

describe('L12: behaviour-state.json is validated field by field', () => {
  it('a string token means no saved budget; finite tokens load', () => {
    expect(loadBudget({ tokens: { bubble: '3' }, updatedAt: 1 })).toBeNull();
    expect(loadBudget({ tokens: { bubble: NaN }, updatedAt: 1 })).toBeNull();
    expect(loadBudget({ tokens: { bubble: 1 }, updatedAt: 'x' })).toBeNull();
    const b = loadBudget({ tokens: { bubble: 1, sound: 2 }, updatedAt: 10, silentUntil: 'no', declines: 2 });
    expect(b).toMatchObject({ tokens: { bubble: 1, sound: 2 }, updatedAt: 10, silentUntil: 0, declines: 2, invitePausedUntil: 0 });
  });
  it('memory keeps only strings in history and finite numbers in the maps', () => {
    const m = loadMemory({ history: ['a', 1, null, 'b'], lastPlayed: { x: 1, y: 'z' }, playsToday: 'nope', day: 3 });
    expect(m).toEqual({ history: ['a', 'b'], lastPlayed: { x: 1 }, playsToday: {}, day: '' });
    expect(loadMemory({ history: 'x' })).toBeNull();
  });
});

describe('L25: Perch is not a mic user', () => {
  it('drops its own entries and recomputes the flags', () => {
    const state = { micInUse: true, cameraInUse: false, micUsers: [toDeviceUser('dev.jkl404.perch')], cameraUsers: [], micMuted: null, at: 1 };
    const out = withoutSelf(state, ['perch', 'electron']);
    expect(out?.micUsers).toEqual([]);
    expect(out?.micInUse).toBe(false);
    const zoom = { ...state, micUsers: [toDeviceUser('us.zoom.xos')] };
    expect(withoutSelf(zoom, ['perch'])).toBe(zoom);
    expect(withoutSelf(null, ['perch'])).toBeNull();
  });
});

describe('L24 / N11: long-session length', () => {
  it('the nudge carries the real length and a break restarts now', () => {
    const t0 = 1_000_000;
    let s = { startedAt: t0, lastNudgeAt: 0 };
    const r = stepSession(s, 5, t0 + 100 * 60_000);
    expect(r.nudge).toBe(true);
    expect(r.lengthMs).toBe(100 * 60_000);
    s = r.state;
    const b = stepSession(s, 10 * 60, t0 + 200 * 60_000);
    expect(b.nudge).toBe(false);
    expect(b.state.startedAt).toBe(t0 + 200 * 60_000);
    expect(b.lengthMs).toBe(0);
  });
});

describe('L14: stderr never reaches the log in full', () => {
  it('summarises to a size and the first 80 chars of the first line', () => {
    expect(stderrSummary('')).toBe('0 bytes of stderr');
    expect(stderrSummary('\n  Error: boom\nsecret user text ' + 'x'.repeat(500))).toMatch(/^\d+ bytes of stderr: Error: boom$/);
    expect(stderrSummary('x'.repeat(200))).toMatch(/^200 bytes of stderr: x{80}$/);
  });
});

describe('N1 / N2: ids and model names', () => {
  it('pet ids start with a letter', () => {
    expect(PET_ID_RE.test('123')).toBe(false);
    expect(PET_ID_RE.test('cat2')).toBe(true);
    expect(PET_ID_RE.test('pixel-cat')).toBe(true);
  });
  it('a model name cannot start with a dash', () => {
    const d = defaultSettings();
    const s = sanitizeSettings({ ...d, brainModels: { claude: '-rf', codex: 'gpt-5' } }, d);
    expect(s.brainModels).toEqual({ codex: 'gpt-5' });
  });
});

describe('effects colours', () => {
  it('rgba particle colours lose their alpha before THREE.Color sees them', async () => {
    const { rgbaToRgb } = await import('../src/renderer/overlay/effects3d.js');
    expect(rgbaToRgb('rgba(255,255,255,0.85)')).toBe('rgb(255, 255, 255)');
    expect(rgbaToRgb('#ffcc00')).toBe('#ffcc00');
  });
});
