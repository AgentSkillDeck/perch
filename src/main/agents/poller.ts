/**
 * Polls the process list and runs the shared agent classifier (src/shared/agents.ts). Adaptive (perf REPORT
 * fix 2): every 5 s while a session is working (or just showed CPU / just started), else every 30 s, times
 * the power-profile multiplier. execFile only, never shell strings. A tick that fails (ps missing,
 * PowerShell slow, parse error) is skipped silently; the poller never throws out of a timer.
 *
 *  - macOS: `ps -axo pid=,ppid=,pcpu=,comm=` (no args column; pcpu is a decaying ~1 min average there), then
 *    `ps -o pid=,args= -p <pids>` only for new agent candidates (args cached per pid). With no session and a
 *    fresh Keepwatch status saying "no agents" (`agentsHint`), the ps call is skipped (re-checked every
 *    HINT_MAX_SKIPS + 1 ticks regardless).
 *  - Linux: /proc/<pid>/stat + cmdline (cumulative CPU seconds → percent per tick; procps pcpu is a
 *    lifetime average, review H7)
 *  - Windows: one PowerShell Get-CimInstance Win32_Process call (User+KernelModeTime → percent per tick)
 *  - cwd: resolved lazily once per new session (`lsof -a -p <pid> -d cwd -Fn` on
 *    macOS, readlink /proc/<pid>/cwd on Linux, unavailable on Windows)
 *
 * Events: 'event' (AgentEvent), 'update' (AgentSession[]).
 */
import { EventEmitter } from 'node:events';
import { execFile as nodeExecFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import {
  argvFromCommandLine,
  cpuPercentFromCumulative,
  isAgentCandidate,
  parsePsArgsOutput,
  parsePsCommOutput,
  WORKING_CPU_PCT,
  parseProcStat,
  parseWindowsOutput,
  stepAgents,
  windowsArgs,
  type AgentEvent,
  type AgentSession,
  type ProcSample,
} from '../../shared/agents.js';

/** while any session is working (or hot: just started, or its last sample was busy) */
export const POLL_INTERVAL_MS = 5000;
/** no session, or every session quiet */
export const POLL_IDLE_MS = 30_000;
/** idle ticks in a row that may trust a Keepwatch "no agents" hint before ps runs anyway */
export const HINT_MAX_SKIPS = 3;

/**
 * Delay before the next poll (pure). Working or hot sessions: `workingMs`; otherwise `idleMs`. Both times the
 * power multiplier (1 normal, 2 battery, 3 low).
 */
export function agentPollInterval(sessions: readonly AgentSession[], multiplier = 1, workingMs = POLL_INTERVAL_MS, idleMs = POLL_IDLE_MS): number {
  const m = Number.isFinite(multiplier) && multiplier > 1 ? multiplier : 1;
  const hot = sessions.some((s) => s.state === 'working' || s.cpuWindow.length < 2 || (s.cpuWindow.at(-1)?.cpu ?? 0) >= WORKING_CPU_PCT);
  return (hot ? workingMs : idleMs) * m;
}
export const EXEC_TIMEOUT_MS = 4000;
const MAX_BUFFER = 16 * 1024 * 1024;

export type ExecFn = (file: string, args: string[], timeoutMs: number) => Promise<string>;
/** linux: the /proc reader (injectable); returns `{ stat, cmdline }` per pid */
export type ProcReader = () => Promise<{ stat: string; cmdline: string }[]>;

export interface AgentPollerOptions {
  /** interval while a session is working (default POLL_INTERVAL_MS) */
  intervalMs?: number;
  /** interval with no working session (default POLL_IDLE_MS) */
  idleIntervalMs?: number;
  /**
   * macOS: agent names from a FRESH shared `keepwatch status` no older than `maxAgeMs`, or null when unknown.
   * Must never spawn (peek the cache). [] lets an idle tick skip ps.
   */
  agentsHint?: (maxAgeMs: number) => string[] | null;
  platform?: NodeJS.Platform;
  selfPid?: number;
  /** injectable for tests; defaults to node:child_process.execFile */
  exec?: ExecFn;
  /** injectable for tests; defaults to fs.readlink (linux cwd) */
  readLink?: (path: string) => Promise<string>;
  /** injectable for tests; defaults to reading /proc (linux samples) */
  readProc?: ProcReader;
  now?: () => number;
  warn?: (msg: string) => void;
}

/**
 * Promise wrapper over execFile: no shell, capped output, killed on timeout. Rejects on any failure, including a
 * timeout with partial output: a truncated process list must never read as "every agent exited" (review M17).
 */
export function execCapture(file: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    nodeExecFile(file, args, { timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout ?? ''));
    });
  });
}

/** Reads every numeric /proc/<pid>/{stat,cmdline}; unreadable entries (races, permissions) are skipped. */
export async function readProcDefault(): Promise<{ stat: string; cmdline: string }[]> {
  const names = (await readdir('/proc')).filter((n) => /^\d+$/.test(n));
  const out: { stat: string; cmdline: string }[] = [];
  const CONCURRENCY = 32;
  for (let i = 0; i < names.length; i += CONCURRENCY) {
    const slice = names.slice(i, i + CONCURRENCY);
    const rows = await Promise.all(
      slice.map(async (n) => {
        try {
          const [stat, cmdline] = await Promise.all([readFile(`/proc/${n}/stat`, 'utf8'), readFile(`/proc/${n}/cmdline`, 'utf8').catch(() => '')]);
          return { stat, cmdline };
        } catch {
          return null;
        }
      }),
    );
    for (const r of rows) if (r) out.push(r);
  }
  return out;
}

export class AgentPoller extends EventEmitter {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  /** bumped by start/stop so a tick in flight across a restart cannot keep a second loop alive */
  private gen = 0;
  private multiplier = 1;
  private hintSkips = 0;
  /** macOS: argv per `pid:ppid:comm` for agent candidates seen on the previous tick */
  private argsCache = new Map<string, string[]>();
  private inFlight = false;
  private state: AgentSession[] = [];
  private excluded = new Set<number>();
  private readonly cwdCache = new Map<string, string>();
  private readonly cwdPending = new Set<string>();
  /** windows: cumulative CPU seconds per pid from the previous tick */
  private prevCpu = new Map<number, number>();
  private prevAt: number | null = null;

  private readonly intervalMs: number;
  private readonly idleIntervalMs: number;
  private readonly agentsHint: ((maxAgeMs: number) => string[] | null) | null;
  private readonly platform: NodeJS.Platform;
  private readonly selfPid: number;
  private readonly exec: ExecFn;
  private readonly readLink: (path: string) => Promise<string>;
  private readonly readProc: ProcReader;
  private readonly now: () => number;
  private readonly warn: (msg: string) => void;

  constructor(opts: AgentPollerOptions = {}) {
    super();
    this.intervalMs = opts.intervalMs ?? POLL_INTERVAL_MS;
    this.idleIntervalMs = opts.idleIntervalMs ?? POLL_IDLE_MS;
    this.agentsHint = opts.agentsHint ?? null;
    this.platform = opts.platform ?? process.platform;
    this.selfPid = opts.selfPid ?? process.pid;
    this.exec = opts.exec ?? execCapture;
    this.readLink = opts.readLink ?? ((p) => readlink(p));
    this.readProc = opts.readProc ?? readProcDefault;
    this.now = opts.now ?? Date.now;
    this.warn = opts.warn ?? (() => undefined);
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.schedule(0);
  }

  /** setTimeout chain: the next delay is chosen after each tick from the sessions it saw. */
  private schedule(delayMs: number): void {
    const gen = this.gen;
    this.timer = setTimeout(() => {
      void (async () => {
        if (gen !== this.gen || !this.active) return;
        await this.tick();
        if (gen !== this.gen || !this.active) return;
        this.schedule(this.nextDelay());
      })();
    }, delayMs);
    this.timer.unref?.();
  }

  /** The delay the loop will use after the current state. */
  nextDelay(): number {
    return agentPollInterval(this.state, this.multiplier, this.intervalMs, this.idleIntervalMs);
  }

  /** Power profile multiplier for both intervals (1 normal, 2 battery, 3 low). Applies from the next tick. */
  setIntervalMultiplier(m: number): void {
    this.multiplier = Number.isFinite(m) && m >= 1 ? m : 1;
  }

  /** Longest gap credited as working time: three of the longest interval in use (review L22). */
  private maxDtMs(): number {
    return Math.max(this.intervalMs, this.idleIntervalMs) * this.multiplier * 3;
  }

  /** Stops polling and forgets every session: each one gets an `agentExited` so listeners don't keep stale time (review M16). */
  stop(): void {
    this.active = false;
    this.gen++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.argsCache.clear();
    this.hintSkips = 0;
    const gone = this.state;
    this.state = [];
    this.prevCpu = new Map();
    this.prevAt = null;
    this.cwdCache.clear();
    this.cwdPending.clear();
    for (const s of gone) this.safeEmit('event', { type: 'agentExited', session: s } satisfies AgentEvent);
    if (gone.length) this.safeEmit('update', []);
  }

  get running(): boolean {
    return this.active;
  }

  /** Current sessions (a copy). */
  sessions(): AgentSession[] {
    return this.state.map((s) => ({ ...s, cpuWindow: [...s.cpuWindow] }));
  }

  setExcludedPids(pids: Iterable<number>): void {
    this.excluded = new Set(pids);
  }

  excludePid(pid: number): void {
    this.excluded.add(pid);
  }

  unexcludePid(pid: number): void {
    this.excluded.delete(pid);
  }

  /** One poll. Never rejects. Exposed so a host can poll on its own schedule. */
  async tick(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      if (this.platform === 'darwin' && this.hintSaysNone() && this.hintSkips < HINT_MAX_SKIPS) {
        this.hintSkips++;
        return;
      }
      this.hintSkips = 0;
      const samples = await this.sample();
      if (!samples || samples.length === 0) return;
      // a sample without our own pid is partial (a slow or truncated list): skip the tick rather than
      // declaring every agent gone (review M17)
      if (!samples.some((s) => s.pid === this.selfPid)) {
        this.warn('agent poll skipped: partial process list');
        return;
      }
      const now = this.now();
      const { sessions, events } = stepAgents(this.state, samples, now, {
        excludePids: this.excluded,
        selfPid: this.selfPid,
        platform: this.platform === 'win32' ? 'win32' : 'posix',
        maxDtMs: this.maxDtMs(),
      });
      for (const s of sessions) {
        const cwd = this.cwdCache.get(s.key);
        if (cwd && !s.cwd) s.cwd = cwd;
      }
      this.state = sessions;
      for (const e of events) {
        if (e.type === 'agentStarted') this.resolveCwd(e.session);
        if (e.type === 'agentExited') {
          this.cwdCache.delete(e.session.key);
          this.cwdPending.delete(e.session.key);
        }
      }
      for (const e of events) this.safeEmit('event', e);
      if (events.length) this.safeEmit('update', this.sessions());
    } catch (err) {
      this.warn(`agent poll failed: ${(err as Error)?.message ?? err}`);
    } finally {
      this.inFlight = false;
    }
  }

  private safeEmit(name: string, payload: unknown): void {
    try {
      this.emit(name, payload);
    } catch (err) {
      this.warn(`agent listener threw: ${(err as Error)?.message ?? err}`);
    }
  }

  private async sample(): Promise<ProcSample[] | null> {
    if (this.platform === 'win32') return this.sampleWindows();
    if (this.platform === 'linux') return this.sampleLinux();
    return this.sampleMac();
  }

  /** True when this idle tick may skip ps: no session, and a fresh Keepwatch status lists no agents. */
  private hintSaysNone(): boolean {
    if (!this.agentsHint || this.state.length > 0) return false;
    let agents: string[] | null = null;
    try {
      agents = this.agentsHint(this.nextDelay());
    } catch {
      agents = null;
    }
    return Array.isArray(agents) && agents.length === 0;
  }

  /**
   * macOS: the process list without arguments (most of ps's cost is formatting ~1000 command lines), then the
   * argv of new agent candidates only. Candidates whose argv cannot be read are never classified with empty
   * args (that would let `--bg-spare` helpers and `claude daemon` through): the tick is skipped instead.
   */
  private async sampleMac(): Promise<ProcSample[] | null> {
    const out = await this.exec('ps', ['-axo', 'pid=,ppid=,pcpu=,comm='], EXEC_TIMEOUT_MS);
    const samples = parsePsCommOutput(out);
    const key = (p: ProcSample) => `${p.pid}:${p.ppid}:${p.comm}`;
    const next = new Map<string, string[]>();
    const need: ProcSample[] = [];
    for (const p of samples) {
      if (p.pid === this.selfPid || !isAgentCandidate(p.comm)) continue;
      const cached = this.argsCache.get(key(p));
      if (cached) {
        p.args = cached;
        next.set(key(p), cached);
      } else need.push(p);
    }
    const gone = new Set<number>();
    if (need.length) {
      // rejects when every listed pid has exited (ps exits 1): the tick is skipped, the next one sees them gone
      const argsOut = await this.exec('ps', ['-o', 'pid=,args=', '-p', need.map((p) => p.pid).join(',')], EXEC_TIMEOUT_MS);
      const byPid = parsePsArgsOutput(argsOut);
      for (const p of need) {
        const full = byPid.get(p.pid);
        if (full === undefined) {
          gone.add(p.pid); // exited between the two calls
          continue;
        }
        p.args = argvFromCommandLine(full, p.comm);
        next.set(key(p), p.args);
      }
    }
    this.argsCache = next;
    return gone.size ? samples.filter((p) => !gone.has(p.pid)) : samples;
  }

  /** Cumulative CPU seconds per pid → percent of one core since the previous tick (windows and linux). */
  private toPercent(raw: ProcSample[]): ProcSample[] {
    const now = this.now();
    const dt = this.prevAt === null ? 0 : now - this.prevAt;
    const next = new Map<number, number>();
    for (const s of raw) {
      const seconds = s.cpu;
      next.set(s.pid, seconds);
      const before = this.prevCpu.get(s.pid);
      s.cpu = before === undefined || dt <= 0 ? 0 : cpuPercentFromCumulative(before, seconds, dt);
    }
    this.prevCpu = next;
    this.prevAt = now;
    return raw;
  }

  private async sampleWindows(): Promise<ProcSample[] | null> {
    const procs = await this.exec('powershell.exe', windowsArgs().procs, EXEC_TIMEOUT_MS * 2);
    const raw = parseWindowsOutput(procs);
    return raw ? this.toPercent(raw) : null;
  }

  private async sampleLinux(): Promise<ProcSample[] | null> {
    const rows = await this.readProc();
    const raw: ProcSample[] = [];
    for (const r of rows) {
      const p = parseProcStat(r.stat, r.cmdline);
      if (p) raw.push({ pid: p.pid, ppid: p.ppid, cpu: p.cpuSeconds, comm: p.comm, args: p.args });
    }
    return this.toPercent(raw);
  }

  private resolveCwd(session: AgentSession): void {
    if (session.cwd || this.cwdCache.has(session.key) || this.cwdPending.has(session.key)) return;
    if (this.platform === 'win32') return;
    this.cwdPending.add(session.key);
    const done = (cwd: string | null) => {
      this.cwdPending.delete(session.key);
      if (!cwd) return;
      this.cwdCache.set(session.key, cwd);
      let changed = false;
      for (const s of this.state) {
        if (s.key === session.key && !s.cwd) {
          s.cwd = cwd;
          changed = true;
        }
      }
      if (changed) this.safeEmit('update', this.sessions());
    };
    const task =
      this.platform === 'linux'
        ? this.readLink(`/proc/${session.pid}/cwd`).then((p) => p || null)
        : this.exec('lsof', ['-a', '-p', String(session.pid), '-d', 'cwd', '-Fn'], EXEC_TIMEOUT_MS).then(parseLsofCwd);
    task.then(done, () => done(null));
  }
}

/** The `n` line of `lsof -Fn` output, or null. */
export function parseLsofCwd(out: string): string | null {
  for (const line of String(out ?? '').split(/\r?\n/)) {
    if (line.startsWith('n') && line.length > 1) return line.slice(1).trim() || null;
  }
  return null;
}
