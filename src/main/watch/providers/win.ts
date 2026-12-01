/**
 * Windows privacy provider: `reg query` of the CapabilityAccessManager
 * ConsentStore (microphone, webcam) under HKCU. User-level keys; no admin,
 * no permission prompt. An app is active when LastUsedTimeStop == 0.
 */
import { dedupeUsers, friendlyName } from '../../../shared/watch/app-names.js';
import { activeApps, parseRegEntries, regQueryArgs } from '../../../shared/watch/parsers/windows-reg.js';
import type { Exec } from '../../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from '../exec.js';
import type { PrivacyProvider, PrivacySample } from './types.js';

const RUNNING_TTL_MS = 10_000;

export class WindowsPrivacyProvider implements PrivacyProvider {
  readonly name = 'reg';
  private running: { at: number; names: Set<string> | null } | null = null;
  constructor(private readonly exec: Exec) {}

  async probe(now: number): Promise<PrivacySample> {
    const [mic, cam] = await Promise.all([
      this.exec('reg', regQueryArgs('microphone'), { timeoutMs: DEFAULT_TIMEOUT_MS }),
      this.exec('reg', regQueryArgs('webcam'), { timeoutMs: DEFAULT_TIMEOUT_MS }),
    ]);
    // a killed / timed-out `reg` is a slow machine, not a missing tool: say so instead of flapping the tray (review M20)
    if (mic.timedOut || cam.timedOut) return { state: null, availability: { kind: 'unavailable', reason: 'error', detail: 'reg timed out' } };
    // `reg` exits 1 when the key is missing (never used a device); that is "nothing in use", not an error.
    if (mic.code === null && cam.code === null) return { state: null, availability: { kind: 'unavailable', reason: 'no-reg' } };
    const micUsers = dedupeUsers(await this.liveApps(activeApps(parseRegEntries(mic.stdout, 'microphone')), now));
    const cameraUsers = dedupeUsers(await this.liveApps(activeApps(parseRegEntries(cam.stdout, 'webcam')), now));
    return {
      state: { micInUse: micUsers.length > 0, cameraInUse: cameraUsers.length > 0, micUsers, cameraUsers, micMuted: null, at: now },
      availability: { kind: 'ok' },
    };
  }

  /**
   * `LastUsedTimeStop == 0` lingers for a classic (NonPackaged) app that crashed while holding the device; count such
   * an entry only while its exe is running (review M20). Packaged (Store) apps keep their entries as is.
   */
  private async liveApps(ids: string[], now: number): Promise<string[]> {
    const classic = ids.filter((id) => /\.exe$/i.test(id) || id.includes('#'));
    if (classic.length === 0) return ids;
    if (!this.running || now - this.running.at > RUNNING_TTL_MS) {
      const names = await this.runningApps().catch(() => null);
      this.running = { at: now, names: names ? new Set(names) : null };
    }
    const names = this.running.names;
    if (!names) return ids; // tasklist unavailable: keep the registry's word
    return ids.filter((id) => !classic.includes(id) || names.has(friendlyName(id.split('#').pop() ?? id)));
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
