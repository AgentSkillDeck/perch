/**
 * Installs and removes Perch's Claude Code hooks (opt-in; only ever after the user says yes in the Den).
 *
 *  - Touches one file: Claude Code's user settings (`$CLAUDE_CONFIG_DIR/settings.json`, else
 *    `~/.claude/settings.json`; `PERCH_CLAUDE_SETTINGS` overrides it for tests and test copies).
 *  - Backs the file up (`settings.json.perch-backup-<stamp>`) before every write, writes atomically (temp file,
 *    then rename) and keeps the file's mode.
 *  - Never replaces or reorders anyone else's hooks: Perch appends its own matcher groups and, on removal, takes
 *    out only handlers whose command names its script (`perch-agent-hook.cjs`), plus any group or event list that
 *    only Perch's handler left behind.
 *  - Refuses to touch a file it cannot parse.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOOK_SCRIPT_NAME, PERMISSION_HOOK_TIMEOUT_S } from './hook-script.js';

export const HOOK_MARKER = HOOK_SCRIPT_NAME;

export class HookInstallError extends Error {
  constructor(
    message: string,
    readonly code: 'unreadable' | 'bad-shape' | 'translocated' | 'io',
  ) {
    super(message);
  }
}

/** Claude Code's user settings file. */
export function claudeSettingsPath(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  if (env.PERCH_CLAUDE_SETTINGS) return env.PERCH_CLAUDE_SETTINGS;
  const dir = env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : path.join(home, '.claude');
  return path.join(dir, 'settings.json');
}

/** POSIX single quotes ('it'\''s'). */
export function shQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/**
 * The hook command: Perch's own binary in Node mode runs the script. `exec` makes the hook process the script itself,
 * so when Claude Code stops the hook (the user answered in the terminal) the script goes too and the bubble is
 * withdrawn. If Perch was moved or deleted the test fails and the command is a quiet no-op instead of an error in
 * every Claude Code session.
 */
export function hookCommand(execPath: string, scriptPath: string): string {
  if (/[\\/]AppTranslocation[\\/]/.test(execPath)) {
    throw new HookInstallError('Move Perch to your Applications folder first, then try again.', 'translocated');
  }
  const exe = shQuote(execPath);
  return `test -x ${exe} && exec env ELECTRON_RUN_AS_NODE=1 ${exe} ${shQuote(scriptPath)} || true`;
}

type Json = Record<string, unknown>;
interface Handler {
  type: 'command';
  command: string;
  timeout: number;
  async?: boolean;
}
interface Group {
  matcher?: string;
  hooks: Handler[];
}

/** The groups Perch adds, per event. Only PermissionRequest waits; the rest run async so they never slow Claude down. */
export function perchGroups(command: string): Record<string, Group> {
  return {
    PermissionRequest: { matcher: '*', hooks: [{ type: 'command', command, timeout: PERMISSION_HOOK_TIMEOUT_S }] },
    Notification: { matcher: 'permission_prompt|idle_prompt|elicitation_dialog|agent_needs_input', hooks: [{ type: 'command', command, timeout: 10, async: true }] },
    Stop: { hooks: [{ type: 'command', command, timeout: 10, async: true }] },
    UserPromptSubmit: { hooks: [{ type: 'command', command, timeout: 10, async: true }] },
    SessionEnd: { hooks: [{ type: 'command', command, timeout: 5, async: true }] },
  };
}

const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const isPerch = (h: unknown): boolean => isObj(h) && typeof h.command === 'string' && h.command.includes(HOOK_MARKER);

/** Removes Perch's handlers in place; returns how many went. */
export function stripPerch(settings: Json): number {
  const hooks = settings.hooks;
  if (!isObj(hooks)) return 0;
  let removed = 0;
  for (const event of Object.keys(hooks)) {
    const groups = hooks[event];
    if (!Array.isArray(groups)) continue;
    let touched = false;
    const kept: unknown[] = [];
    for (const g of groups) {
      if (!isObj(g) || !Array.isArray(g.hooks) || !g.hooks.some(isPerch)) {
        kept.push(g);
        continue;
      }
      touched = true;
      const rest = g.hooks.filter((h) => !isPerch(h));
      removed += g.hooks.length - rest.length;
      if (rest.length) kept.push({ ...g, hooks: rest });
    }
    if (!touched) continue;
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  if (removed && Object.keys(hooks).length === 0) delete settings.hooks;
  return removed;
}

export type HooksState = 'installed' | 'partial' | 'absent' | 'unreadable';

/** Which of Perch's events are present in a parsed settings object. */
export function perchEvents(settings: Json): string[] {
  const hooks = settings.hooks;
  if (!isObj(hooks)) return [];
  return Object.keys(hooks).filter((e) => Array.isArray(hooks[e]) && (hooks[e] as unknown[]).some((g) => isObj(g) && Array.isArray(g.hooks) && g.hooks.some(isPerch)));
}

async function readSettings(file: string): Promise<{ obj: Json; existed: boolean; mode: number | null }> {
  let text: string;
  let mode: number | null = null;
  try {
    text = await fs.readFile(file, 'utf8');
    mode = (await fs.stat(file)).mode & 0o777;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { obj: {}, existed: false, mode: null };
    throw new HookInstallError(`Couldn't read ${path.basename(file)}.`, 'io');
  }
  if (!text.trim()) return { obj: {}, existed: true, mode };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HookInstallError(`${path.basename(file)} isn't valid JSON, so Perch left it alone.`, 'unreadable');
  }
  if (!isObj(parsed)) throw new HookInstallError(`${path.basename(file)} isn't a settings object, so Perch left it alone.`, 'unreadable');
  if (parsed.hooks !== undefined && !isObj(parsed.hooks)) throw new HookInstallError(`The "hooks" entry in ${path.basename(file)} has an unexpected shape, so Perch left it alone.`, 'bad-shape');
  return { obj: parsed, existed: true, mode };
}

export function backupStamp(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function backupAndWrite(file: string, obj: Json, existed: boolean, mode: number | null, now: number): Promise<string | null> {
  let backup: string | null = null;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (existed) {
      backup = `${file}.perch-backup-${backupStamp(now)}`;
      await fs.copyFile(file, backup);
    }
    const tmp = `${file}.perch-${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: mode ?? 0o600 });
    if (mode !== null) await fs.chmod(tmp, mode);
    await fs.rename(tmp, file);
  } catch (err) {
    if (err instanceof HookInstallError) throw err;
    throw new HookInstallError(`Couldn't write ${path.basename(file)}: ${(err as Error).message}`, 'io');
  }
  return backup;
}

export interface InstallResult {
  settingsPath: string;
  /** null when there was no file to back up */
  backupPath: string | null;
}

/** Adds Perch's hooks (replacing any older copy of Perch's own). Idempotent. */
export async function installHooks(file: string, command: string, now = Date.now()): Promise<InstallResult> {
  const { obj, existed, mode } = await readSettings(file);
  stripPerch(obj);
  const hooks: Json = isObj(obj.hooks) ? obj.hooks : {};
  for (const [event, group] of Object.entries(perchGroups(command))) {
    const list = hooks[event];
    if (list !== undefined && !Array.isArray(list)) throw new HookInstallError(`The "${event}" hooks in ${path.basename(file)} have an unexpected shape, so Perch left the file alone.`, 'bad-shape');
    hooks[event] = [...((list as unknown[] | undefined) ?? []), group];
  }
  obj.hooks = hooks;
  const backupPath = await backupAndWrite(file, obj, existed, mode, now);
  return { settingsPath: file, backupPath };
}

export interface UninstallResult {
  settingsPath: string;
  removed: number;
  backupPath: string | null;
}

/** Takes out Perch's hooks and nothing else. No file, or nothing of Perch's in it: no write, no backup. */
export async function uninstallHooks(file: string, now = Date.now()): Promise<UninstallResult> {
  const { obj, existed, mode } = await readSettings(file);
  if (!existed) return { settingsPath: file, removed: 0, backupPath: null };
  const removed = stripPerch(obj);
  if (!removed) return { settingsPath: file, removed: 0, backupPath: null };
  const backupPath = await backupAndWrite(file, obj, existed, mode, now);
  return { settingsPath: file, removed, backupPath };
}

/** Read-only check: are Perch's hooks in the file? */
export async function hooksStatus(file: string): Promise<HooksState> {
  try {
    const { obj } = await readSettings(file);
    const found = perchEvents(obj);
    if (!found.length) return 'absent';
    return Object.keys(perchGroups('')).every((e) => found.includes(e)) ? 'installed' : 'partial';
  } catch {
    return 'unreadable';
  }
}
