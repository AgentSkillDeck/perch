/**
 * Polls the process list every 5 s and runs the shared agent classifier
 * (src/shared/agents.ts). execFile only, never shell strings. A tick that
 * fails (ps missing, PowerShell slow, parse error) is skipped silently; the
 * poller never throws out of a timer.
 *
 *  - macOS / Linux: `ps -axo pid,ppid,pcpu,comm,args`
 *  - Windows: PowerShell Get-CimInstance Win32_Process + Get-Process (cumulative
 *    CPU seconds, converted to percent per tick)
 *  - cwd: resolved lazily once per new session (`lsof -a -p <pid> -d cwd -Fn` on
 *    macOS, readlink /proc/<pid>/cwd on Linux, unavailable on Windows)
 *
 * Events: 'event' (AgentEvent), 'update' (AgentSession[]).
 */
import { EventEmitter } from 'node:events';
import { execFile as nodeExecFile } from 'node:child_process';
import { readlink } from 'node:fs/promises';
import {
  cpuPercentFromCumulative,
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

export interface AgentPollerOptions {
  intervalMs?: number;
  platform?: NodeJS.Platform;
  selfPid?: number;
  /** injectable for tests; defaults to node:child_process.execFile */
  exec?: ExecFn;
  /** injectable for tests; defaults to fs.readlink (linux cwd) */
  readLink?: (path: string) => Promise<string>;
  now?: () => number;
  warn?: (msg: string) => void;
}

/** Promise wrapper over execFile: no shell, capped output, killed on timeout. Rejects on any failure. */
export function execCapture(file: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    nodeExecFile(file, args, { timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (err && !stdout) reject(err);
      else resolve(String(stdout ?? ''));
    });
  });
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
  private readonly now: () => number;
  private readonly warn: (msg: string) => void;

  constructor(opts: AgentPollerOptions = {}) {
    super();
    this.intervalMs = opts.intervalMs ?? POLL_INTERVAL_MS;
    this.platform = opts.platform ?? process.platform;
    this.selfPid = opts.selfPid ?? process.pid;
    this.exec = opts.exec ?? execCapture;
    this.readLink = opts.readLink ?? ((p) => readlink(p));
    this.now = opts.now ?? Date.now;
    this.warn = opts.warn ?? (() => undefined);
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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
      if (!samples) return;
      const now = this.now();
      const { sessions, events } = stepAgents(this.state, samples, now, { excludePids: this.excluded, selfPid: this.selfPid });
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
    const out = await this.exec('ps', ['-axo', 'pid,ppid,pcpu,comm,args'], EXEC_TIMEOUT_MS);
    return parsePsOutput(out);
  }

  private async sampleWindows(): Promise<ProcSample[] | null> {
    const a = windowsArgs();
    const [procs, cpu] = await Promise.all([this.exec('powershell.exe', a.procs, EXEC_TIMEOUT_MS * 2), this.exec('powershell.exe', a.cpu, EXEC_TIMEOUT_MS * 2)]);
    const raw = parseWindowsOutput(procs, cpu);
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
