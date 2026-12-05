/**
 * The second polish pass: Look & name vs Pets, the once-only gestures hint, labels for the popover's icon-only
 * footer buttons, the Home agents tile that no longer truncates, and shortcuts written the macOS way on a Mac.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { accelLabel } from '../src/shared/accel-label.js';
import { formatWatched, formatWatchedShort } from '../src/shared/day-stats.js';
import { gesturesHintLine, INTRO_GESTURES_DELAY_MS, introAfterDrag, introStep, sanitizeIntroStage, type IntroCtx } from '../src/shared/first-hello.js';
import { SETTINGS_PANES } from '../src/shared/settings-panes.js';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('Den sidebar: the two pet panes no longer share a name', () => {
  it('"Look & name" (species, colour, name) sits beside "Pets" (add, size, send home); the pane id is unchanged', () => {
    const label = (id: string) => SETTINGS_PANES.find((p) => p.id === id)?.label;
    expect(label('pet')).toBe('Look & name');
    expect(label('pets')).toBe('Pets');
    expect(src('src/renderer/settings/index.html')).toMatch(/<h1>Look &amp; name<\/h1>/);
  });
});

describe('first run: the gestures hint, once', () => {
  const T0 = 1_000_000;
  const open: IntroCtx = { now: T0, startedAt: T0, hintAt: null, gatesOpen: true, bubbles: true };

  it('comes after the toys hint, then the introduction is over', () => {
    const at = T0 + INTRO_GESTURES_DELAY_MS;
    expect(introStep('gestures', { ...open, now: at - 1, hintAt: at })).toEqual({ say: null, stage: 'gestures' });
    expect(introStep('gestures', { ...open, now: at, hintAt: at })).toEqual({ say: 'gestures', stage: 'done' });
    expect(introStep('done', { ...open, now: at * 2, hintAt: at })).toEqual({ say: null, stage: 'done' });
  });

  it('waits behind a closed gate and ends quietly with bubbles off', () => {
    expect(introStep('gestures', { ...open, gatesOpen: false, now: T0 * 2, hintAt: T0 })).toEqual({ say: null, stage: 'gestures' });
    expect(introStep('gestures', { ...open, bubbles: false, now: T0 * 2, hintAt: T0 })).toEqual({ say: null, stage: 'done' });
  });

  it('a drag before it means they found it: the hint never comes; earlier stages are untouched', () => {
    expect(introAfterDrag('gestures')).toBe('done');
    expect(introAfterDrag('hello')).toBe('hello');
    expect(introAfterDrag('hint')).toBe('hint');
    expect(introAfterDrag('done')).toBe('done');
  });

  it('the stage survives a relaunch; older pets (no stage) never see it', () => {
    expect(sanitizeIntroStage('gestures')).toBe('gestures');
    expect(sanitizeIntroStage(undefined)).toBe('done');
  });

  it('the line names throw, hold and rub, and fits a bubble', () => {
    const l = gesturesHintLine();
    expect(l).toMatch(/throw/);
    expect(l).toMatch(/[Hh]old/);
    expect(l).toMatch(/rub/);
    expect(l.length).toBeLessThanOrEqual(80);
  });

  it('the controller says it after the toys hint and skips it on a drag', () => {
    const pc = src('src/main/pet-controller.ts');
    expect(pc).toMatch(/r\.say === 'hint'\) \{\s*this\.introHintAt = now \+ INTRO_GESTURES_DELAY_MS;/);
    expect(pc).toMatch(/r\.say === 'gestures'\) \{\s*this\.say\(\{ text: gesturesHintLine\(\) \}\);/);
    expect(pc).toMatch(/case 'dragStart':[\s\S]{0,200}introAfterDrag\(this\.intro\)/);
  });
});

describe('popover footer: icon-only buttons say what they do', () => {
  it('every icon button has an aria-label, and the CSS shows it on hover and keyboard focus', () => {
    const html = src('src/renderer/popover/index.html');
    const icons = [...html.matchAll(/<button[^>]*class="foot-btn icon"[^>]*>/g)].map((m) => m[0]);
    expect(icons.length).toBeGreaterThanOrEqual(5);
    for (const b of icons) expect(b, b).toMatch(/aria-label="[^"]+"/);
    const css = src('src/renderer/popover/popover.css');
    expect(css).toMatch(/\.foot-btn\.icon::after \{[\s\S]*?content: attr\(aria-label\);/);
    expect(css).toMatch(/\.foot-btn\.icon:hover::after,\s*\.foot-btn\.icon:focus-visible::after/);
    // Pause / Resume keeps its label current
    expect(src('src/renderer/popover/main.ts')).toMatch(/pause\.setAttribute\('aria-label', pause\.title\)/);
  });
});

describe('Home: the agents tile fits', () => {
  it('formatWatchedShort stays within about 7 characters', () => {
    expect(formatWatchedShort(0)).toBe('0m');
    expect(formatWatchedShort(30_000)).toBe('<1m');
    expect(formatWatchedShort(12 * 60_000)).toBe('12m');
    expect(formatWatchedShort(65 * 60_000)).toBe('1h 5m');
    expect(formatWatchedShort(120 * 60_000)).toBe('2h');
    expect(formatWatchedShort((12 * 60 + 59) * 60_000)).toBe('12h 59m');
    for (const m of [0, 0.5, 1, 59, 61, 600, 779, 1439]) expect(formatWatchedShort(m * 60_000).length).toBeLessThanOrEqual(7);
  });

  it('the tile shows the short form and keeps the full wording as its tooltip', () => {
    const home = src('src/renderer/settings/home.ts');
    expect(home).toMatch(/formatWatchedShort\(s\.agentMs\), 'with agents', `\$\{formatWatched\(s\.agentMs\)\} with agents`/);
    expect(formatWatched(30_000)).toBe('under a minute');
  });
});

describe('shortcuts are written the way the OS writes them', () => {
  it('accelLabel', () => {
    expect(accelLabel('Control+Alt+T', 'darwin')).toBe('⌃⌥T');
    expect(accelLabel('Control+Alt+Space', 'darwin')).toBe('⌃⌥Space');
    expect(accelLabel('CommandOrControl+Shift+p', 'darwin')).toBe('⌘⇧P');
    expect(accelLabel('Control+Alt+T', 'win32')).toBe('Ctrl+Alt+T');
    expect(accelLabel('Control+Alt+Space', 'linux')).toBe('Ctrl+Alt+Space');
    expect(accelLabel('', 'darwin')).toBe('');
  });

  it('the Den marks its fixed shortcuts and the talk shortcut goes through accelLabel', () => {
    const html = src('src/renderer/settings/index.html');
    expect(html).toMatch(/<kbd data-accel="Control\+Alt\+T">/);
    expect(html).toMatch(/<kbd data-accel="Control\+Alt\+Q">/);
    expect(src('src/renderer/settings/main.ts')).toMatch(/accelLabel\(s\.micShortcut, next\.platform\)/);
  });
});
