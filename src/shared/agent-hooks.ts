/**
 * Agent hooks (opt-in, off by default): the pure half. Claude Code runs Perch's small hook script on a few events
 * (PermissionRequest, Notification, Stop, UserPromptSubmit, SessionEnd); the script passes a trimmed copy of the
 * event to Perch over a private local socket (src/main/agents/hook-server.ts). Nothing here touches Node, Electron
 * or the DOM.
 *
 * Perch never answers on its own: a permission request is only ever allowed or denied by a click on the bubble.
 * Anything else (Perch busy, paused, shy, closed, timed out) means "no decision", and Claude Code's own prompt in
 * the terminal decides, exactly as it does without Perch.
 */

/** Hook events Perch installs. PreToolUse / PostToolUse are left out on purpose: they fire on every tool call. */
export const HOOK_EVENTS = ['PermissionRequest', 'Notification', 'Stop', 'UserPromptSubmit', 'SessionEnd'] as const;
export type HookEventName = (typeof HOOK_EVENTS)[number];

/** Notification types that mean "the agent is waiting on you". */
export const WAITING_NOTIFICATIONS: ReadonlySet<string> = new Set(['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'agent_needs_input']);

/** Socket wire protocol version (script -> Perch, one JSON line). */
export const HOOK_PROTOCOL = 1;

/** The few tool_input fields the bubble can show. Everything else is dropped by the script. */
export const TOOL_INPUT_KEYS = ['command', 'description', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'subagent_type'] as const;
const MAX_FIELD = 400;

export interface HookMessage {
  event: HookEventName;
  sessionId: string;
  cwd: string;
  /** PermissionRequest only */
  toolName?: string;
  toolInput?: Record<string, string>;
  /** Notification only */
  notificationType?: string;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * One line from the hook script to a message, or null when it is not one of ours (bad JSON, wrong version, wrong
 * token, unknown event). The token is a per-run secret in a 0600 file next to the script.
 */
export function parseHookMessage(line: string, token: string): HookMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(String(line ?? ''));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== HOOK_PROTOCOL || typeof token !== 'string' || token.length < 16 || r.token !== token) return null;
  const ev = r.event;
  if (typeof ev !== 'object' || !ev) return null;
  const e = ev as Record<string, unknown>;
  const name = e.hook_event_name;
  if (typeof name !== 'string' || !(HOOK_EVENTS as readonly string[]).includes(name)) return null;
  const sessionId = str(e.session_id, 128);
  if (!sessionId) return null;
  const msg: HookMessage = { event: name as HookEventName, sessionId, cwd: str(e.cwd, 1024) };
  if (name === 'PermissionRequest') {
    msg.toolName = str(e.tool_name, 120) || 'a tool';
    const input: Record<string, string> = {};
    const ti = e.tool_input;
    if (ti && typeof ti === 'object') {
      for (const k of TOOL_INPUT_KEYS) {
        const v = (ti as Record<string, unknown>)[k];
        if (typeof v === 'string' && v) input[k] = v.slice(0, MAX_FIELD);
      }
    }
    msg.toolInput = input;
  }
  if (name === 'Notification') msg.notificationType = str(e.notification_type, 64);
  return msg;
}

// ---------------------------------------------------------------------------
// What the bubble says
// ---------------------------------------------------------------------------

/** `/Users/me/x` -> `~/x`. */
export function tildePath(p: string, home?: string): string {
  if (!home || !p) return p;
  const h = home.replace(/[\\/]+$/, '');
  if (h && (p === h || p.startsWith(h + '/') || p.startsWith(h + '\\'))) return '~' + p.slice(h.length);
  return p;
}

function oneLine(s: string, max: number): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function hostOf(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)([^?#]*)/i.exec(url);
  return m ? m[1] + (m[2] && m[2] !== '/' ? m[2] : '') : url;
}

/** "run a command" + "npm test", from the tool name and the trimmed input. Plain text, never markup. */
export function describeTool(toolName: string, input: Record<string, string> = {}, home?: string): { action: string; detail: string } {
  const t = String(toolName ?? '');
  const path = (k: string) => oneLine(tildePath(input[k] ?? '', home), 90);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(t);
  if (mcp) return { action: `use ${mcp[2].replace(/_/g, ' ')}`, detail: `from ${mcp[1]}` };
  switch (t) {
    case 'Bash':
    case 'PowerShell':
      return { action: 'run a command', detail: oneLine(input.command ?? '', 120) };
    case 'Edit':
    case 'MultiEdit':
      return { action: 'edit a file', detail: path('file_path') };
    case 'Write':
      return { action: 'write a file', detail: path('file_path') };
    case 'NotebookEdit':
      return { action: 'edit a notebook', detail: path('notebook_path') };
    case 'Read':
      return { action: 'read a file', detail: path('file_path') };
    case 'Glob':
    case 'Grep':
      return { action: 'search your files', detail: oneLine(input.pattern ?? '', 90) };
    case 'WebFetch':
      return { action: 'open a web page', detail: oneLine(hostOf(input.url ?? ''), 90) };
    case 'WebSearch':
      return { action: 'search the web', detail: oneLine(input.query ?? '', 90) };
    case 'Task':
    case 'Agent':
      return { action: 'start a helper agent', detail: oneLine(input.description ?? input.subagent_type ?? '', 90) };
    default:
      return { action: `use ${oneLine(t, 40) || 'a tool'}`, detail: oneLine(input.description ?? '', 90) };
  }
}

/** What the overlay draws for one pending request. */
export interface AskView {
  id: string;
  /** "Claude Code wants to run a command" */
  title: string;
  /** "npm test" (empty in streamer mode) */
  detail: string;
  /** "~/Project/x" (empty in streamer mode) */
  where: string;
  /** other requests waiting behind this one */
  more: number;
}

export function askView(ask: { id: string; agent: string; toolName: string; toolInput: Record<string, string>; cwd: string }, more: number, opts: { home?: string; streamer?: boolean } = {}): AskView {
  if (opts.streamer) return { id: ask.id, title: `${ask.agent} needs your OK`, detail: '', where: '', more };
  const d = describeTool(ask.toolName, ask.toolInput, opts.home);
  return { id: ask.id, title: `${ask.agent} wants to ${d.action}`, detail: d.detail, where: oneLine(tildePath(ask.cwd, opts.home), 60), more };
}

// ---------------------------------------------------------------------------
// Per-session status from hook events
// ---------------------------------------------------------------------------

export type HookSessionState = 'working' | 'waiting' | 'done';

export interface HookSession {
  id: string;
  agent: string;
  cwd: string;
  state: HookSessionState;
  /** when the current state began */
  since: number;
  /** last event of any kind */
  lastAt: number;
}

/** Sessions quiet this long are dropped (a closed terminal never sends SessionEnd). */
export const HOOK_SESSION_TTL_MS = 6 * 60 * 60_000;
export const MAX_HOOK_SESSIONS = 8;

function setState(list: HookSession[], msg: { sessionId: string; cwd: string }, state: HookSessionState, now: number, agent: string): HookSession[] {
  const old = list.find((s) => s.id === msg.sessionId);
  const next: HookSession = old
    ? { ...old, cwd: msg.cwd || old.cwd, state, since: old.state === state ? old.since : now, lastAt: now }
    : { id: msg.sessionId, agent, cwd: msg.cwd, state, since: now, lastAt: now };
  return [next, ...list.filter((s) => s.id !== msg.sessionId)].slice(0, MAX_HOOK_SESSIONS);
}

/** The session list after one hook event (pure). Unknown or irrelevant events leave it as it was. */
export function applyHookEvent(list: readonly HookSession[], msg: HookMessage, now: number, agent = 'Claude Code'): HookSession[] {
  const live = list.filter((s) => now - s.lastAt < HOOK_SESSION_TTL_MS);
  switch (msg.event) {
    case 'UserPromptSubmit':
      return setState(live, msg, 'working', now, agent);
    case 'PermissionRequest':
      return setState(live, msg, 'waiting', now, agent);
    case 'Notification':
      return msg.notificationType && WAITING_NOTIFICATIONS.has(msg.notificationType) ? setState(live, msg, 'waiting', now, agent) : live;
    case 'Stop':
      return setState(live, msg, 'done', now, agent);
    case 'SessionEnd':
      return live.filter((s) => s.id !== msg.sessionId);
  }
  return live;
}

/** After the user answered from the bubble: the agent carries on. */
export function markWorking(list: readonly HookSession[], sessionId: string, now: number): HookSession[] {
  return list.map((s) => (s.id === sessionId && s.state === 'waiting' ? { ...s, state: 'working', since: now, lastAt: now } : s));
}

// ---------------------------------------------------------------------------
// The menu-bar panel's status rows
// ---------------------------------------------------------------------------

export type AgentRowState = 'starting' | 'working' | 'waiting' | 'done';

export interface AgentRow {
  agent: string;
  state: AgentRowState;
  where: string;
  /** when the state began (ms), null when unknown */
  since: number | null;
}

/** "just now", "4 min", "2 h", "2 h 5 min". */
export function shortDuration(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest && h < 10 ? `${h} h ${rest} min` : `${h} h`;
}

/**
 * Hook sessions first (they know working / waiting / done exactly), then the process-list sessions they do not
 * cover. A Claude Code process in the same folder as a hook session is the same session, shown once.
 */
export function agentRows(
  procs: readonly { agent: string; state: 'started' | 'working' | 'quiet'; cwd?: string; stateSince?: number }[],
  hooks: readonly HookSession[],
  home?: string,
): AgentRow[] {
  const rows: AgentRow[] = hooks.map((h) => ({ agent: h.agent, state: h.state, where: tildePath(h.cwd, home), since: h.since }));
  const covered = new Set(hooks.map((h) => `${h.agent}\0${h.cwd}`));
  for (const p of procs) {
    if (p.cwd && covered.has(`${p.agent}\0${p.cwd}`)) continue;
    rows.push({ agent: p.agent, state: p.state === 'working' ? 'working' : p.state === 'quiet' ? 'waiting' : 'starting', where: p.cwd ? tildePath(p.cwd, home) : '', since: p.stateSince ?? null });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The Den's switch (window.perchAgentHooks)
// ---------------------------------------------------------------------------

/** IPC channels. The settings preload inlines them: keep in step (a test checks). */
export const AGENT_HOOKS_CH = { status: 'agenthooks:status', enable: 'agenthooks:enable', disable: 'agenthooks:disable' } as const;

export interface AgentHooksView {
  /** false on Windows for now: the switch is disabled */
  supported: boolean;
  on: boolean;
  /** what Claude Code's settings file holds right now */
  state: 'installed' | 'partial' | 'absent' | 'unreadable';
  /** "~/.claude/settings.json" */
  file: string;
  /** the latest backup Perch made this run, if any */
  backup: string | null;
  /** a short note after an action (done, or why not) */
  message: string | null;
}

export interface AgentHooksApi {
  status(): Promise<AgentHooksView | null>;
  /** asks first (a dialog in main), then backs up and installs */
  enable(): Promise<AgentHooksView | null>;
  /** backs up and removes Perch's hooks only */
  disable(): Promise<AgentHooksView | null>;
}

/** The Den's one-line status under the switch. */
export function hooksStatusLine(v: AgentHooksView): string {
  if (!v.supported) return 'Not on Windows yet. Perch still taps you when an agent goes quiet.';
  if (v.state === 'unreadable') return `Perch couldn't read ${v.file}, so it left it alone.`;
  if (v.on && v.state === 'installed') return `On. Perch's hooks are in ${v.file}.`;
  if (v.on && v.state === 'partial') return `Some of Perch's hooks are missing from ${v.file}. Turn this off and on again to fix them.`;
  if (v.on) return `Perch's hooks aren't in ${v.file} any more. Turn this off and on again to add them back.`;
  if (v.state !== 'absent') return `Off, but Perch's hooks are still in ${v.file}.`;
  return 'Off. Perch only reads the list of running apps.';
}

// ---------------------------------------------------------------------------
// Click safety on the bubble
// ---------------------------------------------------------------------------

/** Presses in the first moment after a request appears are ignored (a tap meant for the pet, a double-click). */
export const ASK_ARM_MS = 700;

export interface AskPress {
  id: string;
  which: 'allow' | 'deny';
  /** ms (any clock, same as shownAt) */
  at: number;
}

/**
 * The answer a press + release give, or null. Both must land on the same button of the same request, and the press
 * must come at least ASK_ARM_MS after that request appeared, so a tap aimed at the pet, or a second click after the
 * previous request was answered, never approves something the user didn't see.
 */
export function askClick(press: AskPress | null, release: { id: string | null; which: 'allow' | 'deny' | null }, shownAt: number): 'allow' | 'deny' | null {
  if (!press || !release.id || !release.which) return null;
  if (press.id !== release.id || press.which !== release.which) return null;
  if (press.at - shownAt < ASK_ARM_MS) return null;
  return press.which;
}
