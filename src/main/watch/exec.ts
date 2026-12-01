/**
 * Default shell runner for the watch: execFile with an args array (no shell),
 * a hard timeout, bounded output. Never rejects. Injectable for tests.
 */
import { execFile } from 'node:child_process';
import type { Exec, ExecResult } from '../../shared/watch/types.js';

export const DEFAULT_TIMEOUT_MS = 4000;
const MAX_BUFFER = 1024 * 1024;

export const defaultExec: Exec = (cmd, args, opts) =>
  new Promise<ExecResult>((resolve) => {
    try {
      execFile(
        cmd,
        args,
        { timeout: opts.timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true, env: opts.env ? { ...process.env, ...opts.env } : process.env, encoding: 'utf8' },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
          const code = e ? (typeof e.code === 'number' ? e.code : null) : 0;
          resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code, timedOut: !!e?.killed });
        },
      );
    } catch {
      resolve({ stdout: '', stderr: '', code: null });
    }
  });
