/**
 * "Restart automatically after updates": the pure decision (src/shared/updates.ts), the orchestrator
 * (src/main/auto-restart.ts, fake timers), the setting, the "Updated to vX" decision and what survives the restart.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoRestarter, type AutoRestartDeps } from '../src/main/auto-restart.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { defaultSettings, IPC_READONLY_KEYS, migrate, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';
import {
  addWaited,
  AUTO_RESTART_HARD_DEADLINE_MS,
  AUTO_RESTART_IDLE_SEC,
  AUTO_RESTART_LINE,
  AUTO_RESTART_LINE_MS,
  AUTO_RESTART_MAX_STEP_MS,
  AUTO_RESTART_POLL_MS,
  AUTO_RESTART_QUIT_WATCHDOG_MS,
  AUTO_RESTART_SOFT_DEADLINE_MS,
  autoRestartDecision,
  compareVersions,
  LIVE_BLOCKERS,
  RESTART_BLOCKERS,
  updatedLine,
  updatedSinceLastRun,
  downloadedLogLine,
  updateMessage,
  type AutoRestartInput,
  type RestartBlocker,
  type UpdateMode,
  type UpdateStatus,
} from '../src/shared/updates.js';

const src = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

const base: AutoRestartInput = { enabled: true, mode: 'auto', status: 'ready', version: '0.1.14', triedFor: null, waitedMs: 0, idleSec: 0, blockers: [] };
const decide = (p: Partial<AutoRestartInput>) => autoRestartDecision({ ...base, ...p });

describe('autoRestartDecision: idle gating', () => {
  it('waits while the user is active and restarts once they have been idle for 60 s', () => {
    expect(decide({ idleSec: 0 })).toEqual({ action: 'wait', reason: 'active' });
    expect(decide({ idleSec: AUTO_RESTART_IDLE_SEC - 1 })).toEqual({ action: 'wait', reason: 'active' });
    expect(AUTO_RESTART_IDLE_SEC).toBe(60);
    expect(decide({ idleSec: AUTO_RESTART_IDLE_SEC })).toEqual({ action: 'restart', why: 'idle' });
    expect(decide({ idleSec: 3600 })).toEqual({ action: 'restart', why: 'idle' });
  });

  it('a broken idle reading counts as active', () => {
    expect(decide({ idleSec: NaN })).toEqual({ action: 'wait', reason: 'active' });
  });
});

describe('autoRestartDecision: every blocker holds an idle restart back', () => {
  it('lists the seven blockers', () => {
    expect([...RESTART_BLOCKERS].sort()).toEqual(['agent', 'chat', 'den', 'fullscreen', 'hold', 'meeting', 'mic']);
  });
  for (const b of RESTART_BLOCKERS) {
    it(`${b}: waits even when idle and past the soft deadline`, () => {
      expect(decide({ idleSec: 600, blockers: [b] })).toEqual({ action: 'wait', reason: b });
      expect(decide({ idleSec: 600, waitedMs: AUTO_RESTART_SOFT_DEADLINE_MS + 1, blockers: [b] })).toEqual({ action: 'wait', reason: b });
    });
  }
  it('names the first blocker when several are on', () => {
    expect(decide({ idleSec: 600, blockers: ['fullscreen', 'chat'] })).toEqual({ action: 'wait', reason: 'fullscreen' });
  });
});

describe('autoRestartDecision: the deadlines, so it never stays pending for ever', () => {
  it('after the soft deadline (3 h) idle is no longer needed', () => {
    expect(AUTO_RESTART_SOFT_DEADLINE_MS).toBe(3 * 3600_000);
    expect(decide({ idleSec: 0, waitedMs: AUTO_RESTART_SOFT_DEADLINE_MS - 1 })).toEqual({ action: 'wait', reason: 'active' });
    expect(decide({ idleSec: 0, waitedMs: AUTO_RESTART_SOFT_DEADLINE_MS })).toEqual({ action: 'restart', why: 'deadline' });
  });

  it('after the hard deadline the blockers that can get stuck are waived once you are away; a hand on a pet and the mic are not', () => {
    const overdue = AUTO_RESTART_HARD_DEADLINE_MS;
    expect(LIVE_BLOCKERS).toEqual(['hold', 'mic']);
    for (const b of RESTART_BLOCKERS) {
      const d = decide({ idleSec: 120, waitedMs: overdue, blockers: [b] });
      if (LIVE_BLOCKERS.includes(b)) expect(d).toEqual({ action: 'wait', reason: b });
      else expect(d).toEqual({ action: 'restart', why: 'overdue' });
    }
    expect(decide({ waitedMs: overdue, blockers: ['fullscreen', 'mic'] })).toEqual({ action: 'wait', reason: 'mic' });
    expect(decide({ idleSec: 120, waitedMs: overdue - 1, blockers: ['fullscreen'] })).toEqual({ action: 'wait', reason: 'fullscreen' });
  });

  it('past the hard deadline a real presentation with you at the keyboard still holds it back', () => {
    expect(decide({ idleSec: 0, waitedMs: AUTO_RESTART_HARD_DEADLINE_MS * 3, blockers: ['fullscreen'] })).toEqual({ action: 'wait', reason: 'fullscreen' });
    expect(decide({ idleSec: 0, waitedMs: AUTO_RESTART_HARD_DEADLINE_MS * 3, blockers: ['meeting'] })).toEqual({ action: 'wait', reason: 'meeting' });
  });

  it('awake waiting only: a poll gap from system sleep counts as one capped step', () => {
    expect(addWaited(0, 1000, 1000 + AUTO_RESTART_POLL_MS)).toBe(AUTO_RESTART_POLL_MS);
    expect(addWaited(5000, 0, 10 * 3600_000)).toBe(5000 + AUTO_RESTART_MAX_STEP_MS);
    expect(addWaited(5000, 2000, 1000)).toBe(5000); // the clock went back
  });
});

describe('autoRestartDecision: off', () => {
  it('the setting off: never restarts, whatever the moment', () => {
    expect(decide({ enabled: false, idleSec: 600, waitedMs: AUTO_RESTART_HARD_DEADLINE_MS })).toEqual({ action: 'off', reason: 'setting' });
  });
  it('only in auto mode (not notify-only .deb or disabled builds)', () => {
    for (const mode of ['notify', 'disabled'] as UpdateMode[]) expect(decide({ mode, idleSec: 600 })).toEqual({ action: 'off', reason: 'mode' });
  });
  it('only once an update is downloaded and verified', () => {
    for (const status of ['idle', 'checking', 'up-to-date', 'available', 'downloading', 'error', 'disabled'] as UpdateStatus[]) {
      expect(decide({ status, idleSec: 600 })).toEqual({ action: 'off', reason: 'not-ready' });
    }
    expect(decide({ version: null, idleSec: 600 })).toEqual({ action: 'off', reason: 'not-ready' });
  });
  it('never twice for the same version (a failed install does not loop); a newer version may', () => {
    expect(decide({ triedFor: '0.1.14', idleSec: 600, waitedMs: AUTO_RESTART_HARD_DEADLINE_MS })).toEqual({ action: 'off', reason: 'tried' });
    expect(decide({ triedFor: '0.1.13', idleSec: 600 })).toEqual({ action: 'restart', why: 'idle' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------

interface Harness {
  r: AutoRestarter;
  calls: string[];
  logs: string[];
  st: { mode: UpdateMode; status: UpdateStatus; version: string | null };
  set: { enabled: boolean; triedFor: string | null };
  env: { idle: number; blockers: RestartBlocker[]; canTalk: boolean; duringLine?: () => void };
}

function harness(over: Partial<AutoRestartDeps> = {}): Harness {
  const h = {
    calls: [] as string[],
    logs: [] as string[],
    st: { mode: 'auto' as UpdateMode, status: 'ready' as UpdateStatus, version: '0.1.14' as string | null },
    set: { enabled: true, triedFor: null as string | null },
    env: { idle: 0, blockers: [] as RestartBlocker[], canTalk: true } as Harness['env'],
  } as Harness;
  h.r = new AutoRestarter({
    settings: () => ({ ...h.set }),
    markTried: (v) => {
      h.calls.push(`markTried ${v}`);
      h.set.triedFor = v;
    },
    state: () => ({ ...h.st }),
    idleSeconds: () => h.env.idle,
    blockers: async () => [...h.env.blockers],
    sayLine: () => {
      if (!h.env.canTalk) return false;
      h.calls.push('say');
      h.env.duringLine?.();
      return true;
    },
    prepare: () => h.calls.push('prepare'),
    install: () => h.calls.push('install'),
    log: (_l, t) => h.logs.push(t),
    now: () => Date.now(),
    ...over,
  });
  return h;
}

/** One poll interval, letting the async tick finish. */
async function poll(n = 1): Promise<void> {
  for (let i = 0; i < n; i++) await vi.advanceTimersByTimeAsync(AUTO_RESTART_POLL_MS);
}

describe('AutoRestarter: the restart flow', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits while you work; once idle: the line, ~3 s, a last check, mark tried, save, install, in that order', async () => {
    const h = harness();
    h.r.sync();
    await poll(3);
    expect(h.calls).toEqual([]);
    h.env.idle = 120;
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_POLL_MS);
    expect(h.calls).toEqual(['say']);
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS - 1);
    expect(h.calls).toEqual(['say']);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toEqual(['say', 'markTried 0.1.14', 'prepare', 'install']);
    expect(AUTO_RESTART_LINE).toMatch(/upgrade/);
    expect(AUTO_RESTART_LINE_MS).toBe(3000);
  });

  it('with no bubble possible it restarts without the pause', async () => {
    const h = harness();
    h.env.idle = 120;
    h.env.canTalk = false;
    h.r.sync();
    await poll();
    expect(h.calls).toEqual(['markTried 0.1.14', 'prepare', 'install']);
  });

  for (const b of RESTART_BLOCKERS) {
    it(`does not restart while "${b}" is on, then does once it clears`, async () => {
      const h = harness();
      h.env.idle = 600;
      h.env.blockers = [b];
      h.r.sync();
      await poll(10);
      expect(h.calls).toEqual([]);
      expect(h.logs.filter((l) => l.includes(`waiting (${b})`))).toHaveLength(1); // one line per reason, not per poll
      h.env.blockers = [];
      await poll();
      await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
      expect(h.calls).toContain('install');
    });
  }

  it('something that starts while the pet is talking holds the restart back, and it waits again', async () => {
    const h = harness();
    h.env.idle = 600;
    h.env.duringLine = () => (h.env.blockers = ['hold']);
    h.r.sync();
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls).toEqual(['say']);
    expect(h.logs.some((l) => l.includes('held back at the last moment (hold)'))).toBe(true);
    h.env.duringLine = undefined;
    h.env.blockers = [];
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls.filter((c) => c === 'install')).toHaveLength(1);
  });

  it('restarts by the soft deadline even if you never stop typing', async () => {
    const h = harness();
    h.env.idle = 0;
    h.r.sync();
    await poll(AUTO_RESTART_SOFT_DEADLINE_MS / AUTO_RESTART_POLL_MS - 1);
    expect(h.calls).toEqual([]);
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls).toContain('install');
  });

  it('restarts by the hard deadline through a stuck full-screen guess once you step away', async () => {
    const h = harness();
    h.env.idle = 120;
    h.env.blockers = ['fullscreen'];
    h.r.sync();
    await poll(AUTO_RESTART_HARD_DEADLINE_MS / AUTO_RESTART_POLL_MS - 1);
    expect(h.calls).toEqual([]);
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls).toContain('install');
  });

  it('a night of system sleep does not count towards the deadlines', async () => {
    const h = harness();
    h.r.sync();
    vi.setSystemTime(Date.now() + 12 * 3600_000); // the clock jumps; no timers fired while asleep
    await poll();
    expect(h.r.debug().waitedMs).toBe(AUTO_RESTART_MAX_STEP_MS);
    expect(h.calls).toEqual([]);
  });

  it('the setting off: no poll and no restart; Restart now stays the way', async () => {
    const h = harness();
    h.set.enabled = false;
    h.env.idle = 600;
    h.r.sync();
    expect(h.r.debug().polling).toBe(false);
    expect(h.r.willRestart()).toBe(false);
    await poll(20);
    expect(h.calls).toEqual([]);
  });

  it('turning the setting off while waiting stops the wait', async () => {
    const h = harness();
    h.r.sync();
    await poll();
    h.set.enabled = false;
    h.r.sync();
    expect(h.r.debug().polling).toBe(false);
    h.env.idle = 600;
    await poll(5);
    expect(h.calls).toEqual([]);
  });

  it('a failed install never loops: same version ready again (re-download, a second launch) is left alone', async () => {
    const h = harness();
    h.env.idle = 600;
    h.r.sync();
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls.filter((c) => c === 'install')).toHaveLength(1);
    // the install failed: an error, then the 6 h re-check downloads the same version and it is ready again
    h.st.status = 'error';
    h.r.sync();
    h.st.status = 'ready';
    h.r.sync();
    await poll(20);
    expect(h.calls.filter((c) => c === 'install')).toHaveLength(1);
    // Perch came back on the old version: a new process with the persisted marker does not try again either
    const next = harness();
    next.set.triedFor = '0.1.14';
    next.env.idle = 600;
    next.r.sync();
    await poll(20);
    expect(next.calls).toEqual([]);
    expect(next.r.willRestart()).toBe(false);
  });

  it('even if writing the marker fails, this run does not restart twice', async () => {
    const h = harness({
      markTried: () => {
        throw new Error('disk full');
      },
    });
    h.env.idle = 600;
    h.r.sync();
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    h.st.status = 'ready';
    h.r.sync();
    await poll(10);
    expect(h.calls.filter((c) => c === 'install')).toHaveLength(1);
  });

  it('logs when Perch has not quit a minute after the install was asked for (and does not try again)', async () => {
    const h = harness();
    h.env.idle = 600;
    h.r.sync();
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS + AUTO_RESTART_QUIT_WATCHDOG_MS);
    expect(h.logs.some((l) => l.includes('did not quit'))).toBe(true);
    expect(h.calls.filter((c) => c === 'install')).toHaveLength(1);
  });

  it('a newer version that arrives later gets its own restart', async () => {
    const h = harness();
    h.set.triedFor = '0.1.14';
    h.st.version = '0.1.15';
    h.env.idle = 600;
    h.r.sync();
    await poll();
    await vi.advanceTimersByTimeAsync(AUTO_RESTART_LINE_MS);
    expect(h.calls).toEqual(['say', 'markTried 0.1.15', 'prepare', 'install']);
  });

  it('a blocker reader that throws counts as nothing busy, and is logged', async () => {
    const h = harness({ blockers: async () => Promise.reject(new Error('page gone')) });
    h.env.idle = 600;
    h.env.canTalk = false;
    h.r.sync();
    await poll();
    expect(h.calls).toContain('install');
    expect(h.logs.some((l) => l.includes('page gone'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('the setting and the bookkeeping', () => {
  it('on by default, and on for an existing install that never had it', () => {
    expect(defaultSettings()).toMatchObject({ autoRestartUpdates: true, autoRestartTriedFor: null, lastRunVersion: null });
    const old = migrate({ version: 11, petId: 'cat', autoDownloadUpdates: true });
    expect(old.autoRestartUpdates).toBe(true);
  });
  it('the Den may turn it off; only main writes the tried and last-run versions', () => {
    expect(pickIpcWritable({ autoRestartUpdates: false })).toEqual({ autoRestartUpdates: false });
    expect(pickIpcWritable({ autoRestartTriedFor: '9.9.9', lastRunVersion: '0.0.1' })).toEqual({});
    expect(IPC_READONLY_KEYS).toEqual(expect.arrayContaining(['autoRestartTriedFor', 'lastRunVersion']));
  });
  it('versions are sanitised', () => {
    const s = sanitizeSettings({ autoRestartUpdates: 'yes', autoRestartTriedFor: '../x', lastRunVersion: '0.1.14-beta.2' });
    expect(s.autoRestartUpdates).toBe(true);
    expect(s.autoRestartTriedFor).toBeNull();
    expect(s.lastRunVersion).toBe('0.1.14-beta.2');
  });
  it('the Den has the switch with one line of help, disabled outside auto mode; Restart now stays', () => {
    const html = src('src/renderer/settings/index.html');
    expect(html).toMatch(/Restart automatically after updates<\/span><span class="help">[^<]+<\/span>/);
    expect(html).toContain('id="autoRestartUpdates"');
    expect(html).toContain('id="updates-restart"');
    const den = src('src/renderer/settings/main.ts');
    expect(den).toMatch(/BOOL_KEYS = \[[^\]]*'autoRestartUpdates'/);
    expect(den).toMatch(/'notify'\) for \(const id of \['autoDownloadUpdates', 'autoRestartUpdates'\]\)/);
    expect(den).toMatch(/updates-restart'\)\.hidden = u\.status !== 'ready' \|\| u\.mode !== 'auto'/);
  });
  it('the About line says what will happen', () => {
    const s = { status: 'ready' as const, availableVersion: '0.1.14', progress: null, error: null, disabledReason: null, currentVersion: '0.1.13', mode: 'auto' as const };
    expect(updateMessage({ ...s, autoRestart: true })).toBe('Perch 0.1.14 is ready. Perch restarts to install it when you take a break.');
    expect(updateMessage({ ...s, autoRestart: false })).toBe('Perch 0.1.14 is ready. It installs when Perch quits.');
  });
  it('updater.log says only what will happen once an update is verified (no "installs on quit" with the restart on)', () => {
    expect(downloadedLogLine('0.1.16', true)).toBe('0.1.16 downloaded and verified; restarts to install it at a quiet moment');
    expect(downloadedLogLine('0.1.16', true)).not.toContain('installs on quit');
    expect(downloadedLogLine('0.1.16', false)).toBe('0.1.16 downloaded and verified; installs on quit');
    const updater = src('src/main/updater.ts');
    expect(updater).toContain("ulog('info', downloadedLogLine(version, !!this.state.autoRestart));");
    expect(updater).not.toContain('downloaded and verified; installs on quit');
  });
});

describe('"Updated to vX" on the first launch after an update', () => {
  it('compares versions the way releases are numbered', () => {
    expect(compareVersions('0.1.13', '0.1.14')).toBe(-1);
    expect(compareVersions('0.1.14', '0.1.14')).toBe(0);
    expect(compareVersions('0.2.0', '0.1.99')).toBe(1);
    expect(compareVersions('0.1.14-beta.2', '0.1.14')).toBe(-1);
    expect(compareVersions('0.1.14-beta.2', '0.1.14-beta.10')).toBe(-1);
    expect(compareVersions('x', '0.1.14')).toBeNaN();
  });
  it('shows after an upgrade only: not on a fresh install, the same version or a downgrade', () => {
    expect(updatedSinceLastRun('0.1.13', '0.1.14', true)).toBe(true);
    expect(updatedSinceLastRun('0.1.14', '0.1.14', true)).toBe(false);
    expect(updatedSinceLastRun('0.1.15', '0.1.14', true)).toBe(false);
    // the first version with the field: an existing install counts as updated, a brand-new one does not
    expect(updatedSinceLastRun(null, '0.1.14', true)).toBe(true);
    expect(updatedSinceLastRun(null, '0.1.14', false)).toBe(false);
  });
  it('the line names the version; a tap opens the release page main builds', () => {
    expect(updatedLine('0.1.14')).toBe("Updated to v0.1.14! Tap me to see what's new.");
    const idx = src('src/main/index.ts');
    expect(idx).toMatch(/say: \(text\) => pet0\.say\(\{ text, tap: UPDATED_BUBBLE_TAP \}\)/);
    expect(src('src/main/updated-bubble.ts')).toContain('this.d.say(updatedLine(this.d.current))');
    expect(idx).toMatch(/shell\.openExternal\(releasePageUrl\(thisVersion\)\)/);
    // read before support.ts sets firstRunAt on this launch
    expect(idx.indexOf('const ranBefore = s.get().firstRunAt !== null')).toBeLessThan(idx.indexOf('installSupport({'));
  });
});

describe('state restore: the pets come back where they were, with their settings', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('pets, positions, settings and the tried marker survive a flush and a fresh start', () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'perch-autorestart-'));
    dirs.push(d);
    const file = path.join(d, 'settings.json');
    const a = new SettingsStore(file);
    const pets = [
      { ...a.get().pets[0], name: 'Biscuit', position: { x: 412, y: 860, displayId: 1 } },
      { id: 'p_000001', species: 'duck', color: null, name: 'Puddles', size: 2 as const, position: { x: 900, y: 860, displayId: 2 }, addedAt: 1 },
    ];
    // the lead's spot is also kept in petPosition, as Household.savePosition writes it
    a.update({ pets, petPosition: pets[0].position, size: 2, speechBubbles: false, autoRestartTriedFor: '0.1.14' });
    a.flushSync(); // prepareRestart's flush, then quitAndInstall
    const b = new SettingsStore(file);
    expect(b.get().pets.map((p) => [p.id, p.species, p.name, p.position])).toEqual(pets.map((p) => [p.id, p.species, p.name, p.position]));
    expect(b.get()).toMatchObject({ size: 2, speechBubbles: false, autoRestartTriedFor: '0.1.14' });
    b.flushSync();
  });

  it('before quitting, every pet saves where it stands and both stores are flushed', () => {
    const idx = src('src/main/index.ts');
    expect(idx).toMatch(/prepareRestart: \(\) => \{\s*for \(const p of hh\.all\(\)\) p\.savePositionNow\(\);\s*s\.flushSync\(\);\s*bstore\.flushSync\(\);/);
    const pc = src('src/main/pet-controller.ts');
    expect(pc).toMatch(/savePositionNow\(\): void \{[\s\S]{0,200}if \(m === 'fall' \|\| m === 'drag' \|\| m === 'trick'\) return;[\s\S]{0,200}this\.hh\.savePosition\(this\.petId, pos\)/);
  });

  it('the blockers come from main and from each page, pulled with a timeout', () => {
    const idx = src('src/main/index.ts');
    for (const b of RESTART_BLOCKERS) expect(idx).toContain(`out.push('${b}')`);
    expect(src('src/main/overlay-manager.ts')).toMatch(/async busyFlags\(timeoutMs = 1000\)/);
    expect(src('src/renderer/overlay/main.ts')).toMatch(/__perchBusy = \(\) => \(\{\s*hold: squishHeld \|\| rub\.active,\s*mic: listening \|\| lyreListening/);
    expect(src('src/renderer/settings/main.ts')).toMatch(/__perchDenBusy = \(\) =>/);
  });
});
