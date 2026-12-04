import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createUpdateLog, UPDATE_LOG_FILE, UPDATE_LOG_MAX_BYTES, UPDATE_LOG_OLD_FILE } from '../src/main/update-log.js';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'perch-update-log-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const size = (f: string) => (existsSync(f) ? statSync(f).size : 0);

describe('updater log on disk', () => {
  it('writes one timestamped line per message, in a folder it creates', () => {
    const dir = path.join(tmp(), 'Logs', 'Perch');
    const log = createUpdateLog(dir, { home: '/Users/sam', now: () => new Date('2026-12-05T00:00:00Z') });
    log.write('info', 'Checking for update');
    log.write('warn', 'error: net::ERR_INTERNET_DISCONNECTED');
    expect(readFileSync(path.join(dir, UPDATE_LOG_FILE), 'utf8')).toBe(
      '2026-12-05T00:00:00.000Z info Checking for update\n2026-12-05T00:00:00.000Z warn error: net::ERR_INTERNET_DISCONNECTED\n',
    );
  });

  it('keeps no personal data: home folder, user names, ids and signed URL queries are hidden', () => {
    const dir = tmp();
    const log = createUpdateLog(dir, { home: '/Users/sam' });
    log.write('info', 'New version 0.1.2 has been downloaded to /Users/sam/Library/Caches/perch-updater/pending/Perch-0.1.2-mac-arm64.zip');
    log.write('info', 'Generated new staging user ID: 2f55299e-e2c2-5286-a7b4-eee2ea300670');
    log.write('info', 'Redirect to https://release-assets.githubusercontent.com/asset/1?sp=r&sig=abc123&jwt=xyz');
    log.write('info', 'other user /Users/alex/x and mail sam@example.com');
    const text = readFileSync(path.join(dir, UPDATE_LOG_FILE), 'utf8');
    expect(text).toContain('~/Library/Caches/perch-updater/pending/Perch-0.1.2-mac-arm64.zip');
    expect(text).not.toMatch(/sam|alex|2f55299e|sig=|jwt=/);
  });

  it('stays under the cap: rotates to one old file, never more than ~1 MB together', () => {
    const dir = tmp();
    const log = createUpdateLog(dir, { home: '/Users/sam' });
    const line = 'Download progress '.repeat(20); // ~360 characters of words (redact keeps 400 and hides long tokens)
    for (let i = 0; i < 3_000; i++) log.write('info', `${i} ${line}`); // ~1.3 MB written in total: rotates twice
    const cur = path.join(dir, UPDATE_LOG_FILE);
    const old = path.join(dir, UPDATE_LOG_OLD_FILE);
    expect(size(old)).toBeGreaterThan(0);
    expect(size(cur) + size(old)).toBeLessThanOrEqual(UPDATE_LOG_MAX_BYTES);
    expect(readFileSync(cur, 'utf8').trimEnd().split('\n').pop()).toContain('info 2999 ');
  });

  it('respects a smaller cap and an existing file from the last run', () => {
    const dir = tmp();
    writeFileSync(path.join(dir, UPDATE_LOG_FILE), 'y'.repeat(900) + '\n');
    const log = createUpdateLog(dir, { home: '', maxBytes: 2000 });
    for (let i = 0; i < 100; i++) log.write('info', `line ${i}`);
    expect(size(path.join(dir, UPDATE_LOG_FILE)) + size(path.join(dir, UPDATE_LOG_OLD_FILE))).toBeLessThanOrEqual(2000);
    expect(readFileSync(path.join(dir, UPDATE_LOG_OLD_FILE), 'utf8')).not.toContain('y'.repeat(900)); // rotated twice since
  });

  it('a very long line is cut so one line can never pass the cap', () => {
    const dir = tmp();
    const log = createUpdateLog(dir, { home: '', maxBytes: 1000 });
    log.write('error', 'z '.repeat(5000));
    expect(size(path.join(dir, UPDATE_LOG_FILE))).toBeLessThanOrEqual(500);
  });

  it('a folder it cannot write turns the log off instead of throwing', () => {
    const f = path.join(tmp(), 'a-file');
    writeFileSync(f, '');
    const log = createUpdateLog(path.join(f, 'sub'), { home: '' });
    expect(() => {
      log.write('info', 'one');
      log.write('info', 'two');
    }).not.toThrow();
  });
});
