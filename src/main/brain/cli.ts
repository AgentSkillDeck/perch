/**
 * Run a CLI provider safely: no shell, fresh empty temp cwd, augmented PATH,
 * stdout capped at 64 KB, SIGKILL on timeout, temp dir removed after.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { augmentedPath, killTree, resolveLaunch } from './detect.js';

export const STDOUT_CAP = 64 * 1024;

export interface CliResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
  /** the temp dir used as cwd (already removed when this resolves) */
  cwd: string;
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly result: Partial<CliResult> = {},
  ) {
    super(message);
    this.name = 'CliError';
  }
}

export type SpawnFn = typeof spawn;

export interface RunCliOptions {
  timeoutMs: number;
  /** called with the temp cwd before spawning, so callers can place files in it */
  prepare?: (cwd: string) => Promise<void> | void;
  /** read anything from the temp cwd before it is removed */
  collect?: (cwd: string) => Promise<void> | void;
  extraEnv?: Record<string, string>;
  /** kills the child (and its process group) and rejects; an already-aborted signal spawns nothing */
  signal?: AbortSignal;
  /** injectable for tests (asserting stdio[0] === 'ignore'); defaults to node:child_process.spawn */
  spawn?: SpawnFn;
}

/**
 * Process-lifetime hooks for the brain's CLI children. The coding-agent poller (src/main/agents) uses them to
 * exclude Perch's own `claude -p` / `codex exec` calls from what it reports as the user's agents.
 */
export const cliSpawnHooks: { onSpawn: (pid: number) => void; onExit: (pid: number) => void } = {
  onSpawn: () => undefined,
  onExit: () => undefined,
};

/** stdin is always closed: claude waits 3 s for piped input otherwise, and codex reads /dev/null. */
export const CLI_STDIO = ['ignore', 'pipe', 'pipe'] as const;

export async function runCli(exePath: string, args: string[] | ((cwd: string) => string[]), opts: RunCliOptions): Promise<CliResult> {
  if (opts.signal?.aborted) throw new CliError('aborted');
  const cwd = await mkdtemp(join(tmpdir(), 'perch-brain-'));
  try {
    if (opts.prepare) await opts.prepare(cwd);
    const argv = typeof args === 'function' ? args(cwd) : args;
    // a Windows npm `.cmd` shim runs as `node.exe <script>` (review H3); everything else as is
    const launch = await resolveLaunch(exePath).catch((err: Error) => {
      throw new CliError(err.message, { cwd });
    });
    const result = await spawnCollect(launch.file, [...launch.prefixArgs, ...argv], cwd, opts);
    if (opts.collect) await opts.collect(cwd);
    return result;
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  }
}

function spawnCollect(exePath: string, args: string[], cwd: string, opts: RunCliOptions): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    if (opts.signal?.aborted) {
      reject(new CliError('aborted', { cwd }));
      return;
    }
    // PERCH_BRAIN: Perch's own agent hook (src/main/agents) skips these calls; they are not the user's sessions
    const env = { ...process.env, PATH: augmentedPath(exePath), PERCH_BRAIN: '1', ...(opts.extraEnv ?? {}) };
    const spawnFn: SpawnFn = opts.spawn ?? spawn;
    let child: ReturnType<typeof spawn>;
    try {
      // detached on posix: the child leads its own process group, so a timeout can kill the wrapper's grandchildren
      // too (codex/gemini are node launchers around the real binary, review M7)
      child = spawnFn(exePath, args, { cwd, env, shell: false, stdio: [...CLI_STDIO], detached: process.platform !== 'win32' });
    } catch (err) {
      reject(err instanceof Error ? err : new CliError(String(err)));
      return;
    }
    const pid = child.pid;
    if (typeof pid === 'number') {
      try {
        cliSpawnHooks.onSpawn(pid);
      } catch {
        /* hooks never break a call */
      }
      child.once('close', () => {
        try {
          cliSpawnHooks.onExit(pid);
        } catch {
          /* ignore */
        }
      });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, opts.timeoutMs);
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      killTree(child.pid);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    };
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < STDOUT_CAP) stdout += d.toString('utf8').slice(0, STDOUT_CAP - stdout.length);
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 8192) stderr += d.toString('utf8').slice(0, 8192 - stderr.length);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new CliError(`spawn failed: ${err.message}`, { stdout, stderr, cwd }));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (aborted) {
        reject(new CliError('aborted', { stdout, stderr, code, cwd }));
        return;
      }
      if (timedOut) {
        reject(new CliError(`timed out after ${opts.timeoutMs} ms`, { stdout, stderr, code, timedOut, cwd }));
        return;
      }
      resolve({ stdout, stderr, code, timedOut, cwd });
    });
  });
}

/** stderr for an error message: its size and the first line's first 80 chars, which is where CLIs put the reason (review L14). */
export function stderrSummary(stderr: string): string {
  const first = stderr.split(/\r?\n/).find((l) => l.trim()) ?? '';
  return `${stderr.length} bytes of stderr${first ? `: ${first.trim().slice(0, 80)}` : ''}`;
}

/** Last non-empty line of a text block. */
export function lastLine(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}
