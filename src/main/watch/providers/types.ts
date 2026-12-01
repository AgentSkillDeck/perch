/**
 * A privacy provider samples mic/camera use for one platform. Local only;
 * no OS permission is needed on any of them.
 */
import type { BatteryInfo, PrivacyAvailability, PrivacyState } from '../../../shared/watch/types.js';

export interface PrivacySample {
  state: PrivacyState | null;
  availability: PrivacyAvailability;
  /** Free extra on macOS (keepwatch status carries power). */
  battery?: BatteryInfo | null;
}

export interface PrivacyProvider {
  readonly name: string;
  probe(now: number): Promise<PrivacySample>;
  /** Friendly names of running apps, for the screen-share heuristic; null when the platform cannot say. */
  runningApps(): Promise<string[] | null>;
}
