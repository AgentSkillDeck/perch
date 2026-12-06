/**
 * "Support Perch ☕": the entry in the tray menu, the panel footer and Den › About, each opening the support page
 * through shell.openExternal, and the pet's one-time "buy me a treat" hint (once, ever, under the right conditions).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATED_BUBBLE_TAP } from '../src/shared/updates.js';

const { openExternal, built } = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => undefined),
  built: [] as { label?: string; click?: () => void }[][],
}));

vi.mock('electron', () => {
  class FakeTray {
    on() {}
    setToolTip() {}
    setContextMenu() {}
    setImage() {}
    isDestroyed() {
      return false;
    }
    popUpContextMenu() {}
    destroy() {}
  }
  const img = { setTemplateImage() {}, isEmpty: () => true };
  return {
    app: { isPackaged: false, quit: vi.fn(), getLoginItemSettings: () => ({ openAtLogin: false }) },
    shell: { openExternal },
    clipboard: { writeText: vi.fn() },
    dialog: { showErrorBox: vi.fn() },
    Menu: {
      buildFromTemplate: (t: { label?: string; click?: () => void }[]) => {
        built.push(t);
        return { items: t };
      },
    },
    Tray: FakeTray,
    nativeImage: { createFromPath: () => img },
    nativeTheme: { on() {}, shouldUseDarkColors: false },
  };
});

import { installSupport } from '../src/main/support';
import { PerchTray } from '../src/main/tray';
import { defaultSettings, IPC_READONLY_KEYS, pickIpcWritable, sanitizeSettings, type Settings } from '../src/shared/settings';
import { parseMenuAction, HOME_ACTION_TYPES } from '../src/shared/popover';
import {
  DAY_MS,
  HINT_DAYS,
  HINT_INTERACTIONS,
  HINT_TAP_WINDOW_MS,
  SUPPORT_HINT_TAP,
  SUPPORT_HINT_TEXT,
  SUPPORT_LABEL,
  SUPPORT_PAGE_URL,
  supportHintDue,
  type SupportHintContext,
} from '../src/shared/support';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');
const PAGE = 'https://agentskilldeck.github.io/perch/support/';

/** A settings store in memory, with the methods installSupport and the tray use. */
function fakeStore(over: Partial<Settings> = {}) {
  let s: Settings = { ...defaultSettings(), ...over };
  const listeners = new Set<() => void>();
  return {
    flushes: 0,
    get: () => s,
    update(p: Partial<Settings>) {
      s = sanitizeSettings({ ...s, ...p }, s);
      for (const l of listeners) l();
      return s;
    },
    flushSync() {
      this.flushes++;
    },
    onChange(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
type FakeStore = ReturnType<typeof fakeStore>;

beforeEach(() => {
  openExternal.mockClear();
  built.length = 0;
});

describe('Support Perch ☕: the entries', () => {
  it('one label, the right page', () => {
    expect(SUPPORT_LABEL).toBe('Support Perch ☕');
    expect(SUPPORT_PAGE_URL).toBe(PAGE);
  });

  it('the tray (the pet’s right-click menu) has the item, just above Quit, and it opens the page', () => {
    const store = fakeStore();
    const support = installSupport({ store: store as never, quiet: () => false, meeting: () => false, petName: () => 'Mochi' });
    new PerchTray({
      store: store as never,
      packs: { list: () => [] } as never,
      pet: {
        currentPack: { manifest: { id: 'cat', type: 'procedural', name: 'Cat' }, builtIn: true },
        species: () => 'cat',
        petName: () => 'Mochi',
        agentSummary: () => [],
      } as never,
      iconsDir: '/nowhere',
      openSettings: () => {},
      openSupport: () => support.openSupportPage(),
    } as never);
    const menu = built.at(-1)!;
    const labels = menu.map((i) => i.label);
    const at = labels.indexOf(SUPPORT_LABEL);
    expect(at).toBeGreaterThan(0);
    expect(labels[at + 1]).toBe('Quit Perch');
    menu[at].click!();
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith(PAGE);
  });

  it('no openSupport, no item (nothing half-wired)', () => {
    new PerchTray({
      store: fakeStore() as never,
      packs: { list: () => [] } as never,
      pet: { currentPack: { manifest: { id: 'cat', type: 'procedural', name: 'Cat' }, builtIn: true }, species: () => 'cat', petName: () => 'Mochi', agentSummary: () => [] } as never,
      iconsDir: '/nowhere',
      openSettings: () => {},
    } as never);
    expect(built.at(-1)!.map((i) => i.label)).not.toContain(SUPPORT_LABEL);
  });

  it('the panel footer: a labelled ☕ button that sends the support-page link, which opens the page', async () => {
    const html = src('src/renderer/popover/index.html');
    expect(html).toMatch(/<button[^>]*id="support"[^>]*aria-label="Support Perch ☕"[^>]*><span class="em">☕<\/span><\/button>/);
    expect(html).toMatch(/class="foot-btn icon" id="support"/); // the round-two hover label reads aria-label
    expect(src('src/renderer/popover/main.ts')).toMatch(/\$\('support'\)\.addEventListener\('click', \(\) => act\(\{ type: 'supportLink', link: 'page' \}\)\)/);
    const a = parseMenuAction({ type: 'supportLink', link: 'page' });
    expect(a).toEqual({ type: 'supportLink', link: 'page' });
    const support = installSupport({ store: fakeStore() as never, quiet: () => false, meeting: () => false, petName: () => 'Mochi' });
    await support.openLink('page');
    expect(openExternal).toHaveBeenCalledWith(PAGE);
  });

  it('Den › About: a "Support Perch ☕" row whose button sends the same link (allowed from the Den)', () => {
    const html = src('src/renderer/settings/index.html');
    const about = html.slice(html.indexOf('data-pane="about"'));
    expect(about).toMatch(/<span class="label">Support Perch ☕<\/span>/);
    expect(about).toMatch(/id="about-support"/);
    expect(src('src/renderer/settings/support.ts')).toMatch(/\$\('about-support'\)\.addEventListener\('click', \(\) => open\('page'\)\)/);
    expect(parseMenuAction({ type: 'supportLink', link: 'page' }, HOME_ACTION_TYPES)).toEqual({ type: 'supportLink', link: 'page' });
  });

  it('no webview and no network: the app only hands the URL to the browser', () => {
    const main = src('src/main/support.ts');
    expect(main).not.toMatch(/\bfetch\(|net\.request|BrowserWindow|webview/);
    expect(main).toMatch(/shell\.openExternal\(SUPPORT_PAGE_URL\)/);
  });
});

describe('the one-time hint: the rules', () => {
  const T0 = Date.UTC(2026, 0, 1, 12);
  const ok: SupportHintContext = {
    now: T0 + HINT_DAYS * DAY_MS,
    firstRunAt: T0,
    taps: HINT_INTERACTIONS,
    hintsOn: true,
    shown: false,
    dismissed: false,
    quiet: false,
    streamerMode: false,
    busy: false,
  };

  it('14 days and 30 interactions, not before', () => {
    expect(HINT_DAYS).toBe(14);
    expect(HINT_INTERACTIONS).toBe(30);
    expect(supportHintDue(ok)).toBe(true);
    expect(supportHintDue({ ...ok, now: ok.now - 1 })).toBe(false);
    expect(supportHintDue({ ...ok, taps: HINT_INTERACTIONS - 1 })).toBe(false);
    expect(supportHintDue({ ...ok, firstRunAt: null })).toBe(false);
  });

  it('never twice, never with hints off, never after "Not now", never in Quiet or streamer mode, never while busy', () => {
    expect(supportHintDue({ ...ok, shown: true })).toBe(false);
    expect(supportHintDue({ ...ok, hintsOn: false })).toBe(false);
    expect(supportHintDue({ ...ok, dismissed: true })).toBe(false);
    expect(supportHintDue({ ...ok, quiet: true })).toBe(false);
    expect(supportHintDue({ ...ok, streamerMode: true })).toBe(false);
    expect(supportHintDue({ ...ok, busy: true })).toBe(false);
  });

  it('the line: short, warm, a treat not a guilt trip', () => {
    expect(SUPPORT_HINT_TEXT).toBe('If I make your day nicer, you can buy me a treat ☕');
  });

  it('settings: "Show support hints" defaults on and is the user’s; the shown flag is main’s alone', () => {
    const d = defaultSettings();
    expect(d.supportHints).toBe(true);
    expect(d.supportHintShown).toBe(false);
    expect(IPC_READONLY_KEYS).toContain('supportHintShown');
    expect(pickIpcWritable({ supportHints: false, supportHintShown: true })).toEqual({ supportHints: false });
    expect(sanitizeSettings({ supportHints: 'yes', supportHintShown: 1 }).supportHints).toBe(true);
    expect(src('src/renderer/settings/index.html')).toMatch(/<span class="label">Show support hints<\/span>[\s\S]{0,300}id="supportHints"/);
  });
});

describe('the one-time hint: in the app', () => {
  const START = Date.UTC(2026, 5, 1, 9);
  let store: FakeStore;
  let said: { text: string; tap: string }[];
  let busy: boolean;
  let quiet: boolean;

  const make = () =>
    installSupport({
      store: store as never,
      quiet: () => quiet,
      meeting: () => false,
      petName: () => 'Mochi',
      hintBusy: () => busy,
      sayHint: (text, tap) => said.push({ text, tap }),
    });
  const tap = (s: ReturnType<typeof make>, n: number) => {
    for (let i = 0; i < n; i++) {
      s.bump();
      vi.advanceTimersByTime(5000);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    store = fakeStore({ firstRunAt: START });
    said = [];
    busy = false;
    quiet = false;
  });
  afterEach(() => vi.useRealTimers());

  it('stays quiet before 14 days, however many taps', () => {
    const s = make();
    vi.setSystemTime(START + (HINT_DAYS - 1) * DAY_MS);
    tap(s, 100);
    expect(said).toEqual([]);
    expect(store.get().supportHintShown).toBe(false);
  });

  it('after 14 days, says it a few seconds after the 30th interaction, once, saved straight away', () => {
    const s = make();
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    tap(s, HINT_INTERACTIONS - 1);
    expect(said).toEqual([]);
    s.bump();
    expect(said).toEqual([]); // not on top of the tap's own reaction
    vi.advanceTimersByTime(5000);
    expect(said).toEqual([{ text: SUPPORT_HINT_TEXT, tap: SUPPORT_HINT_TAP }]);
    expect(store.get().supportHintShown).toBe(true);
    expect(store.flushes).toBe(1);
    tap(s, 200);
    vi.setSystemTime(START + 400 * DAY_MS);
    tap(s, 50);
    expect(said.length).toBe(1);
  });

  it('never again, even after a relaunch', () => {
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    tap(make(), HINT_INTERACTIONS);
    expect(said.length).toBe(1);
    const again = make();
    tap(again, 100);
    expect(said.length).toBe(1);
  });

  it('waits out Quiet, streamer mode and a busy pet, then says it once they pass', () => {
    const s = make();
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    quiet = true;
    tap(s, HINT_INTERACTIONS + 5);
    quiet = false;
    store.update({ streamerMode: true });
    tap(s, 5);
    store.update({ streamerMode: false });
    busy = true;
    tap(s, 5);
    expect(said).toEqual([]);
    expect(store.get().supportHintShown).toBe(false);
    busy = false;
    tap(s, 1);
    expect(said.length).toBe(1);
  });

  it('"Show support hints" off, or "Not now" on the thank-you card: no hint', () => {
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    store.update({ supportHints: false });
    tap(make(), 60);
    store.update({ supportHints: true, supportCard: { ...store.get().supportCard, dismissed: true } });
    tap(make(), 60);
    expect(said).toEqual([]);
  });

  it('a tap on the bubble opens the support page, once, and only right after it was said', () => {
    const s = make();
    expect(s.tapHint()).toBe(false); // never said: a stray tap opens nothing
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    tap(s, HINT_INTERACTIONS);
    expect(said.length).toBe(1);
    expect(s.tapHint()).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith(PAGE);
    expect(s.tapHint()).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('a tap long after the bubble has gone opens nothing', () => {
    const s = make();
    vi.setSystemTime(START + HINT_DAYS * DAY_MS);
    tap(s, HINT_INTERACTIONS);
    vi.advanceTimersByTime(HINT_TAP_WINDOW_MS + 1);
    expect(s.tapHint()).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('the overlay marks the bubble and reports a tap on it before the chat would open; main accepts only "support" and "whatsnew"', () => {
    const ov = src('src/renderer/overlay/main.ts');
    expect(ov).toMatch(/if \(msg\.tap\) bubbleEl\.dataset\.tap = msg\.tap;/);
    expect(ov.indexOf('perch.bubbleTap(')).toBeGreaterThan(0);
    expect(ov.indexOf('perch.bubbleTap(')).toBeLessThan(ov.indexOf('// the bubble is a message: tap to dismiss and answer'));
    const ipc = src('src/main/ipc.ts');
    expect(ipc).toMatch(/'overlay:bubble-tap'[\s\S]{0,120}if \(id === 'support'\) deps\.tapSupportHint\?\.\(\);\s*else if \(id === UPDATED_BUBBLE_TAP\) deps\.tapUpdatedBubble\?\.\(\);\s*\}\);/);
    expect(UPDATED_BUBBLE_TAP).toBe('whatsnew');
  });
});
