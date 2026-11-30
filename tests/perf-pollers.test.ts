/**
 * perf REPORT fix 2: adaptive pollers, the narrow two-step `ps`, and the ONE shared `keepwatch status --json`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentPoller, agentPollInterval, HINT_MAX_SKIPS, POLL_IDLE_MS, POLL_INTERVAL_MS } from '../src/main/agents/poller.js';
import { argvFromCommandLine, isAgentCandidate, parsePsArgsOutput, parsePsCommOutput, type AgentEvent, type AgentSession } from '../src/shared/agents.js';
import { KeepwatchCli } from '../src/main/watch/keepwatch-cli.js';
import { TtlCache } from '../src/main/watch/status-cache.js';
import {
  privacyPollInterval,
  PRIVACY_POLL_AWAY_MS,
  PRIVACY_POLL_MS,
  PRIVACY_POLL_QUIET_MAX_MS,
  PRIVACY_POLL_QUIET_MS,
  PRIVACY_RECENT_EDGE_MS,
  Watch,
} from '../src/main/watch/index.js';
import type { PrivacyProvider, PrivacySample } from '../src/main/watch/providers/types.js';
import { parseKeepwatchStatus } from '../src/shared/watch/parsers/keepwatch.js';
import { defaultWatchSettings } from '../src/shared/watch/settings.js';
import type { ExecResult, PrivacyState } from '../src/shared/watch/types.js';

type Row = { pid: number; ppid: number; cpu: number; comm: string; args?: string };
function fakePs(rows: () => Row[], log: string[][] = [], opts: { failArgs?: boolean } = {}) {
  return async (file: string, args: string[]): Promise<string> => {
    log.push([file, ...args]);
    if (file === 'ps' && args[0] === '-axo') return rows().map((r) => `${String(r.pid).padStart(5)} ${String(r.ppid).padStart(5)} ${r.cpu.toFixed(1).padStart(5)} ${r.comm}`).join('\n');
    if (file === 'ps' && args[0] === '-o') {
      if (opts.failArgs) throw new Error('ps -p failed');
      const pids = args[3].split(',').map(Number);
      const out = rows().filter((r) => pids.includes(r.pid)).map((r) => `${String(r.pid).padStart(5)} ${r.comm}${r.args ? ' ' + r.args : ''}`);
      if (!out.length) throw new Error('ps exited 1');
      return out.join('\n');
    }
    if (file === 'lsof') return '';
    throw new Error(`unexpected ${file}`);
  };
}
const SELF = 500;
const base = (): Row[] => [
  { pid: 1, ppid: 0, cpu: 0, comm: '/sbin/launchd' },
  { pid: SELF, ppid: 1, cpu: 0, comm: '/Applications/Perch.app/Contents/MacOS/Perch' },
];
const session = (over: Partial<AgentSession> = {}): AgentSession => ({
  key: '1:0',
  pid: 1,
  agent: 'Claude Code',
  startedAt: 0,
  state: 'quiet',
  workingSince: null,
  totalWorkingMs: 0,
  lastCpuAt: 0,
  cpuWindow: [
    { at: 0, cpu: 0 },
    { at: 1, cpu: 0 },
    { at: 2, cpu: 0 },
  ],
  alerted: false,
  ...over,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('agentPollInterval (adaptive agents poller)', () => {
  it('5 s only while a session works or is hot, else 30 s; the power multiplier scales both', () => {
    expect(agentPollInterval([])).toBe(POLL_IDLE_MS);
    expect(POLL_IDLE_MS).toBeGreaterThanOrEqual(30_000);
    expect(agentPollInterval([session()])).toBe(POLL_IDLE_MS);
    expect(agentPollInterval([session(), session({ state: 'working' })])).toBe(POLL_INTERVAL_MS);
    // just started (one sample): poll again soon to classify it
    expect(agentPollInterval([session({ state: 'started', cpuWindow: [{ at: 0, cpu: 0 }] })])).toBe(POLL_INTERVAL_MS);
    // a quiet session whose latest sample was busy: confirm the working stretch quickly
    expect(agentPollInterval([session({ cpuWindow: [{ at: 0, cpu: 0 }, { at: 1, cpu: 0 }, { at: 2, cpu: 25 }] })])).toBe(POLL_INTERVAL_MS);
    expect(agentPollInterval([], 2)).toBe(60_000);
    expect(agentPollInterval([session({ state: 'working' })], 3)).toBe(15_000);
    expect(agentPollInterval([], NaN)).toBe(POLL_IDLE_MS);
  });

  it('the loop really ticks at 30 s with nothing running and 5 s while an agent works (fake timers)', async () => {
    vi.useFakeTimers();
    let rows = base();
    const log: string[][] = [];
    const poller = new AgentPoller({ platform: 'darwin', selfPid: SELF, exec: fakePs(() => rows, log), now: () => Date.now() });
    const psCalls = () => log.filter((c) => c[1] === '-axo').length;
    poller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(psCalls()).toBe(3); // t=0, 30 s, 60 s
    rows = [...base(), { pid: 700, ppid: 1, cpu: 60, comm: '/opt/homebrew/bin/claude', args: '--resume' }];
    log.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    // first sighting at the next 30 s tick, then every 5 s once hot/working
    expect(poller.sessions()[0]?.state).toBe('working');
    expect(psCalls()).toBeGreaterThanOrEqual(7);
    expect(log.filter((c) => c[1] === '-o')).toHaveLength(1); // argv fetched once, cached per pid
    poller.stop();
    log.length = 0;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(log).toHaveLength(0);
  });

  it('a stop/start during an in-flight tick leaves one loop, not two', async () => {
    vi.useFakeTimers();
    const log: string[][] = [];
    const ps = fakePs(base, log);
    let release: () => void = () => undefined;
    let slow = true;
    const poller = new AgentPoller({
      platform: 'darwin',
      selfPid: SELF,
      exec: async (f, a) => {
        if (slow) await new Promise<void>((r) => (release = r));
        return ps(f, a);
      },
    });
    poller.start();
    await vi.advanceTimersByTimeAsync(0); // first tick waits in exec
    poller.stop();
    poller.start();
    slow = false;
    release();
    await vi.advanceTimersByTimeAsync(90_000);
    const ticks = log.filter((c) => c[1] === '-axo').length;
    expect(ticks).toBeLessThanOrEqual(5); // one 30 s loop (+ the stale in-flight tick), never a doubled cadence
    poller.stop();
  });
});

describe('two-step ps: no args column, argv only for candidates (classification unchanged)', () => {
  it('parses comm-only output with spaces in the path and fetches args for agent names only', async () => {
    expect(parsePsCommOutput('  12   1   0.5 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n')[0].comm).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    expect(isAgentCandidate('/opt/homebrew/bin/claude')).toBe(true);
    expect(isAgentCandidate('/Applications/Claude.app/Contents/MacOS/Claude')).toBe(false); // H6: desktop app, no args needed
    expect(isAgentCandidate('/Applications/Codex.app/Contents/MacOS/codex')).toBe(false);
    expect(isAgentCandidate('/bin/zsh')).toBe(false);
    expect(parsePsArgsOutput('  7 /a/b c\n 8 x').get(7)).toBe('/a/b c');
    expect(argvFromCommandLine('/Users/me/My Tools/claude --resume x', '/Users/me/My Tools/claude')).toEqual(['--resume', 'x']);
    expect(argvFromCommandLine('claude', 'claude')).toEqual([]);
    expect(argvFromCommandLine('-zsh -l', 'zsh')).toEqual(['-l']);
  });

  it('keeps the H6 desktop exclusions, helper filtering, supervisors and ambiguous names', async () => {
    const rows = (): Row[] => [
      ...base(),
      { pid: 601, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude', args: '--resume abc' }, // a session
      { pid: 602, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude', args: '--bg-spare' }, // idle helper
      { pid: 603, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude', args: 'daemon run' }, // supervisor
      { pid: 604, ppid: 1, cpu: 50, comm: '/Applications/Claude.app/Contents/MacOS/Claude' }, // desktop app
      { pid: 605, ppid: 604, cpu: 50, comm: '/Users/me/.local/bin/claude', args: '--type=renderer' }, // Electron child
      { pid: 606, ppid: 1, cpu: 50, comm: '/usr/local/bin/goose', args: 'up' }, // the migration tool
      { pid: 607, ppid: 1, cpu: 50, comm: '/usr/local/bin/goose', args: 'session' }, // the agent
      { pid: 608, ppid: 1, cpu: 50, comm: '/Users/me/My Tools/codex', args: 'exec --json' }, // spaces in path
      { pid: 609, ppid: SELF, cpu: 50, comm: '/opt/homebrew/bin/claude', args: '-p hi' }, // Perch's own brain call
    ];
    const log: string[][] = [];
    const poller = new AgentPoller({ platform: 'darwin', selfPid: SELF, exec: fakePs(rows, log) });
    await poller.tick();
    expect(poller.sessions().map((s) => [s.pid, s.agent])).toEqual([
      [601, 'Claude Code'],
      [607, 'Goose'],
      [608, 'Codex'],
    ]);
    const argsCall = log.find((c) => c[1] === '-o')!;
    expect(argsCall[4].split(',').map(Number).sort()).toEqual([601, 602, 603, 605, 606, 607, 608, 609]); // never the .app paths
  });

  it('a failed args fetch skips the tick: candidates are never classified with empty argv', async () => {
    const warnings: string[] = [];
    const rows = (): Row[] => [...base(), { pid: 602, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude', args: '--bg-spare' }];
    const poller = new AgentPoller({ platform: 'darwin', selfPid: SELF, exec: fakePs(rows, [], { failArgs: true }), warn: (m) => warnings.push(m) });
    await poller.tick();
    expect(poller.sessions()).toEqual([]);
    expect(warnings[0]).toMatch(/ps -p failed/);
  });

  it('a candidate that exits between the two calls is dropped, the others classify', async () => {
    let second = false;
    const all: Row[] = [...base(), { pid: 601, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude', args: '--resume' }, { pid: 602, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/codex' }];
    const ps = fakePs(() => (second ? all.filter((r) => r.pid !== 602) : all));
    const poller = new AgentPoller({
      platform: 'darwin',
      selfPid: SELF,
      exec: async (f, a) => {
        const out = await ps(f, a);
        if (a[0] === '-axo') second = true;
        return out;
      },
    });
    await poller.tick();
    expect(poller.sessions().map((s) => s.pid)).toEqual([601]);
  });
});

describe('Keepwatch "no agents" hint (one shared status serves the agents poller)', () => {
  it('skips ps on idle ticks while a fresh status lists no agents, re-checks every HINT_MAX_SKIPS + 1 ticks', async () => {
    const log: string[][] = [];
    let hint: string[] | null = [];
    const ages: number[] = [];
    const poller = new AgentPoller({
      platform: 'darwin',
      selfPid: SELF,
      exec: fakePs(base, log),
      agentsHint: (maxAge) => {
        ages.push(maxAge);
        return hint;
      },
    });
    for (let i = 0; i < 2 * (HINT_MAX_SKIPS + 1); i++) await poller.tick();
    expect(log.filter((c) => c[1] === '-axo')).toHaveLength(2);
    expect(ages[0]).toBe(POLL_IDLE_MS); // only a status younger than the poll interval counts
    hint = null; // unknown (no Keepwatch, stale, or an old Keepwatch without `agents`) → ps every tick
    log.length = 0;
    for (let i = 0; i < 3; i++) await poller.tick();
    expect(log.filter((c) => c[1] === '-axo')).toHaveLength(3);
    hint = ['Claude Code'];
    log.length = 0;
    await poller.tick();
    expect(log.filter((c) => c[1] === '-axo')).toHaveLength(1);
  });

  it('never skips while sessions exist (exit and quiet detection need ps)', async () => {
    const log: string[][] = [];
    const rows = (): Row[] => [...base(), { pid: 601, ppid: 1, cpu: 0, comm: '/opt/homebrew/bin/claude' }];
    let hint: string[] | null = null;
    const poller = new AgentPoller({ platform: 'darwin', selfPid: SELF, exec: fakePs(rows, log), agentsHint: () => hint });
    await poller.tick();
    expect(poller.sessions()).toHaveLength(1);
    hint = []; // a stale or wrong "none" must not hide a known session's exit or CPU
    log.length = 0;
    for (let i = 0; i < 4; i++) await poller.tick();
    expect(log.filter((c) => c[1] === '-axo')).toHaveLength(4);
  });
});

describe('TtlCache (the shared keepwatch status)', () => {
  it('reuses a value within the TTL, refetches after, coalesces concurrent calls, caches failures', async () => {
    let t = 0;
    let calls = 0;
    let fail = false;
    const updates: (number | null)[] = [];
    const c = new TtlCache<number>(
      async () => {
        calls++;
        if (fail) throw new Error('boom');
        return calls;
      },
      { ttlMs: 3000, now: () => t },
    );
    c.onUpdate((v) => updates.push(v));
    expect(c.peek()).toBeUndefined();
    const [a, b] = await Promise.all([c.get(), c.get()]);
    expect([a, b, calls]).toEqual([1, 1, 1]);
    t = 2999;
    expect(await c.get()).toBe(1);
    expect(c.peek()).toBe(1);
    t = 3000;
    expect(c.peek()).toBeUndefined();
    expect(c.peek(10_000)).toBe(1); // a longer max age accepts the older value without fetching
    expect(calls).toBe(1);
    expect(await c.get()).toBe(2);
    expect(await c.get(60_000)).toBe(2);
    fail = true;
    t = 10_000;
    expect(await c.get()).toBeNull();
    expect(await c.get()).toBeNull(); // the failure is cached for the TTL: not hit twice
    expect(calls).toBe(3);
    expect(updates).toEqual([1, 2, null]);
    c.invalidate();
    expect(c.peek(1e9)).toBeUndefined();
  });

  it('one `keepwatch status --json` spawn serves the privacy poll, battery and agents hint within the TTL', async () => {
    const STATUS = '{"agents":[],"power":{"lowPowerMode":true,"onBattery":true,"thermal":"nominal"},"privacy":{"micInUse":false,"cameraInUse":false,"micUsers":[]}}';
    let spawns = 0;
    let t = 1000;
    const exec = async (cmd: string, args: string[]): Promise<ExecResult> => {
      if (args[0] === 'status') spawns++;
      return { stdout: cmd.endsWith('zsh') ? '/opt/homebrew/bin/keepwatch\n' : STATUS, stderr: '', code: 0 };
    };
    const cli = new KeepwatchCli({ exec, env: { SHELL: '/bin/zsh' }, exists: async () => true, now: () => t });
    const a = await cli.status(t);
    const b = await cli.status(t, 60_000);
    expect(spawns).toBe(1);
    expect(a).toBe(b);
    expect(cli.statusCache.peek(30_000)?.agents).toEqual([]);
    expect(a?.lowPowerMode).toBe(true);
    expect(a?.agentsKnown).toBe(true);
    t += 3000;
    await cli.status(t);
    expect(spawns).toBe(2);
  });

  it('parser: lowPowerMode and agentsKnown (an old Keepwatch without `agents` is "unknown", not "none")', () => {
    expect(parseKeepwatchStatus('{"power":{"lowPowerMode":false}}', 0)).toMatchObject({ lowPowerMode: false, agentsKnown: false, agents: [] });
    expect(parseKeepwatchStatus('{"agents":["Codex"]}', 0)).toMatchObject({ lowPowerMode: null, agentsKnown: true, agents: ['Codex'] });
  });
});

describe('privacyPollInterval (adaptive privacy poll)', () => {
  const now = 1_000_000;
  it('4 s while in use or just changed, 12 s quiet, 30 s away', () => {
    expect(privacyPollInterval({ active: true, lastEdgeAt: null, now, idleSeconds: 9999 })).toBe(PRIVACY_POLL_MS);
    expect(privacyPollInterval({ active: false, lastEdgeAt: now - PRIVACY_RECENT_EDGE_MS + 1, now, idleSeconds: 0 })).toBe(PRIVACY_POLL_MS);
    expect(privacyPollInterval({ active: false, lastEdgeAt: now - PRIVACY_RECENT_EDGE_MS, now, idleSeconds: 0 })).toBe(PRIVACY_POLL_QUIET_MS);
    expect(privacyPollInterval({ active: false, lastEdgeAt: null, now, idleSeconds: 0 })).toBeGreaterThanOrEqual(12_000);
    expect(privacyPollInterval({ active: false, lastEdgeAt: null, now, idleSeconds: 301 })).toBe(PRIVACY_POLL_AWAY_MS);
  });
  it('the power multiplier stretches quiet (capped at 30 s) and away, never the active interval', () => {
    expect(privacyPollInterval({ active: true, lastEdgeAt: null, now, idleSeconds: 0, multiplier: 3 })).toBe(PRIVACY_POLL_MS);
    expect(privacyPollInterval({ active: false, lastEdgeAt: null, now, idleSeconds: 0, multiplier: 2 })).toBe(24_000);
    expect(privacyPollInterval({ active: false, lastEdgeAt: null, now, idleSeconds: 0, multiplier: 3 })).toBe(PRIVACY_POLL_QUIET_MAX_MS);
    expect(privacyPollInterval({ active: false, lastEdgeAt: null, now, idleSeconds: 400, multiplier: 3 })).toBe(90_000);
  });

  it('the Watch loop follows the state: 12 s quiet, 4 s once the mic is on and for 2 min after it goes off', async () => {
    vi.useFakeTimers();
    const T0 = new Date('2026-12-01T10:00:00').getTime();
    vi.setSystemTime(T0);
    const st = (mic: boolean): PrivacyState => ({ micInUse: mic, cameraInUse: false, micUsers: mic ? [{ id: 'us.zoom.xos', name: 'Zoom' }] : [], cameraUsers: [], micMuted: null, at: Date.now() });
    let mic = false;
    let probes = 0;
    const provider: PrivacyProvider = {
      name: 'fake',
      probe: async (): Promise<PrivacySample> => {
        probes++;
        return { state: st(mic), availability: { kind: 'ok' } };
      },
      runningApps: async () => [],
    };
    const w = new Watch({
      getSettings: () => ({ petId: 'cat', kidMode: false, speechBubbles: true, dndUntil: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, stretchReminders: false, petNames: {}, watch: { ...defaultWatchSettings(), btw: { ...defaultWatchSettings().btw, battery: false, agentRecap: false, security: false, facts: false, longSession: false, timeOfDay: false } } }),
      platform: 'darwin',
      provider,
      idleSeconds: () => 10,
      exists: async () => true,
      exec: async () => ({ stdout: '', stderr: '', code: null }),
    });
    w.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probes).toBe(6); // t=0 then every 12 s
    expect(w.nextPrivacyDelay()).toBe(PRIVACY_POLL_QUIET_MS);
    mic = true;
    probes = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.nextPrivacyDelay()).toBe(PRIVACY_POLL_MS);
    expect(probes).toBeGreaterThanOrEqual(12);
    mic = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.nextPrivacyDelay()).toBe(PRIVACY_POLL_MS); // within 2 min of the micOff edge
    await vi.advanceTimersByTimeAsync(120_000);
    expect(w.nextPrivacyDelay()).toBe(PRIVACY_POLL_QUIET_MS);
    w.stop();
    probes = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probes).toBe(0);
  });
});

describe('spawns per minute, simulated (macOS with Keepwatch, normal power profile)', () => {
  it('no agents and nothing in use: about 5.5 spawns/min, down from 27', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00').getTime());
    const log: string[][] = [];
    const cli = new KeepwatchCli({
      exec: async (cmd, args) => {
        if (args[0] === 'status') log.push(['keepwatch', 'status']);
        return { stdout: cmd.endsWith('zsh') ? '/kw\n' : '{"agents":[],"privacy":{"micInUse":false,"cameraInUse":false,"micUsers":[]}}', stderr: '', code: 0 };
      },
      env: { SHELL: '/bin/zsh' },
      exists: async () => true,
    });
    const provider: PrivacyProvider = {
      name: 'kw',
      probe: async (now) => {
        const s = await cli.status(now);
        return { state: s?.privacy ?? null, availability: { kind: 'ok' } };
      },
      runningApps: async () => [],
    };
    const w = new Watch({
      getSettings: () => ({ petId: 'cat', kidMode: false, speechBubbles: true, dndUntil: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, stretchReminders: false, petNames: {}, watch: { ...defaultWatchSettings(), btw: { ...defaultWatchSettings().btw, battery: false, agentRecap: false, security: false, facts: false, longSession: false, timeOfDay: false } } }),
      platform: 'darwin',
      provider,
      idleSeconds: () => 10,
      exists: async () => true,
      exec: async () => ({ stdout: '', stderr: '', code: null }),
    });
    const poller = new AgentPoller({
      platform: 'darwin',
      selfPid: SELF,
      exec: fakePs(base, log),
      agentsHint: (age) => {
        const s = cli.statusCache.peek(age);
        return s && s.agentsKnown ? s.agents : null;
      },
    });
    w.start();
    poller.start();
    await vi.advanceTimersByTimeAsync(60_000); // warm-up
    log.length = 0;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const perMin = log.length / 10;
    expect(perMin).toBeLessThanOrEqual(6);
    expect(log.filter((c) => c[0] === 'keepwatch').length / 10).toBe(5);
    w.stop();
    poller.stop();
  });

  it('the event payloads still flow through the adaptive loop', async () => {
    vi.useFakeTimers();
    const events: AgentEvent[] = [];
    const poller = new AgentPoller({ platform: 'darwin', selfPid: SELF, exec: fakePs(() => [...base(), { pid: 601, ppid: 1, cpu: 50, comm: '/opt/homebrew/bin/claude' }]) });
    poller.on('event', (e: AgentEvent) => events.push(e));
    poller.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events.map((e) => e.type)).toEqual(['agentStarted', 'agentWorking']);
    poller.stop();
    expect(events.at(-1)?.type).toBe('agentExited');
  });
});
