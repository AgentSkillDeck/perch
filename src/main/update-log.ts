/**
 * The updater's log on disk (logs folder, `updater.log`), so an update problem can be supported after the fact.
 * electron-updater's lines and Perch's own `[perch updates]` lines land here, each cleaned by the bug report's
 * `redact` (home folder → ~, emails, long ids and URL queries hidden). Two files at most: when `updater.log` would
 * pass half the cap it becomes `updater.old.log` (replacing the previous one), so the pair stays under `maxBytes`.
 * Writes are synchronous and rare (a few lines per check) on one open handle; any file error turns the log off
 * instead of throwing.
 */
import { closeSync, fstatSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';
import path from 'node:path';
import { redact } from '../shared/bug-report.js';

export const UPDATE_LOG_MAX_BYTES = 1024 * 1024;
export const UPDATE_LOG_FILE = 'updater.log';
export const UPDATE_LOG_OLD_FILE = 'updater.old.log';

export interface UpdateLog {
  write(level: 'info' | 'warn' | 'error', message: string): void;
}

export function createUpdateLog(dir: string, opts: { home: string; maxBytes?: number; now?: () => Date }): UpdateLog {
  const file = path.join(dir, UPDATE_LOG_FILE);
  const old = path.join(dir, UPDATE_LOG_OLD_FILE);
  const half = Math.max(256, Math.floor((opts.maxBytes ?? UPDATE_LOG_MAX_BYTES) / 2));
  const now = opts.now ?? (() => new Date());
  let fd = -1; // opened on the first write
  let size = 0;
  let broken = false;
  return {
    write(level, message) {
      if (broken) return;
      try {
        const text = redact(`${now().toISOString()} ${level} ${message}`.replace(/\s+/g, ' ').trim(), opts.home);
        const line = `${text.length > half - 1 ? text.slice(0, half - 2) : text}\n`;
        const bytes = Buffer.byteLength(line);
        if (fd < 0) {
          mkdirSync(dir, { recursive: true });
          fd = openSync(file, 'a');
          size = fstatSync(fd).size;
        }
        if (size > 0 && size + bytes > half) {
          closeSync(fd);
          fd = -1;
          renameSync(file, old);
          fd = openSync(file, 'a');
          size = 0;
        }
        writeSync(fd, line);
        size += bytes;
      } catch {
        broken = true;
        if (fd >= 0) {
          try {
            closeSync(fd);
          } catch {
            /* already gone */
          }
          fd = -1;
        }
      }
    },
  };
}
