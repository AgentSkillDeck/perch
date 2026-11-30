import type { OverlayApi, SettingsApi } from '../shared/ipc.js';
import type { PopoverApi } from '../shared/popover.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
    perchMenu: PopoverApi;
  }
}

export {};
