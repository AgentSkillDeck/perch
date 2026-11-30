/**
 * Locate CLI executables. GUI apps on macOS do not inherit the user's shell PATH,
 * so we ask the login shell first, then fall back to well-known install dirs.
 * `run` and `exists` are injectable for tests.
 */
import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, posix, win32 } from 'node:path';

const joinFor = (platform: NodeJS.Platform) => (platform === 'win32' ? win32.join : posix.join);

export interface RunResult {
  stdout: string;
  code: number | null;
}

export interface DetectOptions {
  run?: (cmd: string, args: string[], timeoutMs: number) => Promise<RunResult>;
  exists?: (path: string) => Promise<boolean>;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: string;
}

export const SHELL_TIMEOUT_MS = 4000;

/** Spawn without a shell, capture stdout, kill on timeout. Never rejects. */
export function runCapture(cmd: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ stdout: out, code });
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    } catch {
      resolve({ stdout: '', code: null });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(null);
    }, timeoutMs);
    child.stdout?.on('data', (d: Buffer) => {
      if (out.length < 65536) out += d.toString('utf8');
    });
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code));
  });
}

async function fsExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const cache = new Map<string, string | null>();

export function rescan(): void {
  cache.clear();
}

function firstPathLine(stdout: string): string | null {
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // `command -v` may print an alias/function body; accept only absolute paths.
    if (/^(\/|[A-Za-z]:\\)/.test(line)) return line;
  }
  return null;
}

export async function candidateDirs(opts: DetectOptions): Promise<string[]> {
  const home = opts.home ?? homedir();
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const join = joinFor(platform);
  const dirs: string[] = [];
  if (platform === 'win32') {
    if (env.APPDATA) dirs.push(join(env.APPDATA, 'npm'));
    if (env.LOCALAPPDATA) dirs.push(join(env.LOCALAPPDATA, 'Programs', 'claude'));
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', join(home, '.local', 'bin'), join(home, '.claude', 'local'), join(home, '.npm-global', 'bin'));
  }
  const run = opts.run ?? runCapture;
  try {
    const r = await run(platform === 'win32' ? 'npm.cmd' : 'npm', ['prefix', '-g'], SHELL_TIMEOUT_MS);
    const prefix = r.stdout.trim().split(/\r?\n/)[0]?.trim();
    if (prefix) dirs.push(platform === 'win32' ? prefix : join(prefix, 'bin'));
  } catch {
    /* best effort */
  }
  return [...new Set(dirs)];
}

/** Absolute path of `name` or null. Results are cached until `rescan()`. */
export async function findExecutable(name: string, opts: DetectOptions = {}): Promise<string | null> {
  if (cache.has(name)) return cache.get(name) ?? null;
  const found = await locate(name, opts);
  cache.set(name, found);
  return found;
}

async function locate(name: string, opts: DetectOptions): Promise<string | null> {
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return null;
  const run = opts.run ?? runCapture;
  const exists = opts.exists ?? fsExists;
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;

  // 1. Ask the shell.
  try {
    if (platform === 'win32') {
      const r = await run('where', [name], SHELL_TIMEOUT_MS);
      const p = r.code === 0 ? firstPathLine(r.stdout) : null;
      if (p && (await exists(p))) return p;
    } else {
      const shell = env.SHELL || '/bin/zsh';
      const r = await run(shell, ['-lc', `command -v ${name}`], SHELL_TIMEOUT_MS);
      const p = r.code === 0 ? firstPathLine(r.stdout) : null;
      if (p && (await exists(p))) return p;
    }
  } catch {
    /* fall through */
  }

  // 2. Well-known dirs.
  const names = platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name];
  const join = joinFor(platform);
  for (const dir of await candidateDirs(opts)) {
    for (const n of names) {
      const p = join(dir, n);
      if (await exists(p)) return p;
    }
  }
  return null;
}

/** PATH with the executable's directory prepended (so the CLI can find its own helpers). */
export function augmentedPath(exePath: string, basePath: string | undefined = process.env.PATH): string {
  const sep = process.platform === 'win32' ? ';' : ':';
  const dir = dirname(exePath);
  const parts = (basePath ?? '').split(sep).filter(Boolean);
  if (!parts.includes(dir)) parts.unshift(dir);
  for (const extra of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']) {
    if (process.platform !== 'win32' && !parts.includes(extra)) parts.push(extra);
  }
  return parts.join(sep);
}
