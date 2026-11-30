import type { OverlayApi, SettingsApi } from '../shared/ipc.js';
import type { UpdatesApi } from '../shared/updates.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
    /** Auto-update API (Den About pane, popover banner). docs/integration/autoupdate.md */
    perchUpdates: UpdatesApi;
  }
}

export {};
