import type { OverlayApi, SettingsApi } from '../shared/ipc.js';
import type { PopoverApi } from '../shared/popover.js';
import type { UpdatesApi } from '../shared/updates.js';
import type { GalleryApi } from '../shared/pet-gallery.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
    perchMenu: PopoverApi;
    /** Auto-update API (Den About pane, popover banner). docs/integration/autoupdate.md */
    perchUpdates: UpdatesApi;
    /** Den › Gallery and Import Shimeji (src/main/pet-gallery-ipc.ts) */
    perchGallery: GalleryApi;
  }
}

export {};
