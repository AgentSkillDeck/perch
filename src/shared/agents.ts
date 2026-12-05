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
 * Names that collide with unrelated tools (`goose` the migration tool, `amp`, `crush`): only a known install
 * location or argv shape counts (review H6).
 */
export const AMBIGUOUS_AGENTS: ReadonlySet<string> = new Set(['goose', 'amp', 'crush']);
const AGENT_INSTALL_DIR = /(^|[\/\\])(node_modules|\.local|\.cargo|\.npm-global|\.bun|homebrew|\.goose|\.amp|\.crush|\.block)([\/\\]|$)/i;
const GOOSE_SUBCOMMANDS: ReadonlySet<string> = new Set(['session', 'run', 'web', 'acp', 'mcp']);

/** GUI apps (Claude Desktop, Codex.app, Goose.app) and their Electron helpers are not CLI sessions (review H6). */
export function isDesktopApp(comm: string, args: readonly string[]): boolean {
  const c = String(comm ?? '');
  if (/\.app[\/\\]Contents[\/\\]MacOS[\/\\]/.test(c)) return true;
  if (/[\\/](AnthropicClaude|Claude|Codex|Goose)[\\/][^\\/]*\.exe$/.test(c) && !/node_modules/i.test(c)) return true; // installer dirs, case-sensitive
  for (const a of args ?? []) if (a.startsWith('--type=')) return true; // an Electron child process
  return false;
}

/**
 * Display name of the agent this process is a session of, or null. `args` is
 * argv[1...] (argv[0] excluded). Helpers (`--bg-spare`, `/spare/`,
 * `--bg-pty-host`), supervisors (`daemon` as first arg), desktop apps and
 * ambiguous names without a known install path or argv are not sessions.
 * The basename is matched case-sensitively on posix (`Claude` is the desktop app).
 */
export function matchAgent(comm: string, args: readonly string[], platform: 'posix' | 'win32' = 'posix'): string | null {
  const base = exeBasename(comm);
  const key = platform === 'win32' ? base.toLowerCase() : base;
  const agent = AGENT_NAMES[key];
  if (!agent) return null;
  const list = args ?? [];
  if (isDesktopApp(comm, list)) return null;
  if (SUPERVISOR_SUBCOMMANDS.has(list[0] ?? '')) return null;
  for (const a of list) for (const m of IDLE_HELPER_MARKERS) if (a.includes(m)) return null;
  if (AMBIGUOUS_AGENTS.has(key)) {
    const dir = String(comm ?? '').slice(0, Math.max(String(comm ?? '').lastIndexOf('/'), String(comm ?? '').lastIndexOf('\\')) + 1);
    const knownDir = AGENT_INSTALL_DIR.test(dir);
    const knownArgs = key === 'goose' ? GOOSE_SUBCOMMANDS.has(list[0] ?? '') : list.length > 0 && !list[0].startsWith('-');
    if (!knownDir && !knownArgs) return null;
  }
  return agent;
}

/**
 * Linux: one `/proc/<pid>/stat` line plus the NUL-separated `cmdline`, to a sample with cumulative CPU seconds
 * (utime+stime over CLK_TCK). procps `%cpu` is a lifetime average and useless for working/quiet detection
 * (review H7); the poller turns these seconds into a per-tick percent with `cpuPercentFromCumulative`.
 */
export function parseProcStat(stat: string, cmdline: string, clkTck = 100): { pid: number; ppid: number; comm: string; cpuSeconds: number; args: string[] } | null {
  const s = String(stat ?? '');
  const open = s.indexOf('(');
  const close = s.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const pid = Number(s.slice(0, open).trim());
  const name = s.slice(open + 1, close);
  const rest = s.slice(close + 2).split(/\s+/);
  // fields after the comm: state(0) ppid(1) pgrp sess tty tpgid flags minflt cminflt majflt cmajflt utime(11) stime(12)
  const ppid = Number(rest[1]);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (!Number.isFinite(pid) || !Number.isFinite(ppid)) return null;
  const argv = String(cmdline ?? '').split('\0').filter((x, i, arr) => x.length > 0 || i < arr.length - 1);
  const comm = argv[0] && argv[0].length > 0 ? argv[0] : name;
  return { pid, ppid, comm, cpuSeconds: ((Number.isFinite(utime) ? utime : 0) + (Number.isFinite(stime) ? stime : 0)) / clkTck, args: argv.length > 1 ? argv.slice(1) : [] };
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

/**
 * Parse `ps -axo pid=,ppid=,pcpu=,comm=` (no args column, perf REPORT fix 2). With comm as the last column macOS
 * prints it in full (it is argv[0], spaces included), so the whole rest of the line is the comm. `args` is left
 * empty: the poller fills it only for agent candidates (`isAgentCandidate`) with a second, narrow `ps -p` call.
 */
export function parsePsCommOutput(text: string): ProcSample[] {
  const out: ProcSample[] = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(raw);
    if (!m) continue;
    const comm = m[4].trim();
    if (!comm) continue;
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]) || 0, comm, args: [] });
  }
  return out;
}

/**
 * Could this process be an agent session once its arguments are known? True when the basename is an agent name and
 * the path is not a desktop app bundle. Only these pids need their `args` (helper markers, `daemon`, the ambiguous
 * names' argv checks all live in `matchAgent`).
 */
export function isAgentCandidate(comm: string, platform: 'posix' | 'win32' = 'posix'): boolean {
  const base = exeBasename(comm);
  const key = platform === 'win32' ? base.toLowerCase() : base;
  return AGENT_NAMES[key] !== undefined && !isDesktopApp(comm, []);
}

/** Parse `ps -o pid=,args= -p <pids>` to pid -> full command line. */
export function parsePsArgsOutput(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(raw);
    if (!m) continue;
    out.set(Number(m[1]), m[2].trim());
  }
  return out;
}

/**
 * argv[1...] from a full command line whose argv[0] is `comm` (as macOS reports it). The known comm prefix is
 * stripped, so an executable path with spaces stays whole; otherwise the first token is argv[0].
 */
export function argvFromCommandLine(full: string, comm: string): string[] {
  const line = String(full ?? '').trim();
  const c = String(comm ?? '').trim();
  let rest: string;
  if (c && line.startsWith(c) && (line.length === c.length || /\s/.test(line[c.length]))) rest = line.slice(c.length);
  else rest = line.replace(/^\S+/, '');
  const t = rest.trim();
  return t ? t.split(/\s+/) : [];
}

/**
 * One PowerShell call per tick (review M18): Win32_Process already carries UserModeTime/KernelModeTime (100-ns
 * units), so Get-Process is not needed. UTF-8 output so non-ASCII paths parse (review M19).
 */
const PS_SCRIPT_PROCS =
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,UserModeTime,KernelModeTime | ConvertTo-Json -Compress';

/** execFile argument arrays for PowerShell on Windows (never shell strings). */
export function windowsArgs(): { procs: string[] } {
  return { procs: ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT_PROCS] };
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
 * The Win32_Process JSON to samples. `cpu` is the cumulative processor seconds (UserModeTime + KernelModeTime,
 * 100-ns units); the poller turns it into a percent with `cpuPercentFromCumulative` using the previous tick.
 * Returns null (not an empty list) when the JSON is unusable, so a bad sample is skipped (review M17).
 */
export function parseWindowsOutput(procJson: string): ProcSample[] | null {
  const parsed = parseJsonLoose(procJson);
  if (parsed === null) return null;
  const out: ProcSample[] = [];
  for (const row of asArray(parsed)) {
    const pid = Number(row.ProcessId);
    if (!Number.isFinite(pid)) continue;
    const ppid = Number(row.ParentProcessId);
    const name = typeof row.Name === 'string' ? row.Name : '';
    const argv = typeof row.CommandLine === 'string' ? splitCommandLine(row.CommandLine) : [];
    const comm = argv[0] && exeBasename(argv[0]).toLowerCase() === exeBasename(name).toLowerCase() ? argv[0] : name;
    const user = Number(row.UserModeTime);
    const kernel = Number(row.KernelModeTime);
    const cpu = ((Number.isFinite(user) ? user : 0) + (Number.isFinite(kernel) ? kernel : 0)) / 1e7;
    out.push({ pid, ppid: Number.isFinite(ppid) ? ppid : 0, cpu, comm, args: argv.length ? argv.slice(1) : [] });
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
  /** when the current state began (the menu-bar panel's "working · 4 min") */
  stateSince?: number;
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
  /** windows: lower-case basename matching */
  platform?: 'posix' | 'win32';
  /** longest gap credited as working time; a sleep/resume gap beyond this counts as a break (review L22) */
  maxDtMs?: number;
}

export const MAX_STEP_DT_MS = 15_000;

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
    const agent = matchAgent(s.comm, s.args, opts.platform ?? 'posix');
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
        stateSince: now,
      };
      if (r.sample.cwd) s.cwd = r.sample.cwd;
      sessions.push(s);
      events.push({ type: 'agentStarted', session: s });
      continue;
    }

    const s: AgentSession = { ...old, cpuWindow: [...old.cpuWindow, { at: now, cpu: r.cpu }].slice(-CPU_WINDOW) };
    if (!s.cwd && r.sample.cwd) s.cwd = r.sample.cwd;
    const rawDt = Math.max(0, now - old.lastCpuAt);
    const maxDt = opts.maxDtMs ?? MAX_STEP_DT_MS;
    const slept = rawDt > maxDt;
    const dt = slept ? 0 : rawDt;
    const prevTotal = s.totalWorkingMs;
    if (old.state === 'working') s.totalWorkingMs += dt;
    if (slept && s.workingSince !== null) s.workingSince = now; // a break resets the long-run clock
    s.lastCpuAt = now;

    const win = s.cpuWindow;
    const hits = win.filter((w) => w.cpu >= WORKING_CPU_PCT).length;
    const sustained = hits >= WORKING_MIN_HITS;
    const idle = win.length >= CPU_WINDOW && win.every((w) => w.cpu < QUIET_CPU_PCT);

    if (s.state !== 'working' && sustained) {
      const announce = s.state === 'started' || s.alerted;
      s.state = 'working';
      s.workingSince = now;
      s.stateSince = now;
      if (announce) events.push({ type: 'agentWorking', session: s });
    } else if (s.state === 'working') {
      const stretch = now - (s.workingSince ?? now);
      if (s.alerted && stretch >= QUIET_MIN_WORKING_MS) s.alerted = false;
      if (idle) {
        s.state = 'quiet';
        s.workingSince = null;
        s.stateSince = now;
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
