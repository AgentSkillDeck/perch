import type { OverlayApi, SettingsApi } from '../shared/ipc.js';
import type { PopoverApi } from '../shared/popover.js';
import type { UpdatesApi } from '../shared/updates.js';
import type { WardrobeApi } from '../shared/wardrobe.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
    perchMenu: PopoverApi;
    /** Auto-update API (Den About pane, popover banner). docs/integration/autoupdate.md */
    perchUpdates: UpdatesApi;
    /** Den › Wardrobe: supporter tick and Ko-fi link (src/main/wardrobe.ts) */
    perchWardrobe?: WardrobeApi;
  }
}

export {};
