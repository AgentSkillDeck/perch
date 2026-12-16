import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MENU_SECTIONS, MENU_SECTION_IDS, MENU_SECTIONS, menuSelection, toggleMenuSection } from '../src/shared/menu-sections.js';
import { defaultSettings, migrate, parseSettingsFile, pickIpcWritable, sanitizeSettings, SETTINGS_VERSION } from '../src/shared/settings.js';
import {
  HOME_ACTION_TYPES, MENU_ACTION_TYPES, POPOVER_CH, POPOVER_GAP, POPOVER_MIN_HEIGHT, clampPopoverHeight, needBars, parseMenuAction, popoverBounds,
  quietUntilFor, statusText, trayEdge, type Box, type StatusInput,
} from '../src/shared/popover.js';
import { addAgentTime, bumpStat, emptyStats, formatWatched, localDayKey, parseStats } from '../src/shared/day-stats.js';

const ROOT = join(__dirname, '..');

describe('popover sections (Keepwatch MenuSection semantics)', () => {
  it('defaults: play, pet, sound on; replies, agents and privacy off', () => {
    expect(DEFAULT_MENU_SECTIONS).toEqual(['play', 'pet', 'sound']);
    expect(MENU_SECTIONS.map((s) => s.id)).toEqual([...MENU_SECTION_IDS]);
    for (const s of MENU_SECTIONS) expect(s.info.length, s.id).toBeGreaterThan(10);
  });
  it('missing means defaults; empty is kept; unknown ids and repeats drop; order is canonical', () => {
    expect(menuSelection(undefined)).toEqual([...DEFAULT_MENU_SECTIONS]);
    expect(menuSelection('play')).toEqual([...DEFAULT_MENU_SECTIONS]);
    expect(menuSelection([])).toEqual([]);
    expect(menuSelection(['privacy', 'play', 'nope', 'play', 3])).toEqual(['play', 'privacy']);
  });
  it('toggle adds and removes in canonical order', () => {
    expect(toggleMenuSection('privacy', ['play'])).toEqual(['play', 'privacy']);
    expect(toggleMenuSection('play', ['play', 'privacy'])).toEqual(['privacy']);
    expect(toggleMenuSection('play', [])).toEqual(['play']);
  });
});

describe('settings v7: menuSections persistence', () => {
  it('fresh settings carry the defaults at the current version', () => {
    const s = defaultSettings();
    expect(SETTINGS_VERSION).toBeGreaterThanOrEqual(7);
    expect(s.menuSections).toEqual([...DEFAULT_MENU_SECTIONS]);
  });
  it('v6 files migrate to the defaults; other fields survive', () => {
    const s = migrate({ version: 6, petId: 'dog', sounds: false, soundsTouched: true });
    expect(s.menuSections).toEqual([...DEFAULT_MENU_SECTIONS]);
    expect(s.petId).toBe('dog');
    expect(s.sounds).toBe(false);
  });
  it('a saved choice (including empty) round-trips through the file', () => {
    for (const choice of [[], ['privacy'], ['play', 'replies', 'privacy']]) {
      const text = JSON.stringify({ ...defaultSettings(), menuSections: choice });
      expect(parseSettingsFile(text).menuSections).toEqual(choice);
    }
  });
  it('junk is cleaned, and a page may write it over IPC', () => {
    expect(sanitizeSettings({ menuSections: ['agents', 'x', 'play'] }).menuSections).toEqual(['play', 'agents']);
    expect(sanitizeSettings({ menuSections: 'play' }).menuSections).toEqual([...DEFAULT_MENU_SECTIONS]);
    expect(pickIpcWritable({ menuSections: ['play'] })).toEqual({ menuSections: ['play'] });
  });
});

describe('popover placement, clamped to the work area', () => {
  const size = { width: 340, height: 480 };
  const inside = (b: Box, wa: Box) => {
    expect(b.x).toBeGreaterThanOrEqual(wa.x);
    expect(b.y).toBeGreaterThanOrEqual(wa.y);
    expect(b.x + b.width).toBeLessThanOrEqual(wa.x + wa.width);
    expect(b.y + b.height).toBeLessThanOrEqual(wa.y + wa.height);
  };
  // macOS: 1440x900, menu bar 24 px
  const macD = { x: 0, y: 0, width: 1440, height: 900 };
  const macWA = { x: 0, y: 24, width: 1440, height: 876 };
  it('macOS: centred under the menu-bar icon', () => {
    const tray = { x: 1000, y: 0, width: 24, height: 24 };
    expect(trayEdge(tray, macD, macWA)).toBe('top');
    const b = popoverBounds(tray, size, macD, macWA);
    expect(b).toEqual({ x: 1012 - 170, y: 24 + POPOVER_GAP, width: 340, height: 480 });
    inside(b, macWA);
  });
  it('macOS: an icon at the far right edge is clamped inside', () => {
    const b = popoverBounds({ x: 1410, y: 0, width: 24, height: 24 }, size, macD, macWA);
    expect(b.x).toBe(1440 - 340 - POPOVER_GAP);
    inside(b, macWA);
  });
  it('Windows: above a bottom taskbar', () => {
    const d = { x: 0, y: 0, width: 1920, height: 1080 };
    const wa = { x: 0, y: 0, width: 1920, height: 1032 };
    const tray = { x: 1700, y: 1040, width: 32, height: 40 };
    expect(trayEdge(tray, d, wa)).toBe('bottom');
    const b = popoverBounds(tray, size, d, wa);
    expect(b.y + b.height).toBe(1032 - POPOVER_GAP);
    expect(b.x).toBe(1716 - 170);
    inside(b, wa);
  });
  it('Windows: below a top taskbar, and beside a left or right one', () => {
    const d = { x: 0, y: 0, width: 1920, height: 1080 };
    const top = popoverBounds({ x: 1700, y: 4, width: 32, height: 40 }, size, d, { x: 0, y: 48, width: 1920, height: 1032 });
    expect(top.y).toBe(48 + POPOVER_GAP);
    const leftWA = { x: 60, y: 0, width: 1860, height: 1080 };
    const left = popoverBounds({ x: 14, y: 900, width: 32, height: 32 }, size, d, leftWA);
    expect(trayEdge({ x: 14, y: 900, width: 32, height: 32 }, d, leftWA)).toBe('left');
    expect(left.x).toBe(60 + POPOVER_GAP);
    inside(left, leftWA);
    const rightWA = { x: 0, y: 0, width: 1860, height: 1080 };
    const right = popoverBounds({ x: 1874, y: 900, width: 32, height: 32 }, size, d, rightWA);
    expect(right.x + right.width).toBe(1860 - POPOVER_GAP);
    inside(right, rightWA);
  });
  it('a secondary display with negative coordinates', () => {
    const d = { x: -1920, y: -200, width: 1920, height: 1080 };
    const wa = { x: -1920, y: -175, width: 1920, height: 1055 };
    const b = popoverBounds({ x: -40, y: -200, width: 24, height: 24 }, size, d, wa);
    expect(b.y).toBe(-175 + POPOVER_GAP);
    inside(b, wa);
  });
  it('taller than the work area: cut to fit (the page scrolls)', () => {
    const wa = { x: 0, y: 24, width: 1280, height: 400 };
    const b = popoverBounds({ x: 600, y: 0, width: 24, height: 24 }, { width: 340, height: 900 }, { x: 0, y: 0, width: 1280, height: 424 }, wa);
    expect(b.height).toBe(400 - 2 * POPOVER_GAP);
    inside(b, wa);
  });
  it('no tray bounds (Linux, or 0x0): top-right of the work area', () => {
    const b = popoverBounds({ x: 0, y: 0, width: 0, height: 0 }, size, macD, macWA);
    expect(b).toEqual({ x: 1440 - 340 - POPOVER_GAP, y: 24 + POPOVER_GAP, width: 340, height: 480 });
    expect(popoverBounds(null, size, macD, macWA)).toEqual(b);
  });
  it('reported heights are validated and clamped', () => {
    expect(clampPopoverHeight(512.4)).toBe(512);
    expect(clampPopoverHeight(10)).toBe(POPOVER_MIN_HEIGHT);
    expect(clampPopoverHeight(1e9)).toBe(900);
    for (const bad of [NaN, Infinity, '400', null, undefined, {}]) expect(clampPopoverHeight(bad)).toBeNull();
  });
});

describe('popover action allow-list', () => {
  it('accepts every known action shape', () => {
    const ok: unknown[] = [
      { type: 'talk' }, { type: 'feed' }, { type: 'feed', food: 'fish' }, { type: 'trick' }, { type: 'trick', id: 'backflip' }, { type: 'breathe' },
      { type: 'party' }, { type: 'bringHere' }, { type: 'pet', id: 'dog' }, { type: 'color', id: 'grey' }, { type: 'customColor', custom: { body: '#123456' } }, { type: 'saveColor', custom: { body: '#123456' } }, { type: 'removeSaved', index: 0 }, { type: 'openPrivacy', target: 'camera' }, { type: 'sounds', on: false },
      { type: 'volume', value: 0.45 }, { type: 'shy', on: true }, { type: 'quiet', choice: 'tomorrow' }, { type: 'replies', on: true },
      { type: 'alerts', on: false }, { type: 'pause', on: true }, { type: 'openDen' }, { type: 'openDen', pane: 'sounds' }, { type: 'website' },
      { type: 'quit' }, { type: 'close' }, { type: 'updateRestart' }, { type: 'updateLater' }, { type: 'updateNotes' }, { type: 'checkUpdates' },
      // multi-pet (design/multi-pet/SPEC.md §1.4, design/attention/SPEC.md §6)
      { type: 'focusPet', id: 'p_k2dog1' }, { type: 'addPet', species: 'dog' }, { type: 'removePet', id: 'p_000000' }, { type: 'playTogether' }, { type: 'feedAll' }, { type: 'game', game: 'laser' },
      { type: 'supportLink', link: 'kofi' }, { type: 'supportCopy' }, { type: 'supportCard', answer: 'thanks' },
      // share the moment (src/main/share)
      { type: 'snap' }, { type: 'clip' }, { type: 'meetClip' }, { type: 'yearCardOpen' }, { type: 'yearCardDismiss' },
      // focus together (src/shared/focus.ts)
      { type: 'focusStart', minutes: 25 }, { type: 'focusStop' }, { type: 'focusTreat' },
      { type: 'todoSet', index: 2, text: 'Reply to Sam' }, { type: 'todoToggle', index: 0 }, { type: 'todoClear' },
      // the lyrebird (src/shared/lyrebird)
      { type: 'lyreListen' }, { type: 'lyreTeach', text: 'good morning' }, { type: 'lyreForget', index: 0 }, { type: 'lyreSay', index: 1 }, { type: 'lyreRate', rate: 'often' }, { type: 'deliverNote', text: 'Stretch!', color: 'mint' },
    ];
    for (const a of ok) expect(parseMenuAction(a), JSON.stringify(a)).not.toBeNull();
    const types = new Set(ok.map((a) => (a as { type: string }).type));
    expect([...types].sort()).toEqual([...MENU_ACTION_TYPES].sort());
  });
  it('rejects unknown types, bad ids and bad values; strips extras', () => {
    const bad: unknown[] = [
      null, 'talk', [], { type: 'eval' }, { type: 'openExternal', url: 'https://x' }, { type: 'pet', id: '../etc' }, { type: 'pet' },
      { type: 'feed', food: 'FISH!' }, { type: 'sounds', on: 'yes' }, { type: 'volume', value: NaN }, { type: 'quiet', choice: '5h' },
      { type: 'openDen', pane: 'a b' }, { type: 'trick', id: 7 },
      { type: 'focusPet', id: 'cat' }, { type: 'removePet', id: '../p_000000' }, { type: 'addPet', species: 'Dog!' }, { type: 'game', game: 'chess' }, { type: 'game' },
      { type: 'focusStart' }, { type: 'focusStart', minutes: '25' }, { type: 'focusStart', minutes: NaN },
      { type: 'todoSet', index: 3, text: 'x' }, { type: 'todoSet', index: -1, text: 'x' }, { type: 'todoSet', index: 0.5, text: 'x' }, { type: 'todoSet', index: 0 }, { type: 'todoToggle' },
    ];
    for (const a of bad) expect(parseMenuAction(a), JSON.stringify(a)).toBeNull();
    expect(parseMenuAction({ type: 'website', url: 'https://evil.example' })).toEqual({ type: 'website' });
    expect(parseMenuAction({ type: 'volume', value: 7 })).toEqual({ type: 'volume', value: 1 });
    // focus: minutes clamped to 5..120, to-do text cleaned and capped
    expect(parseMenuAction({ type: 'focusStart', minutes: 1 })).toEqual({ type: 'focusStart', minutes: 5 });
    expect(parseMenuAction({ type: 'focusStart', minutes: 999 })).toEqual({ type: 'focusStart', minutes: 120 });
    expect(parseMenuAction({ type: 'todoSet', index: 1, text: '  a\u0000b\n c  ' })).toEqual({ type: 'todoSet', index: 1, text: 'a b c' });
    expect((parseMenuAction({ type: 'todoSet', index: 0, text: 'x'.repeat(500) }) as { text: string }).text).toHaveLength(80);
  });
  it('privacy links name a target only; main holds the URLs', () => {
    expect(parseMenuAction({ type: 'openPrivacy', target: 'keepwatch' })).toEqual({ type: 'openPrivacy', target: 'keepwatch' });
    for (const t of ['https://evil.example', 'x-apple.systempreferences:', '', undefined]) expect(parseMenuAction({ type: 'openPrivacy', target: t }), String(t)).toBeNull();
    const main = readFileSync(join(ROOT, 'src/main/menu/index.ts'), 'utf8');
    expect(main).toMatch(/if \(isAllowedExternalUrl\(url\)\) void shell\.openExternal\(url\)/);
  });
  it('the Den may only use the play subset', () => {
    expect(parseMenuAction({ type: 'feed' }, HOME_ACTION_TYPES)).toEqual({ type: 'feed' });
    for (const t of ['quit', 'sounds', 'pet', 'openDen', 'website', 'pause', 'updateRestart', 'updateLater', 'updateNotes', 'checkUpdates']) expect(parseMenuAction({ type: t, on: true, id: 'cat' }, HOME_ACTION_TYPES), t).toBeNull();
  });
  it('the popover preload uses exactly the channels main registers, and nothing else', () => {
    const preload = readFileSync(join(ROOT, 'src/preload/popover.ts'), 'utf8');
    const used = new Set([...preload.matchAll(/ipcRenderer\.(?:on|send|invoke)\('([^']+)'/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(Object.values(POPOVER_CH).sort());
    expect(preload).not.toMatch(/require\(|process\.|shell/);
    const main = readFileSync(join(ROOT, 'src/main/menu/index.ts'), 'utf8');
    expect(main).toContain('ipcMain.on(POPOVER_CH.act');
    expect(main).toContain('ipcMain.on(POPOVER_CH.height');
    // every handler checks its sender before doing anything
    for (const m of main.matchAll(/ipcMain\.(?:on|handle)\(([A-Z_.a-z]+),\s*\(e[^)]*\)\s*=>\s*\{?\s*([^\n]+)/g)) expect(m[2], m[1]).toMatch(/from(Popover|Den)\(e\)/);
  });
  it('the popover page has a strict CSP and no remote origins', () => {
    const html = readFileSync(join(ROOT, 'src/renderer/popover/index.html'), 'utf8');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toMatch(/https?:\/\//);
    const src = readFileSync(join(ROOT, 'src/renderer/popover/main.ts'), 'utf8');
    expect(src).not.toMatch(/setInterval|setTimeout\([^)]*,\s*\d{4,}/); // renders from pushed state only
  });
  it('quiet chips', () => {
    const now = new Date(2026, 5, 1, 21, 15).getTime();
    expect(quietUntilFor('30m', now)).toBe(now + 30 * 60_000);
    expect(quietUntilFor('1h', now)).toBe(now + 3_600_000);
    expect(quietUntilFor('off', now)).toBeNull();
    expect(quietUntilFor('tomorrow', now)).toBe(new Date(2026, 5, 2, 8, 0).getTime());
  });
});

describe('status header', () => {
  const base: StatusInput = {
    name: 'Mochi', mode: 'idle', mood: 'content', paused: false, shy: false, quietUntil: null, quietHours: false, sounds: true, volume: 0.6,
    workingAgent: null, agentCount: 0, now: 1000, time: () => '08:00',
  };
  it('mood, nap, agents, quiet, shy and pause, in priority order', () => {
    expect(statusText(base)).toMatchObject({ title: 'Mochi is content', chip: '🔊 60%', tone: 'awake' });
    expect(statusText({ ...base, mode: 'sleep' }).title).toBe('Mochi is napping 💤');
    expect(statusText({ ...base, workingAgent: { agent: 'Claude Code', where: '~/Project/x' }, agentCount: 2 })).toMatchObject({
      title: 'Mochi is watching Claude Code 👀', caption: 'And 1 more agent at work.', tone: 'busy',
    });
    // the header never names the working folder
    for (const where of ['~', '~/Project/x', undefined]) {
      const t = statusText({ ...base, workingAgent: { agent: 'Codex', where }, agentCount: 1 });
      expect(t.caption).toBe('Keeping you company.');
      expect(`${t.title} ${t.caption}`).not.toMatch(/folder|~|Project/);
    }
    expect(statusText({ ...base, quietUntil: 5000 })).toMatchObject({ title: 'Mochi is keeping quiet 🤫', chip: '🤫 until 08:00' });
    expect(statusText({ ...base, sounds: false }).chip).toBe('🔇 off');
    expect(statusText({ ...base, shy: true, mode: 'sleep' }).title).toBe('Mochi is hiding 🙈');
    expect(statusText({ ...base, paused: true, shy: true }).tone).toBe('paused');
  });
  it('need bars are "full" values, the inverse of the controller urgency', () => {
    expect(needBars({ tiredness: 0.2, affection: 0.8, curiosity: 0.3 })).toEqual({ energy: 0.8, affection: 0.2, curiosity: 0.7 });
    expect(needBars({ tiredness: 2, affection: -1, curiosity: NaN })).toEqual({ energy: 0, affection: 1, curiosity: 1 });
  });
});

describe('day stats', () => {
  const t = new Date(2026, 5, 1, 12, 0).getTime();
  it('counts, rolls over at midnight and parses defensively', () => {
    let s = emptyStats(localDayKey(t));
    s = bumpStat(bumpStat(bumpStat(s, 'tap', t), 'tap', t), 'treat', t);
    expect(s).toMatchObject({ taps: 2, treats: 1, tricks: 0 });
    const tomorrow = t + 24 * 3_600_000;
    expect(bumpStat(s, 'trick', tomorrow)).toMatchObject({ taps: 0, tricks: 1, day: localDayKey(tomorrow) });
    expect(parseStats({ ...s }, t)).toEqual(s);
    expect(parseStats({ ...s, taps: -3, treats: 'x' }, t)).toMatchObject({ taps: 0, treats: 0 });
    expect(parseStats(s, tomorrow).taps).toBe(0);
  });
  it('agent time only counts the part after midnight', () => {
    const early = new Date(2026, 5, 1, 0, 30).getTime();
    expect(addAgentTime(emptyStats(localDayKey(early)), 2 * 3_600_000, early).agentMs).toBe(30 * 60_000);
    expect(formatWatched(65 * 60_000)).toBe('1 h 5 min');
    expect(formatWatched(0)).toBe('0 min');
  });
});
