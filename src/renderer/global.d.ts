import type { OverlayApi, SettingsApi } from '../shared/ipc.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
  }
}

export {};
