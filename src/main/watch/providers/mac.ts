/**
 * macOS privacy provider: the Keepwatch CLI (`keepwatch status --json`), which
 * reads CoreAudio's process list and the camera state with no permission.
 * Without Keepwatch we report "unavailable"; no workaround is attempted.
 */
import { friendlyName } from '../../../shared/watch/app-names.js';
import type { Exec } from '../../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from '../exec.js';
import type { KeepwatchCli } from '../keepwatch-cli.js';
import type { PrivacyProvider, PrivacySample } from './types.js';

export class MacPrivacyProvider implements PrivacyProvider {
  readonly name = 'keepwatch';
  constructor(
    private readonly cli: KeepwatchCli,
    private readonly exec: Exec,
  ) {}

  async probe(now: number): Promise<PrivacySample> {
    const bin = await this.cli.path();
    if (!bin) return { state: null, availability: { kind: 'unavailable', reason: 'no-keepwatch' } };
    const status = await this.cli.status(now);
    if (!status) return { state: null, availability: { kind: 'unavailable', reason: 'error', detail: 'keepwatch status failed' } };
    if (!status.privacy) return { state: null, availability: { kind: 'unavailable', reason: 'error', detail: 'no privacy block' }, battery: status.battery };
    return { state: status.privacy, availability: { kind: 'ok' }, battery: status.battery };
  }

  /** `ps -axo comm=`: process names only (no args), mapped to friendly names. */
  async runningApps(): Promise<string[] | null> {
    const r = await this.exec('/bin/ps', ['-axo', 'comm='], { timeoutMs: DEFAULT_TIMEOUT_MS });
    if (r.code !== 0) return null;
    return parsePsComm(r.stdout);
  }
}

export function parsePsComm(stdout: string): string[] {
  const names = new Set<string>();
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // /Applications/zoom.us.app/Contents/MacOS/zoom.us → zoom.us ; keep .app bundle name when present
    const app = /\/([^/]+)\.app\//.exec(line)?.[1] ?? line.split('/').pop() ?? line;
    names.add(friendlyName(app));
  }
  return [...names];
}
