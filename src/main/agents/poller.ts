/**
 * Polls the process list every 5 s and runs the shared agent classifier
 * (src/shared/agents.ts). execFile only, never shell strings. A tick that
 * fails (ps missing, PowerShell slow, parse error) is skipped silently; the
 * poller never throws out of a timer.
 *
 *  - macOS: `ps -axo pid,ppid,pcpu,comm,args` (pcpu is a decaying ~1 min average there)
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
  cpuPercentFromCumulative,
  parseProcStat,
  parsePsOutput,
  parseWindowsOutput,
  stepAgents,
  windowsArgs,
  type AgentEvent,
  type AgentSession,
  type ProcSample,
} from '../../shared/agents.js';

export const POLL_INTERVAL_MS = 5000;
export const EXEC_TIMEOUT_MS = 4000;
const MAX_BUFFER = 16 * 1024 * 1024;

export type ExecFn = (file: string, args: string[], timeoutMs: number) => Promise<string>;
/** linux: the /proc reader (injectable); returns `{ stat, cmdline }` per pid */
export type ProcReader = () => Promise<{ stat: string; cmdline: string }[]>;

export interface AgentPollerOptions {
  intervalMs?: number;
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
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private state: AgentSession[] = [];
  private excluded = new Set<number>();
  private readonly cwdCache = new Map<string, string>();
  private readonly cwdPending = new Set<string>();
  /** windows: cumulative CPU seconds per pid from the previous tick */
  private prevCpu = new Map<number, number>();
  private prevAt: number | null = null;

  private readonly intervalMs: number;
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
    this.platform = opts.platform ?? process.platform;
    this.selfPid = opts.selfPid ?? process.pid;
    this.exec = opts.exec ?? execCapture;
    this.readLink = opts.readLink ?? ((p) => readlink(p));
    this.readProc = opts.readProc ?? readProcDefault;
    this.now = opts.now ?? Date.now;
    this.warn = opts.warn ?? (() => undefined);
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  /** Stops polling and forgets every session: each one gets an `agentExited` so listeners don't keep stale time (review M16). */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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
    return this.timer !== null;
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
        maxDtMs: this.intervalMs * 3,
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
    const out = await this.exec('ps', ['-axo', 'pid,ppid,pcpu,comm,args'], EXEC_TIMEOUT_MS);
    return parsePsOutput(out);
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
