/**
 * The macOS signature check that decides whether the updater may run (src/main/updater.ts, classifyCodesign in
 * src/shared/updates.ts). A busy Mac can make `codesign` time out: that is "unknown", never "unsigned", and the
 * updater starts in the same session once a later check succeeds. Drives the real Updater with a fake codesign.
 */
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const H = vi.hoisted(() => ({
  /** One entry per codesign run; the last one repeats. 'hang' never answers until released. */
  codesign: [] as Array<{ err?: unknown; stderr?: string; throws?: boolean; hang?: boolean }>,
  codesignRuns: [] as Array<{ timeout: number }>,
  release: null as null | (() => void),
  guards: 0,
}));

vi.mock('node:child_process', () => ({
  execFile: (cmd: string, _args: string[], opts: { timeout: number }, cb: (e: unknown, out: string, err: string) => void) => {
    if (!cmd.endsWith('codesign')) return cb(null, '', '');
    const r = H.codesign[Math.min(H.codesignRuns.length, H.codesign.length - 1)];
    H.codesignRuns.push({ timeout: opts.timeout });
    if (r.throws) throw new Error('spawn ENOMEM');
    const answer = () => cb(r.err ?? null, '', r.stderr ?? '');
    if (r.hang) H.release = answer;
    else answer();
  },
}));
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '0.1.18', getPath: (n: string) => (n === 'exe' ? '/Applications/Perch.app/Contents/MacOS/Perch' : '/tmp/perch-updater-signature-test') },
  Notification: class {
    static isSupported = () => false;
  },
  powerMonitor: { isOnBatteryPower: () => false },
  session: { fromPartition: () => ({ webRequest: { onBeforeRequest: () => void H.guards++ } }) },
  shell: {},
}));
vi.mock('../src/main/update-log.js', () => ({ createUpdateLog: () => ({ write: () => undefined }) }));
vi.mock('../src/main/distribution.js', () => ({ distribution: () => ({ distribution: 'direct', signal: null }) }));

import { Updater, type UpdaterDeps } from '../src/main/updater.js';
import { defaultSettings } from '../src/shared/settings.js';
import { classifyCodesign, CODESIGN_TIMEOUT_MS, FIRST_CHECK_DELAY_MS, SIGNATURE_RETRY_MS, SKIPPED_RETRY_MS, TEAM_UNKNOWN, updateModeFor } from '../src/shared/updates.js';

const SIGNED = 'Executable=/Applications/Perch.app/Contents/MacOS/Perch\nIdentifier=dev.jkl404.perch\nTeamIdentifier=S99G3X6RPM\nSealed Resources version=2\n';
const ADHOC = 'Identifier=perch\nSignature=adhoc\nTeamIdentifier=not set\n';
const UNSIGNED = '/Applications/Perch.app: code object is not signed at all\n';
const exit1 = Object.assign(new Error('Command failed'), { code: 1, killed: false, signal: null });
const timedOut = Object.assign(new Error('Command failed'), { code: null, killed: true, signal: 'SIGTERM' });
const enoent = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
const TIMEOUT = { err: timedOut };

describe('classifyCodesign', () => {
  it('a team id from a finished run', () => {
    expect(classifyCodesign(null, SIGNED)).toBe('S99G3X6RPM');
    expect(classifyCodesign(null, SIGNED.replace('S99G3X6RPM', 'ABCDE12345'))).toBe('ABCDE12345');
  });
  it('really unsigned (codesign exits 1) and ad-hoc are null', () => {
    expect(classifyCodesign(exit1, UNSIGNED)).toBeNull();
    expect(classifyCodesign(null, ADHOC)).toBeNull();
  });
  it('a timeout, a spawn error, and empty or partial output are unknown', () => {
    expect(classifyCodesign(timedOut, '')).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(enoent, '')).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(null, '')).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(null, 'Identifier=dev.jkl404.perch\n')).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(null, 'TeamIdentifier=S99G')).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(exit1, '/Applications/Perch.app: No such file or directory\n')).toBe(TEAM_UNKNOWN);
  });
  it('a killed or failed run never counts, even when its output names a team or says unsigned', () => {
    expect(classifyCodesign(timedOut, SIGNED)).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(timedOut, ADHOC)).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(timedOut, UNSIGNED)).toBe(TEAM_UNKNOWN);
    expect(classifyCodesign(exit1, SIGNED)).toBe(TEAM_UNKNOWN);
  });
  it('unknown keeps the updater off, with a reason that does not say unsigned', () => {
    const m = updateModeFor({ platform: 'darwin', packaged: true, appImage: false, macTeamId: TEAM_UNKNOWN, testFeed: false });
    expect(m.mode).toBe('disabled');
    expect(m.reason).toMatch(/could not finish checking/);
    expect(m.reason).not.toMatch(/not signed|unsigned/);
  });
});

describe('Updater.start on macOS', () => {
  const req = createRequire(import.meta.url);
  const id = req.resolve('electron-updater');
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const realModule = req.cache[id];
  const fake = { on: vi.fn(), checkForUpdates: vi.fn(async () => null) };
  const onChange = vi.fn();
  let lines: string[] = [];
  let updater: Updater;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { ...realPlatform, value: 'darwin' });
    req.cache[id] = { id, filename: id, loaded: true, exports: { autoUpdater: fake } } as unknown as NodeJS.Module;
    H.codesign = [];
    H.codesignRuns = [];
    H.release = null;
    H.guards = 0;
    vi.clearAllMocks();
    lines = [];
    for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
    const store = { get: () => defaultSettings(), update: vi.fn(), flushSync: vi.fn(), onChange };
    updater = new Updater({ store, quiet: () => ({ dnd: false, shy: false }), canBubble: () => false, say: vi.fn(), openAbout: vi.fn(), retainNotification: vi.fn() } as unknown as UpdaterDeps);
  });
  afterEach(() => {
    updater.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(process, 'platform', realPlatform);
    if (realModule) req.cache[id] = realModule;
    else delete req.cache[id];
  });

  const expectStartedOnce = () => {
    expect(updater.snapshot()).toMatchObject({ mode: 'auto', status: 'idle', disabledReason: null });
    const events = fake.on.mock.calls.map((c) => c[0] as string);
    expect(events).toContain('update-downloaded');
    expect(new Set(events).size).toBe(events.length);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(H.guards).toBe(1);
  };
  const expectNeverStarted = () => {
    expect(updater.snapshot()).toMatchObject({ mode: 'disabled', status: 'disabled' });
    expect(fake.on).not.toHaveBeenCalled();
    expect(fake.checkForUpdates).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(H.guards).toBe(0);
  };

  it('a signed copy starts at once, and nothing checks the signature again', async () => {
    H.codesign = [{ stderr: SIGNED }];
    await updater.start();
    expectStartedOnce();
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 2);
    expect(H.codesignRuns).toHaveLength(1);
  });

  it('a timeout is unknown: About and the log say so, never "not signed"', async () => {
    H.codesign = [TIMEOUT];
    await updater.start();
    expectNeverStarted();
    expect(updater.snapshot().message).toMatch(/could not finish checking its own signature.*tries again/i);
    expect(lines.some((l) => /signature check timed out after 20 s/.test(l))).toBe(true);
    expect(lines.join('\n')).not.toMatch(/not signed|unsigned|disabled:/);
    expect(H.codesignRuns[0].timeout).toBe(CODESIGN_TIMEOUT_MS);
    expect(CODESIGN_TIMEOUT_MS).toBeGreaterThan(4000);
  });

  it('unknown twice, then signed: the updater starts once in the same session and checks for updates', async () => {
    H.codesign = [TIMEOUT, { stderr: '' }, { stderr: SIGNED }];
    await updater.start();
    await vi.advanceTimersByTimeAsync(SIGNATURE_RETRY_MS[0]);
    expectNeverStarted();
    await vi.advanceTimersByTimeAsync(SIGNATURE_RETRY_MS[1]);
    expectStartedOnce();
    expect(H.codesignRuns).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 3);
    expectStartedOnce();
    expect(H.codesignRuns).toHaveLength(3);
  });

  it('unknown throughout: spaced tries that go on every 30 min, never starts, and the log stays short', async () => {
    H.codesign = [TIMEOUT];
    await updater.start();
    for (const ms of SIGNATURE_RETRY_MS) await vi.advanceTimersByTimeAsync(ms);
    expect(H.codesignRuns).toHaveLength(1 + SIGNATURE_RETRY_MS.length);
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 10);
    expect(H.codesignRuns).toHaveLength(11 + SIGNATURE_RETRY_MS.length);
    expectNeverStarted();
    expect(lines.filter((l) => /signature check/.test(l))).toHaveLength(1 + SIGNATURE_RETRY_MS.length);
  });

  it('a late success still recovers after the quick tries ran out', async () => {
    H.codesign = [...Array.from({ length: 1 + SIGNATURE_RETRY_MS.length }, () => TIMEOUT), { stderr: SIGNED }];
    await updater.start();
    for (const ms of SIGNATURE_RETRY_MS) await vi.advanceTimersByTimeAsync(ms);
    expectNeverStarted();
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS);
    expectStartedOnce();
  });

  it('a codesign that cannot be started (async or sync spawn error) is unknown and retried', async () => {
    H.codesign = [{ err: enoent }, { throws: true }, { stderr: SIGNED }];
    await updater.start();
    expectNeverStarted();
    expect(lines.join('\n')).toMatch(/signature check gave no answer/);
    await vi.advanceTimersByTimeAsync(SIGNATURE_RETRY_MS[0] + SIGNATURE_RETRY_MS[1]);
    expectStartedOnce();
  });

  it.each([
    ['unsigned', { err: exit1, stderr: UNSIGNED }],
    ['ad-hoc', { stderr: ADHOC }],
    ["another team's", { stderr: SIGNED.replace('S99G3X6RPM', 'ABCDE12345') }],
  ])('an %s copy stays off for good, at once or after an unknown', async (_name, answer) => {
    H.codesign = [answer];
    await updater.start();
    expect(updater.snapshot().message).toMatch(/not signed by its developer/);
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 3);
    expect(H.codesignRuns).toHaveLength(1);
    expectNeverStarted();

    H.codesign = [TIMEOUT, answer];
    H.codesignRuns = [];
    await updater.start();
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 3);
    expect(H.codesignRuns).toHaveLength(2);
    expect(updater.snapshot().message).toMatch(/not signed by its developer/);
    expectNeverStarted();
  });

  it('while the check is still running About says so, and a quit meanwhile never starts the updater', async () => {
    H.codesign = [{ hang: true, stderr: SIGNED }];
    const started = updater.start();
    expect(updater.snapshot().message).toMatch(/checking its own signature/);
    updater.stop();
    H.release!();
    await started;
    expectNeverStarted();
  });

  it('a quit between tries stops the tries', async () => {
    H.codesign = [TIMEOUT];
    await updater.start();
    updater.stop();
    await vi.advanceTimersByTimeAsync(SKIPPED_RETRY_MS * 2);
    expect(H.codesignRuns).toHaveLength(1);
  });
});
