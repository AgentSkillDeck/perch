/**
 * Low Power Mode (and a low battery) must not starve the updater: only the frequent automatic checks are skipped,
 * the check still runs once a day (and at launch when the last success is a day old), a failing one never loops, and
 * the automatic restart after an update has no power rule at all. Found on 6 Dec 2026: 0.1.14 in Low Power Mode
 * logged "automatic check skipped (low-power-mode); retrying in 30 min" for ever and never checked.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultSettings, IPC_READONLY_KEYS, migrate, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';
import {
  autoCheckPlan,
  autoRestartDecision,
  checkSkipReason,
  FIRST_CHECK_DELAY_MS,
  nextCheckDelay,
  POWER_FLOOR_RETRY_MS,
  POWER_SKIP_MAX_AGE_MS,
  roughDuration,
  SKIPPED_RETRY_MS,
  type AutoCheckInput,
  type SkipContext,
  type SkipReason,
} from '../src/shared/updates.js';

const src = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');
const H = 60 * 60_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const plan = (p: Partial<AutoCheckInput>) => autoCheckPlan({ reason: 'low-power-mode', now: T0, lastOkAt: null, lastFloorTryAt: null, ...p });

/**
 * The updater's autoCheck loop (src/main/updater.ts) over wall-clock time: a skip and a daily check look again in
 * 30 min, a normal check waits the regular ~6 h. `ok(at)` says whether a check at that time reaches GitHub. Timers
 * count awake time only: `asleep(at)` gives the wall-clock time the machine wakes again, or null when awake.
 */
function simulate(opts: {
  days: number;
  reason: (at: number) => SkipReason | null;
  ok: (at: number) => boolean;
  lastOkAt?: number | null;
  rand?: () => number;
  asleep?: (at: number) => number | null;
}) {
  let lastOkAt = opts.lastOkAt ?? null;
  let lastFloorTryAt: number | null = null;
  let at = T0 + FIRST_CHECK_DELAY_MS; // launch
  const checks: { at: number; ok: boolean; why: string }[] = [];
  const end = T0 + opts.days * DAY;
  let ticks = 0;
  while (at < end) {
    const wake = opts.asleep?.(at) ?? null;
    if (wake !== null) {
      at = wake;
      continue;
    }
    ticks++;
    const p = autoCheckPlan({ reason: opts.reason(at), now: at, lastOkAt, lastFloorTryAt });
    if (!p.run) {
      at += SKIPPED_RETRY_MS;
      continue;
    }
    if (p.why === 'daily') lastFloorTryAt = at;
    const ok = opts.ok(at);
    if (ok) lastOkAt = at;
    checks.push({ at, ok, why: p.why });
    at += p.why === 'daily' ? SKIPPED_RETRY_MS : nextCheckDelay(opts.rand ? opts.rand() : 0.5);
  }
  return { checks, ticks };
}

describe('autoCheckPlan: power-saving states skip only the frequent checks', () => {
  it('runs normally when nothing skips', () => {
    expect(autoCheckPlan({ reason: null, now: T0, lastOkAt: T0 - 1000, lastFloorTryAt: T0 - 1000 })).toEqual({ run: true, why: 'normal' });
  });

  it('Low Power Mode with a recent successful check skips and says when the daily check is due', () => {
    expect(plan({ lastOkAt: T0 - 3 * H })).toEqual({ run: false, reason: 'low-power-mode', dueInMs: 21 * H });
  });

  it('Low Power Mode with the last success a day old runs the daily check', () => {
    expect(POWER_SKIP_MAX_AGE_MS).toBe(DAY);
    expect(plan({ lastOkAt: T0 - DAY })).toEqual({ run: true, why: 'daily', reason: 'low-power-mode', ageMs: DAY });
    expect(plan({ lastOkAt: T0 - DAY + 1 }).run).toBe(false);
  });

  it('never checked (an upgrade from 0.1.14, which kept no record) runs the check', () => {
    expect(plan({ lastOkAt: null })).toEqual({ run: true, why: 'daily', reason: 'low-power-mode', ageMs: null });
  });

  it('a low battery gets the same once-a-day floor (Windows battery saver turns on at 20 % by default)', () => {
    const ctx: SkipContext = { onBattery: true, batteryPercent: 12, lowPowerMode: false, dnd: false, shy: false };
    expect(checkSkipReason(ctx)).toBe('low-battery');
    expect(plan({ reason: 'low-battery', lastOkAt: T0 - 2 * H }).run).toBe(false);
    expect(plan({ reason: 'low-battery', lastOkAt: T0 - 25 * H })).toMatchObject({ run: true, why: 'daily' });
  });

  it('Quiet (DND) and shy still always skip: they are not about power', () => {
    for (const reason of ['quiet', 'shy'] as const) {
      expect(plan({ reason, lastOkAt: null })).toEqual({ run: false, reason, dueInMs: null });
      expect(plan({ reason, lastOkAt: T0 - 30 * DAY })).toEqual({ run: false, reason, dueInMs: null });
    }
  });

  it('a failed daily check waits 6 h before the next try, even though the last success stays stale', () => {
    expect(POWER_FLOOR_RETRY_MS).toBe(6 * H);
    expect(plan({ lastOkAt: T0 - 3 * DAY, lastFloorTryAt: T0 - 2 * H })).toEqual({ run: false, reason: 'low-power-mode', dueInMs: 4 * H });
    expect(plan({ lastOkAt: T0 - 3 * DAY, lastFloorTryAt: T0 - 6 * H }).run).toBe(true);
  });

  it('a timestamp from the future (the clock moved back) counts as stale, so it can never block for ever', () => {
    expect(plan({ lastOkAt: T0 + 365 * DAY })).toMatchObject({ run: true, why: 'daily' });
    expect(plan({ lastOkAt: T0 - 2 * DAY, lastFloorTryAt: T0 + DAY })).toMatchObject({ run: true, why: 'daily' });
    expect(plan({ lastOkAt: NaN })).toMatchObject({ run: true, why: 'daily' });
  });
});

describe('Low Power Mode on for days', () => {
  it('still checks at least once in every 24 h (and well under the 4 a day of mains power)', () => {
    for (const rand of [() => 0, () => 0.5, () => 0.999, Math.random]) {
      const { checks } = simulate({ days: 7, reason: () => 'low-power-mode', ok: () => true, lastOkAt: T0 - 2 * H, rand });
      expect(checks.length).toBeGreaterThanOrEqual(6);
      expect(checks.length).toBeLessThanOrEqual(8);
      const times = [T0, ...checks.map((c) => c.at)];
      for (let k = 1; k < times.length; k++) expect(times[k] - times[k - 1]).toBeLessThanOrEqual(DAY + SKIPPED_RETRY_MS);
      expect(T0 + 7 * DAY - times[times.length - 1]).toBeLessThanOrEqual(DAY + SKIPPED_RETRY_MS);
      expect(checks.every((c) => c.why === 'daily')).toBe(true);
    }
  });

  it('at launch: checks within the first minute when the last success is over a day old', () => {
    const { checks } = simulate({ days: 1, reason: () => 'low-power-mode', ok: () => true, lastOkAt: T0 - 30 * H });
    expect(checks[0].at - T0).toBe(FIRST_CHECK_DELAY_MS);
  });

  it('at launch: a fresh success (2 h ago) is not checked again until the day is up', () => {
    const { checks } = simulate({ days: 1, reason: () => 'low-power-mode', ok: () => true, lastOkAt: T0 - 2 * H });
    expect(checks).toHaveLength(1);
    expect(checks[0].at - T0).toBeGreaterThanOrEqual(22 * H);
    expect(checks[0].at - T0).toBeLessThanOrEqual(22 * H + SKIPPED_RETRY_MS);
  });

  it('no tight loop when every check fails (offline for 3 days): at most 4 tries a day, never one per 30 min', () => {
    const { checks, ticks } = simulate({ days: 3, reason: () => 'low-power-mode', ok: () => false, lastOkAt: T0 - 10 * DAY });
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.length).toBeLessThanOrEqual(3 * 4 + 1);
    for (let k = 1; k < checks.length; k++) expect(checks[k].at - checks[k - 1].at).toBeGreaterThanOrEqual(POWER_FLOOR_RETRY_MS - 30 * 60_000);
    // the 30 min looks are only a power-state read; there are about 48 a day of those, not more
    expect(ticks).toBeLessThanOrEqual(3 * 48 + checks.length + 1);
  });

  it('after a failed spell it goes back to once a day as soon as a check gets through', () => {
    const online = T0 + DAY;
    const { checks } = simulate({ days: 5, reason: () => 'low-power-mode', ok: (at) => at >= online, lastOkAt: T0 - 10 * DAY });
    const after = checks.filter((c) => c.at >= online + 6 * H);
    expect(after.every((c) => c.ok)).toBe(true);
    for (let k = 1; k < after.length; k++) expect(after[k].at - after[k - 1].at).toBeGreaterThanOrEqual(DAY);
  });

  it('a laptop awake only 2 h a day (asleep from 11:00 to 09:00) still checks on each of those days', () => {
    // awake 09:00-11:00 UTC; T0 is 12:00, so the first look after launch already finds it asleep
    const asleep = (at: number) => {
      const t = ((at % DAY) + DAY) % DAY;
      if (t >= 9 * H && t < 11 * H) return null;
      return at - t + (t < 9 * H ? 9 * H : DAY + 9 * H);
    };
    const { checks } = simulate({ days: 7, reason: () => 'low-power-mode', ok: () => true, lastOkAt: T0 - 2 * H, asleep });
    expect(checks.length).toBeGreaterThanOrEqual(6);
    for (let k = 1; k < checks.length; k++) expect(checks[k].at - checks[k - 1].at).toBeLessThanOrEqual(DAY + 2 * H);
  });

  it('when Low Power Mode turns off the regular ~6 h checks come back within 30 min', () => {
    const off = T0 + 2 * DAY + 3 * H;
    const { checks } = simulate({ days: 3, reason: (at) => (at < off ? 'low-power-mode' : null), ok: () => true, lastOkAt: T0 - H });
    const firstNormal = checks.find((c) => c.why === 'normal')!;
    expect(firstNormal.at - off).toBeLessThanOrEqual(SKIPPED_RETRY_MS);
    const later = checks.filter((c) => c.at > firstNormal.at);
    expect(later.length).toBeGreaterThanOrEqual(3);
  });
});

describe('the automatic restart after an update is allowed in Low Power Mode', () => {
  it('the restart decision has no power input: an idle user gets the restart', () => {
    expect(autoRestartDecision({ enabled: true, mode: 'auto', status: 'ready', version: '0.1.16', triedFor: null, waitedMs: 0, idleSec: 120, blockers: [] })).toEqual({ action: 'restart', why: 'idle' });
    const restartSrc = src('src/main/auto-restart.ts');
    expect(restartSrc).not.toMatch(/lowPower|low-power|powerProfile|isOnBatteryPower|battery/i);
  });

  it('the updater only gates the check on power, never the restart', () => {
    const u = src('src/main/updater.ts');
    const autoCheck = u.slice(u.indexOf('private async autoCheck'), u.indexOf('private logSkip'));
    expect(autoCheck).toContain('autoCheckPlan(');
    expect(autoCheck).not.toContain('retrying in 30 min');
    const restartPart = u.slice(u.indexOf('this.auto = new AutoRestarter'), u.indexOf('const s = deps.store.get();\n    this.state'));
    expect(restartPart).not.toMatch(/powerContext|lowPower|checkSkipReason/);
  });
});

describe('updater.log and the stored last success', () => {
  it('logs the decision both ways', () => {
    const u = src('src/main/updater.ts');
    expect(u).toMatch(/automatic check runs in spite of \$\{plan\.reason\}/);
    expect(u).toMatch(/only the once-a-day check runs, due in about/);
    expect(roughDuration(26 * H)).toBe('26 h');
    expect(roughDuration(45 * 60_000)).toBe('45 min');
  });

  it('records a success on an answer from GitHub only, never on an error', () => {
    const u = src('src/main/updater.ts');
    const notAvail = u.slice(u.indexOf("u.on('update-not-available'"), u.indexOf("u.on('download-progress'"));
    expect(notAvail).toContain('this.noteCheckOk()');
    const avail = u.slice(u.indexOf('private onAvailable'), u.indexOf('private onDownloaded'));
    expect(avail).toContain('this.noteCheckOk()');
    const err = u.slice(u.indexOf("u.on('error'"), u.indexOf("this.set({ status: 'idle', mode"));
    expect(err).not.toContain('noteCheckOk');
  });

  it('lastUpdateCheckOkAt: none by default, main-owned, sanitised, kept by migrate', () => {
    expect(defaultSettings().lastUpdateCheckOkAt).toBeNull();
    expect(IPC_READONLY_KEYS).toContain('lastUpdateCheckOkAt');
    expect(pickIpcWritable({ lastUpdateCheckOkAt: 1 })).toEqual({});
    expect(sanitizeSettings({ lastUpdateCheckOkAt: T0 }).lastUpdateCheckOkAt).toBe(T0);
    expect(sanitizeSettings({ lastUpdateCheckOkAt: 'yesterday' }).lastUpdateCheckOkAt).toBeNull();
    expect(sanitizeSettings({ lastUpdateCheckOkAt: -5 }).lastUpdateCheckOkAt).toBeNull();
    const saved = { ...defaultSettings(), lastUpdateCheckOkAt: T0 };
    expect(migrate(JSON.parse(JSON.stringify(saved))).lastUpdateCheckOkAt).toBe(T0);
  });
});
