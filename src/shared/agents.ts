/**
 * AI coding-agent detection (pure). Perch notices when the user's own agents
 * (Claude Code, Codex, Gemini CLI, ...) are running in a terminal and whether
 * they are busy, so the pet can "supervise" them. Matching rules follow
 * Keepwatch's AgentProcesses.swift: exact, case-insensitive match on the
 * executable basename only (never on arguments), idle helpers and supervisors
 * ignored. No Node, Electron or DOM imports: the main-process poller in
 * src/main/agents/poller.ts feeds `stepAgents` with process samples.
 */

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** Executable basename (lowercase) -> display name. */
export const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  aider: 'Aider',
  opencode: 'OpenCode',
  goose: 'Goose',
  amp: 'Amp',
  'cursor-agent': 'Cursor Agent',
  qwen: 'Qwen Code',
  crush: 'Crush',
};

/** Argument markers of helper processes that are not a session of their own. */
export const IDLE_HELPER_MARKERS = ['--bg-spare', '/spare/', '--bg-pty-host'] as const;
/** First-argument subcommands of long-lived supervisors (`claude daemon run`). */
export const SUPERVISOR_SUBCOMMANDS: ReadonlySet<string> = new Set(['daemon']);

/** Last path component of a posix or windows path, without a trailing `.exe`/`.cmd`/`.bat`. */
export function exeBasename(comm: string): string {
  const s = String(comm ?? '').trim();
  const cut = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  const base = cut >= 0 ? s.slice(cut + 1) : s;
  return base.replace(/\.(exe|cmd|bat)$/i, '');
}

/**
 * Display name of the agent this process is a session of, or null. `args` is
 * argv[1...] (argv[0] excluded). Helpers (`--bg-spare`, `/spare/`,
 * `--bg-pty-host`) and supervisors (`daemon` as first arg) are not sessions.
 */
export function matchAgent(comm: string, args: readonly string[]): string | null {
  const agent = AGENT_NAMES[exeBasename(comm).toLowerCase()];
  if (!agent) return null;
  const list = args ?? [];
  if (SUPERVISOR_SUBCOMMANDS.has(list[0] ?? '')) return null;
  for (const a of list) for (const m of IDLE_HELPER_MARKERS) if (a.includes(m)) return null;
  return agent;
}

// ---------------------------------------------------------------------------
// Process samples
// ---------------------------------------------------------------------------

export interface ProcSample {
  pid: number;
  ppid: number;
  /** percent of one core (ps pcpu). On Windows the poller converts cumulative seconds first. */
  cpu: number;
  /** executable path or name */
  comm: string;
  /** argv[1...] */
  args: string[];
  cwd?: string;
}

/**
 * Parse `ps -axo pid,ppid,pcpu,comm,args`. macOS truncates the comm column to
 * 16 characters, so when argv[0] extends the comm token it is taken as the
 * executable instead. Lines that do not start with three numbers (the header,
 * garbage) are skipped. argv[0] is dropped from `args`.
 */
export function parsePsOutput(text: string): ProcSample[] {
  const out: ProcSample[] = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(raw);
    if (!m) continue;
    const rest = m[4].trim();
    if (!rest) continue;
    const tokens = rest.split(/\s+/);
    let comm = tokens[0];
    let argv = tokens.slice(1);
    const first = argv[0];
    if (first !== undefined) {
      // argv[0] repeats the executable: as the full path (possibly longer than the
      // truncated comm), as the same string, or as its basename / a login-shell "-zsh".
      if (first.startsWith(comm) || comm.startsWith(first) || exeBasename(first) === exeBasename(comm) || exeBasename(first.replace(/^-/, '')) === exeBasename(comm)) {
        if (first.length > comm.length && first.startsWith(comm)) comm = first;
        argv = argv.slice(1);
      }
    }
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]) || 0, comm, args: argv });
  }
  return out;
}

const PS_SCRIPT_PROCS = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress';
const PS_SCRIPT_CPU = 'Get-Process | Select-Object Id,CPU | ConvertTo-Json -Compress';

/** execFile argument arrays for PowerShell on Windows (never shell strings). */
export function windowsArgs(): { procs: string[]; cpu: string[] } {
  return {
    procs: ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT_PROCS],
    cpu: ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT_CPU],
  };
}

/** Split a Windows command line into argv, honouring double quotes. */
export function splitCommandLine(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  let has = false;
  for (const ch of String(cmd ?? '')) {
    if (ch === '"') {
      inQuote = !inQuote;
      has = true;
    } else if (!inQuote && /\s/.test(ch)) {
      if (has) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (has) out.push(cur);
  return out;
}

function asArray(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  if (json && typeof json === 'object') return [json as Record<string, unknown>];
  return [];
}

function parseJsonLoose(text: string): unknown {
  try {
    return JSON.parse(String(text ?? '').replace(/^﻿/, '').trim() || 'null');
  } catch {
    return null;
  }
}

/**
 * Combine the two PowerShell outputs. `cpu` is the cumulative processor seconds
 * (Get-Process CPU) for the pid; the poller turns it into a percent with
 * `cpuPercentFromCumulative` using the previous tick. Missing CPU -> 0.
 */
export function parseWindowsOutput(procJson: string, cpuJson: string): ProcSample[] {
  const cpuBy = new Map<number, number>();
  for (const row of asArray(parseJsonLoose(cpuJson))) {
    const id = Number(row.Id);
    const cpu = Number(row.CPU);
    if (Number.isFinite(id)) cpuBy.set(id, Number.isFinite(cpu) ? cpu : 0);
  }
  const out: ProcSample[] = [];
  for (const row of asArray(parseJsonLoose(procJson))) {
    const pid = Number(row.ProcessId);
    if (!Number.isFinite(pid)) continue;
    const ppid = Number(row.ParentProcessId);
    const name = typeof row.Name === 'string' ? row.Name : '';
    const argv = typeof row.CommandLine === 'string' ? splitCommandLine(row.CommandLine) : [];
    const comm = argv[0] && exeBasename(argv[0]).toLowerCase() === exeBasename(name).toLowerCase() ? argv[0] : name;
    out.push({ pid, ppid: Number.isFinite(ppid) ? ppid : 0, cpu: cpuBy.get(pid) ?? 0, comm, args: argv.length ? argv.slice(1) : [] });
  }
  return out;
}

/** Percent of one core from two cumulative CPU-seconds readings `dtMs` apart. */
export function cpuPercentFromCumulative(prev: number, next: number, dtMs: number): number {
  if (!(dtMs > 0) || !Number.isFinite(prev) || !Number.isFinite(next)) return 0;
  const pct = ((next - prev) * 1000 * 100) / dtMs;
  return pct > 0 ? pct : 0;
}

// ---------------------------------------------------------------------------
// Sessions and the classifier
// ---------------------------------------------------------------------------

export type AgentState = 'started' | 'working' | 'quiet';

export interface AgentSession {
  /** `${pid}:${startedAt}`; a reused pid is a new session */
  key: string;
  pid: number;
  agent: string;
  cwd?: string;
  startedAt: number;
  state: AgentState;
  /** when the current working stretch began, null when not working */
  workingSince: number | null;
  totalWorkingMs: number;
  lastCpuAt: number;
  /** the last CPU_WINDOW samples (subtree percent) */
  cpuWindow: { at: number; cpu: number }[];
  /** an agentQuiet was announced for the latest working stretch */
  alerted: boolean;
}

export type AgentEventType = 'agentStarted' | 'agentWorking' | 'agentQuiet' | 'agentExited' | 'agentLongRun';

export interface AgentEvent {
  type: AgentEventType;
  session: AgentSession;
}

export interface StepOptions {
  /** pids whose subtrees are never sessions (Perch's own `claude -p` / `codex exec` brain calls) */
  excludePids: ReadonlySet<number>;
  /** Perch itself; its whole subtree is ignored */
  selfPid: number;
}

export const CPU_WINDOW = 3;
export const WORKING_CPU_PCT = 8;
export const WORKING_MIN_HITS = 2;
export const QUIET_CPU_PCT = 3;
export const QUIET_MIN_WORKING_MS = 20_000;
export const LONG_RUN_MS = 30 * 60_000;

function subtreeOf(roots: Iterable<number>, children: Map<number, number[]>): Set<number> {
  const seen = new Set<number>();
  const stack = [...roots];
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const c of children.get(pid) ?? []) if (!seen.has(c)) stack.push(c);
  }
  return seen;
}

/** Subtree CPU for each matched session root, with excluded subtrees removed. */
export function findAgentRoots(samples: readonly ProcSample[], opts: StepOptions): { sample: ProcSample; agent: string; cpu: number }[] {
  const children = new Map<number, number[]>();
  const byPid = new Map<number, ProcSample>();
  for (const s of samples) {
    byPid.set(s.pid, s);
    const list = children.get(s.ppid);
    if (list) list.push(s.pid);
    else children.set(s.ppid, [s.pid]);
  }
  const excluded = subtreeOf([...opts.excludePids, opts.selfPid], children);
  // a matched pid is a root unless it sits under another matched pid (nested agents count once)
  const matched = new Map<number, string>();
  for (const s of samples) {
    if (excluded.has(s.pid)) continue;
    const agent = matchAgent(s.comm, s.args);
    if (agent) matched.set(s.pid, agent);
  }
  const roots: { sample: ProcSample; agent: string; cpu: number }[] = [];
  for (const [pid, agent] of matched) {
    let p = byPid.get(pid)?.ppid ?? 0;
    let nested = false;
    const guard = new Set<number>();
    while (p > 0 && !guard.has(p)) {
      guard.add(p);
      if (matched.has(p)) {
        nested = true;
        break;
      }
      p = byPid.get(p)?.ppid ?? 0;
    }
    if (nested) continue;
    let cpu = 0;
    for (const q of subtreeOf([pid], children)) cpu += byPid.get(q)?.cpu ?? 0;
    roots.push({ sample: byPid.get(pid)!, agent, cpu });
  }
  roots.sort((a, b) => a.sample.pid - b.sample.pid);
  return roots;
}

/**
 * One tick of the tracker. Pure: returns new session objects and the events
 * this tick produced. Call it every ~5 s with the full process list.
 */
export function stepAgents(prev: readonly AgentSession[], samples: readonly ProcSample[], now: number, opts: StepOptions): { sessions: AgentSession[]; events: AgentEvent[] } {
  const events: AgentEvent[] = [];
  const roots = findAgentRoots(samples, opts);
  const prevByPid = new Map(prev.map((s) => [s.pid, s]));
  const sessions: AgentSession[] = [];
  const seen = new Set<number>();

  for (const r of roots) {
    const pid = r.sample.pid;
    seen.add(pid);
    const old = prevByPid.get(pid);
    if (!old || old.agent !== r.agent) {
      if (old) events.push({ type: 'agentExited', session: old });
      const s: AgentSession = {
        key: `${pid}:${now}`,
        pid,
        agent: r.agent,
        startedAt: now,
        state: 'started',
        workingSince: null,
        totalWorkingMs: 0,
        lastCpuAt: now,
        cpuWindow: [{ at: now, cpu: r.cpu }],
        alerted: false,
      };
      if (r.sample.cwd) s.cwd = r.sample.cwd;
      sessions.push(s);
      events.push({ type: 'agentStarted', session: s });
      continue;
    }

    const s: AgentSession = { ...old, cpuWindow: [...old.cpuWindow, { at: now, cpu: r.cpu }].slice(-CPU_WINDOW) };
    if (!s.cwd && r.sample.cwd) s.cwd = r.sample.cwd;
    const dt = Math.max(0, now - old.lastCpuAt);
    const prevTotal = s.totalWorkingMs;
    if (old.state === 'working') s.totalWorkingMs += dt;
    s.lastCpuAt = now;

    const win = s.cpuWindow;
    const hits = win.filter((w) => w.cpu >= WORKING_CPU_PCT).length;
    const sustained = hits >= WORKING_MIN_HITS;
    const idle = win.length >= CPU_WINDOW && win.every((w) => w.cpu < QUIET_CPU_PCT);

    if (s.state !== 'working' && sustained) {
      const announce = s.state === 'started' || s.alerted;
      s.state = 'working';
      s.workingSince = now;
      if (announce) events.push({ type: 'agentWorking', session: s });
    } else if (s.state === 'working') {
      const stretch = now - (s.workingSince ?? now);
      if (s.alerted && stretch >= QUIET_MIN_WORKING_MS) s.alerted = false;
      if (idle) {
        s.state = 'quiet';
        s.workingSince = null;
        if (stretch >= QUIET_MIN_WORKING_MS && !s.alerted) {
          s.alerted = true;
          events.push({ type: 'agentQuiet', session: s });
        }
      }
    }

    if (Math.floor(s.totalWorkingMs / LONG_RUN_MS) > Math.floor(prevTotal / LONG_RUN_MS)) {
      events.push({ type: 'agentLongRun', session: s });
    }
    sessions.push(s);
  }

  for (const old of prev) if (!seen.has(old.pid)) events.push({ type: 'agentExited', session: old });
  return { sessions, events };
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

/** `/Users/me/Project/x` -> `~/Project/x` when `home` is given. */
export function shortenPath(path: string, home?: string): string {
  if (!home) return path;
  const h = home.replace(/[\\/]+$/, '');
  if (!h) return path;
  if (path === h) return '~';
  if (path.startsWith(h + '/') || path.startsWith(h + '\\')) return '~' + path.slice(h.length);
  return path;
}

export const STATE_LABEL: Record<AgentState, string> = { started: 'starting', working: 'working', quiet: 'quiet' };

/** One line per session: "Claude Code — working · ~/Project/x". */
export function summarizeAgents(sessions: readonly AgentSession[], home?: string): string[] {
  return sessions.map((s) => {
    const base = `${s.agent} — ${STATE_LABEL[s.state]}`;
    return s.cwd ? `${base} · ${shortenPath(s.cwd, home)}` : base;
  });
}

/** No session is working (true for an empty list). */
export function allQuiet(sessions: readonly AgentSession[]): boolean {
  return sessions.every((s) => s.state !== 'working');
}

/** Any agent is running at all. */
export function anyAgents(sessions: readonly AgentSession[]): boolean {
  return sessions.length > 0;
}
