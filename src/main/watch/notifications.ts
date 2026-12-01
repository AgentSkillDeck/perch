/**
 * System notifications for micOn / cameraOn (opt-in; the pet bubble is the
 * default). Electron is imported lazily so this file loads in tests.
 */
import { isAllowedExternalUrl, privacySettingsUrl, type PrivacyDevice } from '../../shared/watch/settings-urls.js';
import type { NotifyPayload, WatchPlatform } from '../../shared/watch/types.js';

export function buildNotifyPayload(platform: WatchPlatform, device: PrivacyDevice, app: string): NotifyPayload {
  const title = device === 'microphone' ? `🎤 ${app} is using your mic` : `📷 ${app} turned the camera on`;
  return { title, body: 'Click to open the privacy settings.', settingsUrl: privacySettingsUrl(platform, device), actionLabel: 'Open privacy settings' };
}

/** Default `notify` dep: an Electron Notification whose click opens the OS privacy list. No-op outside Electron. */
export function electronNotify(p: NotifyPayload): void {
  void (async () => {
    try {
      const electron = (await import('electron')) as typeof import('electron');
      if (!electron.Notification?.isSupported?.()) return;
      const n = new electron.Notification({ title: p.title, body: p.body, silent: true });
      n.on('click', () => {
        if (isAllowedExternalUrl(p.settingsUrl)) void electron.shell.openExternal(p.settingsUrl);
      });
      n.show();
    } catch (err) {
      console.warn('[perch:watch] notification failed:', (err as Error).message);
    }
  })();
}
