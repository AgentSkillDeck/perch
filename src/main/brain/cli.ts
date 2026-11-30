/**
 * Run a CLI provider safely: no shell, fresh empty temp cwd, augmented PATH,
 * stdout capped at 64 KB, SIGKILL on timeout, temp dir removed after.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { augmentedPath } from './detect.js';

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

export interface RunCliOptions {
  timeoutMs: number;
  /** called with the temp cwd before spawning, so callers can place files in it */
  prepare?: (cwd: string) => Promise<void> | void;
  /** read anything from the temp cwd before it is removed */
  collect?: (cwd: string) => Promise<void> | void;
  extraEnv?: Record<string, string>;
}

export async function runCli(exePath: string, args: string[] | ((cwd: string) => string[]), opts: RunCliOptions): Promise<CliResult> {
  const cwd = await mkdtemp(join(tmpdir(), 'perch-brain-'));
  try {
    if (opts.prepare) await opts.prepare(cwd);
    const argv = typeof args === 'function' ? args(cwd) : args;
    const result = await spawnCollect(exePath, argv, cwd, opts);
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
    const env = { ...process.env, PATH: augmentedPath(exePath), ...(opts.extraEnv ?? {}) };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(exePath, args, { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      reject(err instanceof Error ? err : new CliError(String(err)));
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }, opts.timeoutMs);
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < STDOUT_CAP) stdout += d.toString('utf8').slice(0, STDOUT_CAP - stdout.length);
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 8192) stderr += d.toString('utf8').slice(0, 8192 - stderr.length);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new CliError(`spawn failed: ${err.message}`, { stdout, stderr, cwd }));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) {
        reject(new CliError(`timed out after ${opts.timeoutMs} ms`, { stdout, stderr, code, timedOut, cwd }));
        return;
      }
      resolve({ stdout, stderr, code, timedOut, cwd });
    });
  });
}

/** Last non-empty line of a text block. */
export function lastLine(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}
