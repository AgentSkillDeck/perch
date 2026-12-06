/**
 * Quiet (manual Do Not Disturb, the tray's Quiet, quiet hours) gets the Low Power Mode rule: it skips only the
 * frequent automatic checks, the daily check and its download still run silently (once the last success is 24 h old,
 * at launch too), no update notification or bubble shows while it is on, and the automatic restart waits until Quiet
 * ends or the user is away.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoRestarter } from '../src/main/auto-restart.js';
import {
  AUTO_RESTART_HARD_DEADLINE_MS,
  AUTO_RESTART_IDLE_SEC,
  AUTO_RESTART_POLL_MS,
  AUTO_RESTART_SOFT_DEADLINE_MS,
  autoCheckPlan,
  autoRestartDecision,
  checkSkipReason,
  DAILY_FLOOR_REASONS,
  FIRST_CHECK_DELAY_MS,
  isQuiet,
  nextCheckDelay,
  POWER_FLOOR_RETRY_MS,
  PROMPT_RETRY_MS,
  promptHeldBack,
  SKIPPED_RETRY_MS,
  type AutoRestartInput,
  type SkipContext,
  type SkipReason,
} from '../src/shared/updates.js';

const src = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');
const H = 60 * 60_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const calm: SkipContext = { onBattery: false, batteryPercent: null, lowPowerMode: false, dnd: false, quietHours: false, shy: false };

/** The updater's autoCheck loop (src/main/updater.ts): a skip or a daily check looks again in 30 min, a normal check in ~6 h. */
function simulate(opts: { days: number; reason: (at: number) => SkipReason | null; ok?: (at: number) => boolean; lastOkAt?: number | null }) {
  let lastOkAt = opts.lastOkAt ?? null;
  let lastFloorTryAt: number | null = null;
  let at = T0 + FIRST_CHECK_DELAY_MS;
  const checks: { at: number; ok: boolean; why: string }[] = [];
  while (at < T0 + opts.days * DAY) {
    const p = autoCheckPlan({ reason: opts.reason(at), now: at, lastOkAt, lastFloorTryAt });
    if (!p.run) {
      at += SKIPPED_RETRY_MS;
      continue;
    }
    if (p.why === 'daily') lastFloorTryAt = at;
    const ok = opts.ok ? opts.ok(at) : true;
    if (ok) lastOkAt = at;
    checks.push({ at, ok, why: p.why });
    at += p.why === 'daily' ? SKIPPED_RETRY_MS : nextCheckDelay(0.5);
  }
  return checks;
}

describe('Quiet skips only the frequent checks', () => {
  it('manual Quiet and quiet hours both count as quiet; shy still comes first', () => {
    expect(checkSkipReason({ ...calm, dnd: true })).toBe('quiet');
    expect(checkSkipReason({ ...calm, quietHours: true })).toBe('quiet');
    expect(checkSkipReason({ ...calm, dnd: true, lowPowerMode: true })).toBe('quiet');
    expect(checkSkipReason({ ...calm, dnd: true, shy: true })).toBe('shy');
    expect(DAILY_FLOOR_REASONS).toContain('quiet');
    expect(DAILY_FLOOR_REASONS).not.toContain('shy');
  });

  it('a recent success skips; a day-old one (or none, at launch) runs the daily check', () => {
    expect(autoCheckPlan({ reason: 'quiet', now: T0, lastOkAt: T0 - 3 * H, lastFloorTryAt: null })).toEqual({ run: false, reason: 'quiet', dueInMs: 21 * H });
    expect(autoCheckPlan({ reason: 'quiet', now: T0, lastOkAt: T0 - DAY, lastFloorTryAt: null })).toEqual({ run: true, why: 'daily', reason: 'quiet', ageMs: DAY });
    expect(autoCheckPlan({ reason: 'quiet', now: T0, lastOkAt: null, lastFloorTryAt: null })).toMatchObject({ run: true, why: 'daily' });
  });

  it('Quiet on for 10 days still checks at least once in every 24 h, and no more than about once a day', () => {
    const checks = simulate({ days: 10, reason: () => 'quiet', lastOkAt: T0 - 2 * H });
    expect(checks.length).toBeGreaterThanOrEqual(9);
    expect(checks.length).toBeLessThanOrEqual(11);
    const times = [T0, ...checks.map((c) => c.at)];
    for (let k = 1; k < times.length; k++) expect(times[k] - times[k - 1]).toBeLessThanOrEqual(DAY + SKIPPED_RETRY_MS);
  });

  it('nightly quiet hours (22:00-07:00) on a laptop that is only awake then still check every day', () => {
    const quietAt = (at: number) => {
      const t = ((at % DAY) + DAY) % DAY;
      return t >= 22 * H || t < 7 * H;
    };
    const checks = simulate({ days: 5, reason: (at) => (quietAt(at) ? 'quiet' : null), lastOkAt: T0 - 2 * H });
    for (let d = 1; d < 5; d++) expect(checks.some((c) => c.at >= T0 + (d - 1) * DAY && c.at < T0 + d * DAY + H)).toBe(true);
  });

  it('a failing daily check in Quiet waits 6 h before the next try (no tight loop)', () => {
    const checks = simulate({ days: 3, reason: () => 'quiet', ok: () => false, lastOkAt: T0 - 10 * DAY });
    expect(checks.length).toBeLessThanOrEqual(13);
    for (let k = 1; k < checks.length; k++) expect(checks[k].at - checks[k - 1].at).toBeGreaterThanOrEqual(POWER_FLOOR_RETRY_MS);
  });
});

describe('no update prompts while Quiet is on', () => {
  it('promptHeldBack: manual Quiet, quiet hours and shy hold the prompts; nothing on lets them through', () => {
    expect(promptHeldBack({ dnd: true, shy: false })).toBe('quiet');
    expect(promptHeldBack({ dnd: false, quietHours: true, shy: false })).toBe('quiet');
    expect(promptHeldBack({ dnd: false, shy: true })).toBe('shy');
    expect(promptHeldBack({ dnd: false, quietHours: false, shy: false })).toBeNull();
    expect(PROMPT_RETRY_MS).toBe(15 * 60_000);
  });

  it('the notification and the bubble both ask promptHeldBack before they show, and retry instead of dropping', () => {
    const u = src('src/main/updater.ts');
    const announce = u.slice(u.indexOf('private announce('), u.indexOf('private set('));
    const notify = announce.slice(announce.indexOf('const tryNotify'), announce.indexOf('const tryBubble'));
    expect(notify.indexOf('promptHeldBack(')).toBeGreaterThan(-1);
    expect(notify.indexOf('promptHeldBack(')).toBeLessThan(notify.indexOf('new Notification'));
    expect(notify).toMatch(/setTimeout\(\(\) => tryNotify\(false\), PROMPT_RETRY_MS\)/);
    expect(notify).toMatch(/held back \(\$\{held\}\)/);
    const bubble = announce.slice(announce.indexOf('const tryBubble'));
    expect(bubble).toMatch(/!this\.deps\.canBubble\(\) \|\| promptHeldBack\(this\.deps\.quiet\(\)\)/);
    expect(bubble.indexOf('promptHeldBack(')).toBeLessThan(bubble.indexOf('this.deps.say('));
  });

  it('main reports manual Quiet and quiet hours to the updater, and the restart line needs canBubble (quiet-aware)', () => {
    const idx = src('src/main/index.ts');
    expect(idx).toContain('quiet: () => ({ dnd: pet0.dnd(), quietHours: pet0.quietHours(), shy: pet0.isShy() })');
    expect(idx).toMatch(/const canBubble = \(\) => \{[\s\S]{0,200}!pet0\.dnd\(now\) && !pet0\.quietHours\(now\)/);
    expect(isQuiet({ dnd: false, quietHours: true, shy: false })).toBe(true);
    expect(isQuiet({ dnd: false, shy: true })).toBe(false);
  });

  it('the daily check in Quiet is logged as silent', () => {
    expect(src('src/main/updater.ts')).toContain("silent: any prompt waits for Quiet to end");
  });
});

describe('the automatic restart in Quiet', () => {
  const base: AutoRestartInput = { enabled: true, mode: 'auto', status: 'ready', version: '0.1.17', triedFor: null, waitedMs: 0, idleSec: 0, blockers: [] };
  const decide = (p: Partial<AutoRestartInput>) => autoRestartDecision({ ...base, ...p });

  it('waits while Quiet is on and the user is at the computer, at any deadline', () => {
    for (const waitedMs of [0, AUTO_RESTART_SOFT_DEADLINE_MS, AUTO_RESTART_HARD_DEADLINE_MS + DAY]) {
      expect(decide({ quiet: true, idleSec: 5, waitedMs })).toEqual({ action: 'wait', reason: 'quiet' });
    }
  });

  it('restarts in Quiet once the user is away', () => {
    expect(decide({ quiet: true, idleSec: AUTO_RESTART_IDLE_SEC })).toEqual({ action: 'restart', why: 'idle' });
  });

  it('a real blocker still wins over Quiet', () => {
    expect(decide({ quiet: true, idleSec: 600, blockers: ['hold'] })).toEqual({ action: 'wait', reason: 'hold' });
  });

  it('without Quiet nothing changes (absent counts as off)', () => {
    expect(decide({ idleSec: 0, waitedMs: AUTO_RESTART_SOFT_DEADLINE_MS })).toEqual({ action: 'restart', why: 'deadline' });
    expect(decide({ quiet: false, idleSec: 0, waitedMs: AUTO_RESTART_SOFT_DEADLINE_MS })).toEqual({ action: 'restart', why: 'deadline' });
  });

  describe('AutoRestarter', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('holds the restart through hours of Quiet at the keyboard, then restarts as soon as Quiet ends', async () => {
      const env = { quiet: true, idle: 0 };
      const calls: string[] = [];
      const logs: string[] = [];
      const r = new AutoRestarter({
        settings: () => ({ enabled: true, triedFor: null }),
        markTried: (v) => calls.push(`markTried ${v}`),
        state: () => ({ mode: 'auto', status: 'ready', version: '0.1.17' }),
        idleSeconds: () => env.idle,
        blockers: async () => [],
        quiet: () => env.quiet,
        sayLine: () => false,
        prepare: () => calls.push('prepare'),
        install: () => calls.push('install'),
        log: (_l, t) => logs.push(t),
        now: () => Date.now(),
        watchdog: false,
      });
      r.sync();
      // 4 h of Quiet with the user typing: past the 3 h soft deadline, still no restart
      await vi.advanceTimersByTimeAsync(4 * H);
      expect(calls).toEqual([]);
      expect(logs.filter((l) => l.includes('Quiet is on and you are at the computer'))).toHaveLength(1);
      env.quiet = false;
      await vi.advanceTimersByTimeAsync(AUTO_RESTART_POLL_MS);
      expect(calls).toEqual(['markTried 0.1.17', 'prepare', 'install']);
      expect(logs.some((l) => /a good moment for 0\.1\.17 \(deadline/.test(l))).toBe(true);
      r.stop();
    });

    it('in Quiet it restarts once the user steps away', async () => {
      const env = { idle: 0 };
      const calls: string[] = [];
      const r = new AutoRestarter({
        settings: () => ({ enabled: true, triedFor: null }),
        markTried: () => undefined,
        state: () => ({ mode: 'auto', status: 'ready', version: '0.1.17' }),
        idleSeconds: () => env.idle,
        blockers: async () => [],
        quiet: () => true,
        sayLine: () => false,
        prepare: () => undefined,
        install: () => calls.push('install'),
        log: () => undefined,
        now: () => Date.now(),
        watchdog: false,
      });
      r.sync();
      await vi.advanceTimersByTimeAsync(H);
      expect(calls).toEqual([]);
      env.idle = 120;
      await vi.advanceTimersByTimeAsync(AUTO_RESTART_POLL_MS);
      expect(calls).toEqual(['install']);
      r.stop();
    });
  });
});
