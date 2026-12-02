/**
 * Deep links to the OS privacy lists (pure). The same URLs Keepwatch uses on
 * macOS; ms-settings on Windows; a docs page on Linux (no standard URL).
 */
import type { WatchPlatform } from './types.js';

export type PrivacyDevice = 'microphone' | 'camera';

export const KEEPWATCH_URL = 'https://github.com/AgentSkillDeck/keepwatch';
export const LINUX_PRIVACY_DOCS_URL = 'https://github.com/AgentSkillDeck/perch/blob/main/design/watch/WIRING.md#linux';

export function privacySettingsUrl(platform: WatchPlatform, device: PrivacyDevice): string {
  switch (platform) {
    case 'darwin':
      return device === 'microphone'
        ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
        : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera';
    case 'win32':
      return device === 'microphone' ? 'ms-settings:privacy-microphone' : 'ms-settings:privacy-webcam';
    case 'linux':
      return LINUX_PRIVACY_DOCS_URL;
  }
}

/**
 * Only these may be handed to shell.openExternal: the OS privacy panes, github.com (project pages) and the two
 * helpline sites the crisis flow links to. Everything a renderer or a model could produce is dropped (review M4/L8).
 */
export function isAllowedExternalUrl(url: string): boolean {
  return /^(x-apple\.systempreferences:|ms-settings:|https:\/\/(github\.com|findahelpline\.com|988lifeline\.org)\/)/.test(url);
}
