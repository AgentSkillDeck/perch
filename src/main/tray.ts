import { app, dialog, Menu, nativeImage, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { SIZE_LABELS, SIZES, SPEED_LABELS, SPEEDS, type Settings } from '../shared/settings.js';
import { TRICKS } from '../shared/tricks/index.js';
import type { PackManager } from './packs.js';
import type { SettingsStore } from './settings-store.js';
import type { PetController } from './pet-controller.js';
import { isLaunchAtLoginEnabled, launchAtLoginSupported, setLaunchAtLogin } from './login-item.js';

export interface TrayDeps {
  store: SettingsStore;
  packs: PackManager;
  pet: PetController;
  iconsDir: string;
  openSettings(): void;
  importPet(): Promise<void>;
}

/**
 * The menu-bar / tray icon. Every action lives in the context menu (Linux has
 * no reliable tray click events) and the menu is rebuilt with setContextMenu
 * after every change (required on Linux, harmless elsewhere).
 */
export class PerchTray {
  private tray: Tray;

  constructor(private readonly deps: TrayDeps) {
    this.tray = new Tray(this.icon());
    this.tray.setToolTip('Perch');
    this.rebuild();
    deps.store.onChange(() => this.rebuild());
  }

  private icon() {
    const dir = this.deps.iconsDir;
    if (process.platform === 'darwin') {
      const img = nativeImage.createFromPath(path.join(dir, 'trayTemplate.png'));
      img.setTemplateImage(true);
      return img;
    }
    if (process.platform === 'win32') return nativeImage.createFromPath(path.join(dir, 'tray.ico'));
    return nativeImage.createFromPath(path.join(dir, 'tray.png'));
  }

  rebuild(): void {
    const s = this.deps.store.get();
    const set = (partial: Partial<Settings>) => this.deps.store.update(partial);

    const petItems: MenuItemConstructorOptions[] = this.deps.packs.list().map((p) => ({
      label: p.manifest.name + (p.builtIn ? '' : '  (imported)'),
      type: 'radio',
      checked: p.manifest.id === this.deps.pet.currentPack.manifest.id,
      click: () => set({ petId: p.manifest.id }),
    }));

    const tapItems: MenuItemConstructorOptions[] = [
      { label: 'Random trick', type: 'radio', checked: s.tapDoes === 'random', click: () => set({ tapDoes: 'random' }) },
      { type: 'separator' },
      ...TRICKS.map<MenuItemConstructorOptions>((t) => ({
        label: t.name,
        type: 'radio',
        checked: s.tapDoes === t.id,
        click: () => set({ tapDoes: t.id }),
      })),
    ];

    const trickItems: MenuItemConstructorOptions[] = TRICKS.map((t) => ({
      label: t.name,
      type: 'checkbox',
      checked: !s.disabledTricks.includes(t.id),
      click: (item) => {
        const off = new Set(s.disabledTricks);
        if (item.checked) off.delete(t.id);
        else off.add(t.id);
        set({ disabledTricks: [...off] });
      },
    }));

    const sizeItems: MenuItemConstructorOptions[] = SIZES.map((v) => ({
      label: `${SIZE_LABELS[v]}  ${v}x`,
      type: 'radio',
      checked: s.size === v,
      click: () => set({ size: v }),
    }));

    const speedItems: MenuItemConstructorOptions[] = SPEEDS.map((v) => ({
      label: SPEED_LABELS[v],
      type: 'radio',
      checked: s.speed === v,
      click: () => set({ speed: v }),
    }));

    const behaviourItems: MenuItemConstructorOptions[] = [
      { label: 'Walk around', type: 'checkbox', checked: s.walkAround, click: (i) => set({ walkAround: i.checked }) },
      { label: 'Sleep when idle', type: 'checkbox', checked: s.sleepWhenIdle, click: (i) => set({ sleepWhenIdle: i.checked }) },
      { label: 'Chase cursor sometimes', type: 'checkbox', checked: s.chaseCursor, click: (i) => set({ chaseCursor: i.checked }) },
      { label: 'Speech bubbles', type: 'checkbox', checked: s.speechBubbles, click: (i) => set({ speechBubbles: i.checked }) },
      { type: 'separator' },
      ...(process.platform === 'darwin'
        ? [
            {
              label: 'Show over full-screen apps',
              type: 'checkbox' as const,
              checked: s.showOverFullscreen,
              click: (i: Electron.MenuItem) => set({ showOverFullscreen: i.checked }),
            },
          ]
        : []),
      { label: 'Take a nap now', click: () => this.deps.pet.nap() },
    ];

    const template: MenuItemConstructorOptions[] = [
      { label: 'Perch', enabled: false },
      { type: 'separator' },
      { label: 'Pet', submenu: petItems },
      { label: 'Tap does', submenu: tapItems },
      { label: 'Tricks', submenu: trickItems },
      { label: 'Size', submenu: sizeItems },
      { label: 'Speed', submenu: speedItems },
      { label: 'Behaviour', submenu: behaviourItems },
      { type: 'separator' },
      { label: s.paused ? 'Resume' : 'Pause', click: () => set({ paused: !s.paused }) },
      { label: 'Bring pet here', click: () => this.deps.pet.bringHere() },
      { label: 'Add another pet', enabled: false, sublabel: 'later' },
      { type: 'separator' },
      { label: 'Import pet…', click: () => void this.deps.importPet() },
      { label: 'Open pets folder', click: () => void this.openPetsFolder() },
      { label: 'Settings…', click: () => this.deps.openSettings() },
      {
        label: 'Launch at login',
        type: 'checkbox',
        checked: s.launchAtLogin,
        enabled: launchAtLoginSupported() && (app.isPackaged || process.platform === 'linux'),
        click: (i) => void this.toggleLaunchAtLogin(i.checked),
      },
      { label: 'About Perch', click: () => this.about() },
      { type: 'separator' },
      { label: 'Quit Perch', click: () => app.quit() },
    ];

    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  private async openPetsFolder() {
    await this.deps.packs.ensureUserDir();
    await shell.openPath(this.deps.packs.userDir);
  }

  private async toggleLaunchAtLogin(enabled: boolean) {
    try {
      await setLaunchAtLogin(enabled);
      this.deps.store.update({ launchAtLogin: isLaunchAtLoginEnabled() || (!app.isPackaged && enabled) });
    } catch (err) {
      dialog.showErrorBox('Launch at login', String((err as Error).message ?? err));
      this.rebuild();
    }
  }

  private about() {
    void dialog.showMessageBox({
      type: 'info',
      title: 'About Perch',
      message: `Perch ${app.getVersion()}`,
      detail: [
        'A small animated pet that lives on top of your desktop.',
        '',
        `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
        `Settings: ${path.join(app.getPath('userData'), 'settings.json')}`,
        `Pets: ${this.deps.packs.userDir}`,
      ].join('\n'),
      buttons: ['OK'],
    });
  }

  destroy(): void {
    this.tray.destroy();
  }
}
