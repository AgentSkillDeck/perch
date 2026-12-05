import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  breakMinutes,
  CHEER_WAIT_MS,
  cheerLine,
  clampMinutes,
  clearDone,
  emptyFocus,
  FOCUS_AWAY_SEC,
  FOCUS_GAP_MS,
  FOCUS_TICK_MS,
  focusStatus,
  focusView,
  nextTickMs,
  parseFocus,
  remainingMs,
  setTodo,
  spendTreat,
  startFocus,
  stopFocus,
  streakNote,
  tickFocus,
  toggleTodo,
  type FocusData,
} from '../src/shared/focus.js';
import { FocusKeeper, CHEER_TYPING_SEC } from '../src/main/focus.js';
import { focusFlag, setFocusFlag } from '../src/main/focus-flag.js';
import { statusText } from '../src/shared/popover.js';
import { createPet, step, type DisplayInfo, type PetEnv } from '../src/shared/state-machine.js';

const MIN = 60_000;
// a fixed local noon, so day keys never straddle midnight by accident
const T0 = new Date(2026, 11, 5, 12, 0, 0).getTime();

/** tick every `every` ms for `ms`, with a constant idle reading */
function run(d: FocusData, from: number, ms: number, opts: { every?: number; idleSec?: number; locked?: boolean } = {}): { data: FocusData; now: number; events: string[] } {
  const every = opts.every ?? FOCUS_TICK_MS;
  let now = from;
  const events: string[] = [];
  while (now < from + ms) {
    now = Math.min(from + ms, now + every);
    const r = tickFocus(d, { now, idleSec: opts.idleSec ?? 0, locked: opts.locked });
    d = r.data;
    if (r.event) events.push(r.event);
  }
  return { data: d, now, events };
}

describe('focus: starting and timing', () => {
  it('a 25 minute session finishes after 25 minutes of focus, gives one treat and starts a 5 minute break', () => {
    let d = startFocus(emptyFocus(T0), 25, T0);
    const a = run(d, T0, 24 * MIN);
    expect(a.events).toEqual([]);
    expect(remainingMs(a.data.session, a.now)).toBe(MIN);
    const b = run(a.data, a.now, MIN);
    expect(b.events).toEqual(['focusDone']);
    d = b.data;
    expect(d.session?.phase).toBe('break');
    expect(d.session?.plannedMs).toBe(5 * MIN);
    expect(d.treats).toBe(1);
    expect(d.treatsEarned).toBe(1);
    expect(d.sessions).toBe(1);
    expect(d.today).toEqual({ day: '2026-12-05', sessions: 1, minutes: 25 });
    // the break runs on the wall clock, even while the user is away
    const c = run(d, b.now, 5 * MIN, { idleSec: 9999 });
    expect(c.events).toEqual(['breakDone']);
    expect(c.data.session).toBeNull();
  });

  it('minutes are clamped and breaks follow the length', () => {
    expect(clampMinutes(1)).toBe(5);
    expect(clampMinutes(37.4)).toBe(37);
    expect(clampMinutes(500)).toBe(120);
    for (const bad of [NaN, Infinity, '25', null, undefined]) expect(clampMinutes(bad)).toBeNull();
    expect(breakMinutes(25)).toBe(5);
    expect(breakMinutes(50)).toBe(10);
    expect(breakMinutes(5)).toBe(3);
    expect(breakMinutes(40)).toBe(8);
    expect(breakMinutes(120)).toBe(15);
    expect(startFocus(emptyFocus(T0), 9999, T0).session?.plannedMs).toBe(120 * MIN);
  });

  it('stopping earns nothing and leaves no session', () => {
    const a = run(startFocus(emptyFocus(T0), 25, T0), T0, 20 * MIN).data;
    const d = stopFocus(a);
    expect(d.session).toBeNull();
    expect(d.treats).toBe(0);
    expect(tickFocus(d, { now: T0 + 30 * MIN, idleSec: 0 })).toEqual({ data: d, event: null });
  });

  it('the next tick comes at the phase end when that is sooner than a regular tick', () => {
    const d = run(startFocus(emptyFocus(T0), 25, T0), T0, 25 * MIN - 5000).data;
    expect(nextTickMs(d.session, T0 + 25 * MIN - 5000)).toBe(5250);
    expect(nextTickMs(startFocus(emptyFocus(T0), 25, T0).session, T0)).toBe(FOCUS_TICK_MS);
    expect(nextTickMs(null, T0)).toBeNull();
  });
});

describe('focus: idle pause (powerMonitor idle time)', () => {
  it('walking away pauses the session and takes back the idle time already counted', () => {
    let d = startFocus(emptyFocus(T0), 25, T0);
    // 10 minutes of work
    let r = run(d, T0, 10 * MIN);
    d = r.data;
    // the user walks away: the idle reading grows tick by tick until it crosses the away threshold
    let now = r.now;
    let idle = 0;
    while (idle < FOCUS_AWAY_SEC) {
      now += FOCUS_TICK_MS;
      idle += FOCUS_TICK_MS / 1000;
      d = tickFocus(d, { now, idleSec: idle }).data;
    }
    expect(d.session?.away).toBe(true);
    // the minutes since they left do not count
    expect(d.session?.workedMs).toBe(10 * MIN);
    // 30 minutes away: still 10 minutes in
    for (let i = 0; i < 120; i++) {
      now += FOCUS_TICK_MS;
      idle += FOCUS_TICK_MS / 1000;
      d = tickFocus(d, { now, idleSec: idle }).data;
    }
    expect(d.session?.workedMs).toBe(10 * MIN);
    expect(focusView(d, now).session?.away).toBe(true);
    // back: only the seconds since the first input count
    now += FOCUS_TICK_MS;
    d = tickFocus(d, { now, idleSec: 4 }).data;
    expect(d.session?.away).toBe(false);
    expect(d.session?.workedMs).toBe(10 * MIN + 4000);
    r = run(d, now, 15 * MIN - 4000);
    expect(r.events).toEqual(['focusDone']);
  });

  it('short pauses (reading, thinking) keep counting', () => {
    const r = run(startFocus(emptyFocus(T0), 25, T0), T0, 25 * MIN, { idleSec: FOCUS_AWAY_SEC - 1 });
    expect(r.events).toEqual(['focusDone']);
  });

  it('a locked screen pauses it', () => {
    const d = run(startFocus(emptyFocus(T0), 25, T0), T0, 5 * MIN).data;
    const r = run(d, T0 + 5 * MIN, 30 * MIN, { locked: true });
    expect(r.data.session?.workedMs).toBe(5 * MIN);
    expect(r.data.session?.away).toBe(true);
    expect(r.events).toEqual([]);
  });
});

describe('focus: sleep, wake and clock changes', () => {
  it('a sleep (a long gap between ticks) is not counted', () => {
    let d = run(startFocus(emptyFocus(T0), 25, T0), T0, 10 * MIN).data;
    // the lid closes for an hour: no ticks, then the first tick after wake (idle reset by the wake)
    d = tickFocus(d, { now: T0 + 70 * MIN, idleSec: 1 }).data;
    expect(d.session?.workedMs).toBe(10 * MIN);
    expect(d.session?.phase).toBe('focus');
    const r = run(d, T0 + 70 * MIN, 15 * MIN);
    expect(r.events).toEqual(['focusDone']);
  });

  it('a gap just under the limit counts; just over does not', () => {
    const d = startFocus(emptyFocus(T0), 25, T0);
    expect(tickFocus(d, { now: T0 + FOCUS_GAP_MS, idleSec: 0 }).data.session?.workedMs).toBe(FOCUS_GAP_MS);
    expect(tickFocus(d, { now: T0 + FOCUS_GAP_MS + 1, idleSec: 0 }).data.session?.workedMs).toBe(0);
  });

  it('a clock set backwards credits nothing and never ends a session early', () => {
    const d = run(startFocus(emptyFocus(T0), 25, T0), T0, 10 * MIN).data;
    const back = tickFocus(d, { now: T0 - 60 * MIN, idleSec: 0 }).data;
    expect(back.session?.workedMs).toBe(10 * MIN);
    // the break, too: a clock set back does not stretch it past its planned length
    const brk = run(startFocus(emptyFocus(T0), 25, T0), T0, 25 * MIN).data;
    const b2 = tickFocus(brk, { now: T0 + 10 * MIN, idleSec: 0 }).data;
    expect(remainingMs(b2.session, T0 + 10 * MIN)).toBe(5 * MIN);
  });

  it('a session survives a quit (saved and parsed) without counting the time Perch was closed', () => {
    const d = run(startFocus(emptyFocus(T0), 50, T0), T0, 20 * MIN).data;
    const back = parseFocus(JSON.parse(JSON.stringify(d)), T0 + 3 * 60 * MIN);
    expect(back.session?.workedMs).toBe(20 * MIN);
    const t = tickFocus(back, { now: T0 + 3 * 60 * MIN, idleSec: 0 }).data;
    expect(t.session?.workedMs).toBe(20 * MIN);
  });
});

describe('focus: the gentle streak', () => {
  const finish = (d: FocusData, at: number) => run(startFocus(d, 25, at), at, 25 * MIN).data;
  it('counts days with a finished session; missed days pause it and never reset it', () => {
    let d = emptyFocus(T0);
    d = finish(d, T0);
    d = finish(d, T0 + 60 * MIN); // the same day again
    expect(d.focusDays).toBe(1);
    expect(d.today.sessions).toBe(2);
    d = finish(d, T0 + 24 * 60 * MIN); // the next day
    expect(d.focusDays).toBe(2);
    d = finish(d, T0 + 10 * 24 * 60 * MIN); // a week and more off: nothing lost
    expect(d.focusDays).toBe(3);
    expect(d.sessions).toBe(4);
    expect(d.treatsEarned).toBe(4);
  });
  it('across midnight the session counts for the day it ends', () => {
    const late = new Date(2026, 11, 5, 23, 50).getTime();
    const d = run(startFocus(emptyFocus(late), 25, late), late, 25 * MIN).data;
    expect(d.lastFocusDay).toBe('2026-12-06');
    expect(d.today.day).toBe('2026-12-06');
  });
  it('today rolls over at local midnight', () => {
    const d = run(startFocus(emptyFocus(T0), 25, T0), T0, 25 * MIN).data;
    expect(focusView(d, T0 + 24 * 60 * MIN).today).toEqual({ sessions: 0, minutes: 0 });
  });
  it('the copy never guilts', () => {
    expect(streakNote(0, 0)).toBe('');
    expect(streakNote(1, 1)).toBe('1 focus day together · 1 today 🌱');
    expect(streakNote(5, 0)).toBe('5 focus days together 🌱');
    const all = [streakNote(3, 0), streakNote(3, 2), ...Array.from({ length: 20 }, (_, i) => cheerLine(() => i / 20))];
    for (const line of all) expect(line).not.toMatch(/lost|broke|broken|miss|reset|fail|only|again\?/i);
  });
});

describe('focus: treats and to-dos', () => {
  it('a focus treat can be spent once per treat', () => {
    let d = run(startFocus(emptyFocus(T0), 25, T0), T0, 25 * MIN).data;
    let r = spendTreat(d);
    expect(r.ok).toBe(true);
    d = r.data;
    expect(d.treats).toBe(0);
    expect(d.treatsEarned).toBe(1);
    r = spendTreat(d);
    expect(r.ok).toBe(false);
  });

  it('up to three lines; text is cleaned; ticking reports only a fresh tick', () => {
    let d = emptyFocus(T0);
    d = setTodo(d, 0, '  Write the\tintro  ');
    d = setTodo(d, 2, 'x'.repeat(200));
    expect(setTodo(d, 3, 'nope')).toBe(d);
    expect(d.todos.map((t) => t.text)).toEqual(['Write the intro', '', 'x'.repeat(80)]);
    let r = toggleTodo(d, 0);
    expect(r.ticked).toBe(true);
    d = r.data;
    r = toggleTodo(d, 0);
    expect(r.ticked).toBe(false);
    expect(r.data.todos[0].done).toBe(false);
    expect(toggleTodo(d, 1).data).toBe(d); // an empty line cannot be ticked
    d = clearDone(d);
    expect(d.todos.map((t) => t.text)).toEqual(['', '', 'x'.repeat(80)]);
    d = setTodo(d, 2, '');
    expect(d.todos).toEqual([]); // an untouched list saves as []
    expect(focusView(d, T0).todos).toHaveLength(3);
  });

  it('a rewritten line is unticked', () => {
    let d = setTodo(emptyFocus(T0), 0, 'a');
    d = toggleTodo(d, 0).data;
    d = setTodo(d, 0, 'b');
    expect(d.todos[0]).toEqual({ text: 'b', done: false });
  });
});

describe('focus: parsing focus.json', () => {
  it('junk gives defaults; a bad session is dropped; numbers are sanitised', () => {
    for (const bad of [null, 7, 'x', [], {}]) expect(parseFocus(bad, T0)).toEqual(emptyFocus(T0));
    const d = parseFocus(
      {
        session: { phase: 'nap', minutes: 25, startedAt: T0, lastAt: T0 },
        todos: [{ text: 'a\u0007b', done: true }, { text: '', done: true }, 'junk', { text: 'four' }],
        treats: -3,
        treatsEarned: 'lots',
        sessions: 2.7,
        focusDays: 4,
        lastFocusDay: 'yesterday',
        today: { day: '2026-12-05', sessions: 2, minutes: 50 },
      },
      T0,
    );
    expect(d.session).toBeNull();
    expect(d.todos).toEqual([{ text: 'a b', done: true }]);
    expect(d.treats).toBe(0);
    expect(d.treatsEarned).toBe(0);
    expect(d.sessions).toBe(2);
    expect(d.focusDays).toBe(4);
    expect(d.lastFocusDay).toBeNull();
    expect(d.today).toEqual({ day: '2026-12-05', sessions: 2, minutes: 50 });
    // a session from the far future or with more work than planned is cut back to something sane
    expect(parseFocus({ session: { phase: 'focus', minutes: 25, startedAt: T0 + 864e5, lastAt: T0 } }, T0).session).toBeNull();
    expect(parseFocus({ session: { phase: 'focus', minutes: 25, startedAt: T0, lastAt: T0, workedMs: 1e12 } }, T0).session?.workedMs).toBe(25 * MIN);
  });
});

describe('focus: the popover header', () => {
  const fmt = () => '14:25';
  it('names the session and stays gentle', () => {
    expect(focusStatus('Mochi', { phase: 'focus', minutes: 25, leftMin: 10, endsAt: 0, away: false }, fmt)).toEqual({
      title: 'Mochi is working alongside you 📖',
      caption: 'Focus until about 14:25. Quiet till then.',
    });
    expect(focusStatus('Mochi', { phase: 'focus', minutes: 25, leftMin: 10, endsAt: 0, away: true }, fmt)?.caption).toBe('Paused while you are away.');
    expect(focusStatus('Mochi', { phase: 'break', minutes: 25, leftMin: 3, endsAt: 0, away: false }, fmt)?.title).toBe('Break time with Mochi ☕');
    expect(focusStatus('Mochi', null, fmt)).toBeNull();
  });
  it('statusText shows the session ahead of mood and agents, but pause and shy still win', () => {
    const base = { name: 'Mochi', mode: 'idle', mood: 'content', paused: false, shy: false, quietUntil: null, quietHours: false, sounds: true, volume: 0.6, workingAgent: { agent: 'Claude Code' }, agentCount: 1, now: T0, time: fmt };
    const focus = { phase: 'focus' as const, minutes: 25, leftMin: 10, endsAt: T0 + 10 * MIN, away: false };
    expect(statusText({ ...base, focus }).title).toBe('Mochi is working alongside you 📖');
    expect(statusText({ ...base, focus }).tone).toBe('busy');
    expect(statusText({ ...base, focus, paused: true }).tone).toBe('paused');
    expect(statusText({ ...base, focus, shy: true }).title).toBe('Mochi is hiding 🙈');
    expect(statusText({ ...base, focus: null }).title).toBe('Mochi is watching Claude Code 👀');
  });
});

describe('focus: the calm sit (state machine)', () => {
  const display: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 } as DisplayInfo;
  const env = (focus: boolean): PetEnv => ({
    displays: [display], width: 96, height: 96, walkSpeed: 60, runSpeed: 200, walkAround: true, sleepWhenIdle: false, idleToSleepMs: 60_000,
    chaseCursor: true, cursor: { x: 1200, y: 400 }, paused: false, travelAllowed: true, focus, nowMs: T0,
  });
  it('during focus the pet only sits, in long stretches, and never walks or chases', () => {
    let s = createPet([display]);
    const modes = new Set<string>();
    let rnd = 0;
    const rng = () => ((rnd = (rnd * 9301 + 49297) % 233280), rnd / 233280);
    for (let i = 0; i < 3000; i++) {
      s = step(s, 100, env(true), rng).state;
      if (s.mode !== 'fall') modes.add(s.mode);
    }
    expect([...modes].every((m) => m === 'idle' || m === 'sit')).toBe(true);
    expect(modes.has('sit')).toBe(true);
    // without focus the same pet soon wanders off
    let w = createPet([display]);
    const seen = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      w = step(w, 100, env(false), rng).state;
      seen.add(w.mode);
    }
    expect(seen.has('walk') || seen.has('run')).toBe(true);
  });
});

describe('FocusKeeper (main): one timer, only while needed; cheer waits for a pause in typing', () => {
  function keeper(opts: { file?: string; idle?: () => number } = {}) {
    let now = T0;
    let idle = 0;
    const timers: { fn: () => void; at: number; id: number }[] = [];
    let id = 0;
    const calls = { cheer: 0, todo: 0, treat: 0, change: 0 };
    const k = new FocusKeeper({
      file: opts.file,
      idleSec: opts.idle ?? (() => idle),
      now: () => now,
      cheer: () => calls.cheer++,
      todoTicked: () => calls.todo++,
      feedTreat: () => calls.treat++,
      onChange: () => calls.change++,
      setTimeout: (fn, ms) => {
        timers.push({ fn, at: now + ms, id: ++id });
        return id;
      },
      clearTimeout: (h) => {
        const i = timers.findIndex((t) => t.id === h);
        if (i >= 0) timers.splice(i, 1);
      },
    });
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    };
    return { k, calls, timers, advance, setIdle: (v: number) => (idle = v), now: () => now };
  }

  it('no session: no timer at all', () => {
    const t = keeper();
    expect(t.timers).toHaveLength(0);
    t.k.setTodo(0, 'Tidy the desk');
    expect(t.timers).toHaveLength(0);
    t.k.destroy();
  });

  it('runs a session, sets the household quiet flag, cheers once after typing stops, then goes idle', () => {
    const t = keeper();
    t.k.start(25);
    expect(focusFlag()).toBe('on');
    expect(t.timers).toHaveLength(1);
    t.setIdle(1); // typing away
    t.advance(25 * MIN + 1000);
    expect(t.k.snapshot().treats).toBe(1);
    expect(focusFlag()).toBe('off'); // the break is not quiet time
    expect(t.calls.cheer).toBe(0); // still typing: the cheer waits
    t.setIdle(CHEER_TYPING_SEC);
    t.advance(6000);
    expect(t.calls.cheer).toBe(1);
    t.advance(10 * MIN);
    expect(t.k.snapshot().session).toBeNull();
    expect(t.calls.cheer).toBe(1);
    expect(t.timers).toHaveLength(0);
    t.k.destroy();
  });

  it('a cheer that waits too long is dropped (the treat stays)', () => {
    const t = keeper();
    t.k.start(5);
    t.setIdle(0);
    t.advance(5 * MIN + 1000);
    t.advance(CHEER_WAIT_MS + 30_000);
    t.setIdle(60);
    t.advance(60_000);
    expect(t.calls.cheer).toBe(0);
    expect(t.k.snapshot().treats).toBe(1);
    t.k.destroy();
  });

  it('walking away flips the flag to away and back', () => {
    const t = keeper();
    t.k.start(25);
    t.setIdle(FOCUS_AWAY_SEC + 10);
    t.advance(FOCUS_TICK_MS);
    expect(focusFlag()).toBe('away');
    t.setIdle(0);
    t.advance(FOCUS_TICK_MS);
    expect(focusFlag()).toBe('on');
    t.k.stop();
    expect(focusFlag()).toBe('off');
    t.k.destroy();
  });

  it('lock and sleep pause it; the time locked is not counted', () => {
    const t = keeper();
    t.k.start(25);
    t.advance(5 * MIN);
    t.k.setLocked(true);
    t.advance(60 * MIN);
    t.k.setLocked(false);
    expect(t.k.snapshot().session?.workedMs).toBe(5 * MIN);
    expect(t.k.snapshot().session?.away).toBe(false);
    t.k.destroy();
  });

  it('to-dos: a fresh tick makes the pet happy; treats feed the pet', () => {
    const t = keeper();
    t.k.setTodo(0, 'Email Alex');
    t.k.toggleTodo(0);
    t.k.toggleTodo(0);
    expect(t.calls.todo).toBe(1);
    expect(t.k.giveTreat()).toBe(false);
    t.k.start(5);
    t.advance(5 * MIN + 1000);
    expect(t.k.giveTreat()).toBe(true);
    expect(t.calls.treat).toBe(1);
    t.k.destroy();
  });

  it('saves to focus.json and picks a session back up on the next launch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-focus-'));
    const file = join(dir, 'focus.json');
    const a = keeper({ file });
    a.k.setTodo(1, 'Read chapter 3');
    a.k.start(50);
    a.advance(10 * MIN);
    a.k.destroy(); // flushes
    const saved = JSON.parse(readFileSync(file, 'utf8')) as FocusData;
    expect(saved.todos[1].text).toBe('Read chapter 3');
    expect(saved.session?.phase).toBe('focus');
    const b = keeper({ file });
    expect(b.k.snapshot().session?.workedMs).toBe(10 * MIN);
    expect(focusFlag()).toBe('on');
    expect(b.timers).toHaveLength(1);
    b.k.destroy();
    writeFileSync(file, '{not json');
    const c = keeper({ file });
    expect(c.k.snapshot().session).toBeNull();
    c.k.destroy();
    setFocusFlag('off');
  });
});

describe('focus: wiring (source checks, the controller needs Electron)', () => {
  const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  it('a running session is quiet for everything unprompted, but the agent Allow bubble and notifications stay', () => {
    const pc = src('src/main/pet-controller.ts');
    expect(pc).toMatch(/dnd\(now = Date\.now\(\)\): boolean \{\s*return this\.manualQuiet\(now\) \|\| focusFlag\(\) !== 'off';/);
    expect(pc).toMatch(/canAsk[\s\S]{0,200}!this\.manualQuiet\(now\)/);
    expect(pc).toMatch(/if \(this\.focusing\(\)\) return null;/);
  });
  it('the Focus section is opt-in', async () => {
    const { MENU_SECTIONS, DEFAULT_MENU_SECTIONS } = await import('../src/shared/menu-sections.js');
    expect(MENU_SECTIONS.find((s) => s.id === 'focus')?.defaultOn).toBe(false);
    expect(DEFAULT_MENU_SECTIONS).not.toContain('focus');
  });
});
