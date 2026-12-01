/**
 * Windows privacy provider: `reg query` of the CapabilityAccessManager
 * ConsentStore (microphone, webcam) under HKCU. User-level keys; no admin,
 * no permission prompt. An app is active when LastUsedTimeStop == 0.
 */
import { friendlyName } from '../../../shared/watch/app-names.js';
import { parseRegActiveUsers, regQueryArgs } from '../../../shared/watch/parsers/windows-reg.js';
import type { Exec } from '../../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from '../exec.js';
import type { PrivacyProvider, PrivacySample } from './types.js';

export class WindowsPrivacyProvider implements PrivacyProvider {
  readonly name = 'reg';
  constructor(private readonly exec: Exec) {}

  async probe(now: number): Promise<PrivacySample> {
    const [mic, cam] = await Promise.all([
      this.exec('reg', regQueryArgs('microphone'), { timeoutMs: DEFAULT_TIMEOUT_MS }),
      this.exec('reg', regQueryArgs('webcam'), { timeoutMs: DEFAULT_TIMEOUT_MS }),
    ]);
    // `reg` exits 1 when the key is missing (never used a device); that is "nothing in use", not an error.
    if (mic.code === null && cam.code === null) return { state: null, availability: { kind: 'unavailable', reason: 'no-reg' } };
    const micUsers = parseRegActiveUsers(mic.stdout, 'microphone');
    const cameraUsers = parseRegActiveUsers(cam.stdout, 'webcam');
    return {
      state: { micInUse: micUsers.length > 0, cameraInUse: cameraUsers.length > 0, micUsers, cameraUsers, micMuted: null, at: now },
      availability: { kind: 'ok' },
    };
  }

  /** `tasklist /fo csv /nh`: image names only. */
  async runningApps(): Promise<string[] | null> {
    const r = await this.exec('tasklist', ['/fo', 'csv', '/nh'], { timeoutMs: DEFAULT_TIMEOUT_MS });
    if (r.code !== 0) return null;
    return parseTasklistCsv(r.stdout);
  }
}

export function parseTasklistCsv(stdout: string): string[] {
  const names = new Set<string>();
  for (const raw of stdout.split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(raw.trim());
    if (m) names.add(friendlyName(m[1]));
  }
  return [...names];
}
