import { app, dialog, powerMonitor } from 'electron';

// Linux / Wayland: force XWayland before anything else touches the display.
// Native Wayland has no always-on-top and no click-through forwarding.
// (The desktop entry also passes --ozone-platform=x11; see electron-builder.yml.)
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}

import path from 'node:path';
import { registerIpc, importPetInteractive, pushSettingsChanged } from './ipc.js';
import { OverlayManager } from './overlay-manager.js';
import { PackManager } from './packs.js';
import { PetController } from './pet-controller.js';
import { SettingsStore } from './settings-store.js';
import { openSettingsWindow } from './settings-window.js';
import { PerchTray } from './tray.js';

const DEMO = process.argv.includes('--demo') || process.env.PERCH_DEMO === '1';

// Menu-bar / tray app: one instance only. A second launch opens Settings,
// which also rescues users whose desktop shows no tray icon.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}

function main(): void {
  PackManager.registerScheme();

  const outDir = path.join(__dirname, '..'); // out/
  const paths = {
    overlayPreload: path.join(outDir, 'preload', 'overlay.js'),
    settingsPreload: path.join(outDir, 'preload', 'settings.js'),
    overlayHtml: path.join(outDir, 'renderer', 'overlay', 'index.html'),
    settingsHtml: path.join(outDir, 'renderer', 'settings', 'index.html'),
    iconsDir: app.isPackaged ? path.join(process.resourcesPath, 'icons') : path.join(app.getAppPath(), 'resources', 'icons'),
  };

  let tray: PerchTray | null = null;
  let overlays: OverlayManager | null = null;
  let pet: PetController | null = null;
  let store: SettingsStore | null = null;

  app.on('second-instance', () => openSettingsWindow(paths.settingsPreload, paths.settingsHtml));

  // Keep running with no windows (tray app).
  app.on('window-all-closed', () => {
    /* no-op */
  });

  app.on('before-quit', () => {
    pet?.stop();
    store?.flushSync();
    overlays?.destroy();
    tray?.destroy();
  });

  app
    .whenReady()
    .then(async () => {
      if (process.platform === 'darwin') app.dock?.hide();

      store = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'));
      const packs = new PackManager();
      packs.registerProtocol();
      await packs.scan();
      if (packs.list().length === 0) {
        dialog.showErrorBox('Perch', `No pet packs found in ${packs.builtInDir}. The install looks broken.`);
        app.quit();
        return;
      }

      const s = store;
      let controller: PetController | null = null;
      overlays = new OverlayManager({
        preloadPath: paths.overlayPreload,
        htmlPath: paths.overlayHtml,
        demo: DEMO,
        getConfig: () => controller!.config(),
        getSnapshot: () => controller!.snapshot(),
        getPetGlobalRect: () => controller?.petGlobalRect() ?? null,
        onDisplaysChanged: () => controller?.onDisplaysChanged(),
      });
      controller = new PetController(s, packs, overlays, DEMO);
      pet = controller;
      overlays.sync();
      controller.start();

      const deps = { store: s, packs, overlays, pet: controller };
      registerIpc(deps);
      s.onChange(() => pushSettingsChanged(deps));

      tray = new PerchTray({
        store: s,
        packs,
        pet: controller,
        iconsDir: paths.iconsDir,
        openSettings: () => openSettingsWindow(paths.settingsPreload, paths.settingsHtml),
        importPet: async () => {
          await importPetInteractive(deps);
        },
      });

      powerMonitor.on('suspend', () => controller?.setSuspended(true));
      powerMonitor.on('lock-screen', () => controller?.setSuspended(true));
      powerMonitor.on('resume', () => controller?.setSuspended(false));
      powerMonitor.on('unlock-screen', () => controller?.setSuspended(false));

      if (DEMO) console.log('[perch] demo mode: cycling every trick every 3 s');
    })
    .catch((err) => {
      console.error('[perch] failed to start:', err);
      dialog.showErrorBox('Perch could not start', String((err as Error).stack ?? err));
      app.quit();
    });
}
