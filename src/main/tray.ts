import { app, dialog, Menu, nativeImage, nativeTheme, Tray, type MenuItemConstructorOptions, type NativeImage } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { RELIEF_TRICKS, tricksFor } from '../shared/tricks/index.js';
import { foodsFor } from '../shared/food.js';
import { SUPPORT_LABEL } from '../shared/support.js';
import type { WatchSnapshot } from './watch/index.js';
import { PET_COLORS } from '../shared/pet-colors.js';
import { defaultPetName } from '../shared/species/index.js';
import type { ProviderStatus } from '../shared/brain-types.js';
import type { PackManager } from './packs.js';
import type { SettingsStore } from './settings-store.js';
import type { PetController } from './pet-controller.js';
import type { Settings } from '../shared/settings.js';
import { isLaunchAtLoginEnabled, launchAtLoginSupported, setLaunchAtLogin } from './login-item.js';

export interface TrayDeps {
  store: SettingsStore;
  packs: PackManager;
  pet: PetController;
  iconsDir: string;
  /** open the Settings window, on a pane (src/shared/settings-panes.ts) or the last used one */
  openSettings(pane?: string): void;
  importPet(): Promise<void>;
  brainStatuses(): ProviderStatus[];
  rescanBrains(): Promise<void>;
  enableSmartReplies(on: boolean): Promise<void>;
  enableMic(on: boolean): Promise<void>;
  /** kid-safe off goes through the grown-up dialog in main (review M5) */
  setKidMode(on: boolean): Promise<void>;
  listen(): void;
  /** Manual "Quiet" (DND): ms epoch to be quiet until, or null to end it. */
  setQuiet(untilMs: number | null): void;
  brainStatusLine(): { state: string; lastError: string | null; batchesToday: number; paused: boolean };
  /** privacy watch status for the Watch submenu */
  watch?: { status(): WatchSnapshot; rescan(): void };
  /** macOS / Windows left-click: open the popover under (or above) the icon. Unset: the menu opens on any click. */
  onClick?(bounds: Electron.Rectangle): void;
  /** Windows / Linux double-click: open the Den */
  onDoubleClick?(): void;
  /** the pointer entered the tray icon (macOS, Windows): pre-warm the popover */
  onHover?(): void;
  /** "Check for updates…" near Quit; the item shows only when this is set (the auto-update feature sets it) */
  checkForUpdates?(): void;
  /** "Support Perch ☕": the support page in the default browser (src/main/support.ts) */
  openSupport?(): void;
}


/** The pointer must rest this long on the tray icon before the popover is pre-warmed. */
const HOVER_DWELL_MS = 120;
const HOVER_STARTUP_GRACE_MS = 5000;

/**
 * The menu-bar / tray icon. Left-click opens the popover on macOS and Windows; right-click (and every click on
 * Linux, where AppIndicator has no click events) opens this short native menu. Everything else lives in the Den.
 *
 *   Open Den (⌘,)
 *   Talk · Feed ▸ · Trick ▸
 *   Pet ▸ · Sounds ✓ · Quiet ▸
 *   Agents ▸ (only while one runs)
 *   Pause · [Launch at login, packaged only] · [Check for updates…] · Quit
 */
export class PerchTray {
  private tray: Tray;
  private menu: Menu | null = null;
  /** Linux has no reliable click events (AppIndicator): the native menu is always the context menu there. */
  private readonly popoverClicks: boolean;

  constructor(private readonly deps: TrayDeps) {
    this.tray = new Tray(this.icon());
    this.tray.setToolTip('Perch');
    this.popoverClicks = !!deps.onClick && process.platform !== 'linux';
    if (this.popoverClicks) {
      // no setContextMenu on macOS / Windows: it would take over the left click
      this.tray.on('click', (_e, bounds) => deps.onClick?.(bounds));
      // macOS / Windows: the pointer resting on the icon pre-warms the popover window (it is created on demand). A
      // pointer passing over the menu bar does not (120 ms dwell), nor does the icon appearing under it at startup.
      let dwell: ReturnType<typeof setTimeout> | null = null;
      const bornAt = Date.now();
      this.tray.on('mouse-enter', () => {
        if (dwell || Date.now() - bornAt < HOVER_STARTUP_GRACE_MS) return;
        dwell = setTimeout(() => {
          dwell = null;
          deps.onHover?.();
        }, HOVER_DWELL_MS);
      });
      this.tray.on('mouse-leave', () => {
        if (dwell) clearTimeout(dwell);
        dwell = null;
      });
      this.tray.on('right-click', () => {
        if (this.menu && !this.tray.isDestroyed()) this.tray.popUpContextMenu(this.menu);
      });
    }
    if (deps.onDoubleClick && process.platform !== 'darwin') this.tray.on('double-click', () => deps.onDoubleClick?.());
    this.rebuild();
    deps.store.onChange(() => this.rebuild());
    // Windows/Linux tray icons are not template images: swap the variant with the theme.
    nativeTheme.on('updated', () => {
      if (process.platform !== 'darwin') this.tray.setImage(this.icon());
    });
  }

  private icon() {
    const dir = this.deps.iconsDir;
    if (process.platform === 'darwin') {
      const img = nativeImage.createFromPath(path.join(dir, 'trayTemplate.png'));
      img.setTemplateImage(true);
      return img;
    }
    // assets/brand/tray: white icons for dark taskbars/panels, dark icons for light ones.
    const dark = nativeTheme.shouldUseDarkColors;
    if (process.platform === 'win32') return nativeImage.createFromPath(path.join(dir, dark ? 'tray-win.ico' : 'tray-win-dark.ico'));
    return nativeImage.createFromPath(path.join(dir, dark ? 'tray-linux.png' : 'tray-linux-dark.png'));
  }

  /** A menu icon from resources/icons/menu (scripts/gen-menu-icons.ts); undefined if it is missing. */
  private menuIcon(name: string): NativeImage | undefined {
    const dir = path.join(this.deps.iconsDir, 'menu');
    const file =
      process.platform === 'darwin'
        ? path.join(dir, `${name}Template.png`)
        : path.join(dir, `${name}-${nativeTheme.shouldUseDarkColors ? 'light' : 'dark'}.png`);
    if (!existsSync(file)) return undefined;
    const img = nativeImage.createFromPath(file); // the @2x file next to it is picked up automatically
    if (img.isEmpty()) return undefined;
    if (process.platform === 'darwin') img.setTemplateImage(true);
    return img;
  }

  /** The round portrait thumbnail of a species, 16 px (32 px @2x). */
  private portraitIcon(species: string): NativeImage | undefined {
    const file = path.join(this.deps.iconsDir, 'menu', `portrait-${species}.png`);
    if (!existsSync(file)) return undefined;
    const img = nativeImage.createFromPath(file);
    return img.isEmpty() ? undefined : img;
  }

  rebuild(): void {
    if (this.tray.isDestroyed()) return; // a late poller/rescan callback after before-quit (review L4)
    const s = this.deps.store.get();
    const set = (partial: Partial<Settings>) => this.deps.store.update(partial);
    const icon = (name: string) => this.menuIcon(name);
    const pet = this.deps.pet;
    const pack = pet.currentPack;
    const species = pet.species();
    const petName = pet.petName();
    const inDen = (pane: string): MenuItemConstructorOptions[] => [{ type: 'separator' }, { label: 'Open in Den…', click: () => this.deps.openSettings(pane) }];

    // Feed ▸: the species' foods, favourite first
    const feedItems: MenuItemConstructorOptions[] = [
      ...foodsFor(species).map((f) => ({
        label: `${f.emoji}  ${f.name}${f.kind === 'fav' ? '  (favourite)' : f.kind === 'dislike' ? '  (not a fan)' : ''}`,
        click: () => pet.feed(f.id),
      })),
      { type: 'separator' },
      { label: 'Treat anywhere with Ctrl+Alt+T', enabled: false },
    ];

    // Trick ▸: random, every tap trick, then the stress-relief ones
    const trickItems: MenuItemConstructorOptions[] = [
      { label: 'Random trick', click: () => pet.randomTrick() },
      { type: 'separator' },
      ...tricksFor(species).map<MenuItemConstructorOptions>((t) => ({ label: t.name, click: () => pet.startTrick(t.id) })),
      { type: 'separator' },
      ...RELIEF_TRICKS.map<MenuItemConstructorOptions>((t) => ({ label: t.name, click: () => pet.startTrick(t.id) })),
      { label: 'Bring pet here', click: () => pet.bringHere() },
      { label: 'Take a nap', click: () => pet.nap() },
      ...inDen('tricks'),
    ];

    // Pet ▸: round portraits, radio, then the colour presets
    const petItems: MenuItemConstructorOptions[] = this.deps.packs.list().map((p) => {
      const sp = p.manifest.type === 'procedural' ? (p.manifest.model ?? p.manifest.id) : p.manifest.id;
      return {
        label: (s.petNames[p.manifest.id] ?? (p.builtIn ? defaultPetName(sp) : p.manifest.name)) + (p.builtIn ? '' : '  (imported)') + (p.manifest.type === 'sprite' ? '  · 2D' : ''),
        type: 'radio',
        checked: p.manifest.id === pack.manifest.id,
        icon: this.portraitIcon(sp),
        click: () => set({ petId: p.manifest.id }),
      };
    });
    const colours = PET_COLORS[species];
    if (pack.manifest.type === 'procedural' && colours && colours.length > 1) {
      petItems.push({ type: 'separator' });
      petItems.push({
        label: 'Colour',
        submenu: colours.map((c) => ({
          label: c.name,
          type: 'radio',
          checked: (s.petColors[pack.manifest.id] ?? colours[0].id) === c.id, // a custom colour ticks none
          click: () => set({ petColors: { ...s.petColors, [pack.manifest.id]: c.id } }),
        })),
      });
    }
    petItems.push(...inDen('pet'));

    // Quiet ▸
    const now = Date.now();
    const quietOn = s.dndUntil !== null && s.dndUntil > now;
    const untilTomorrow = (() => {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      d.setHours(8, 0, 0, 0);
      return d.getTime();
    })();
    const quietItems: MenuItemConstructorOptions[] = [
      { label: quietOn ? `Quiet until ${new Date(s.dndUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not quiet', enabled: false },
      { type: 'separator' },
      { label: 'For 30 minutes', click: () => this.deps.setQuiet(Date.now() + 30 * 60_000) },
      { label: 'For 1 hour', click: () => this.deps.setQuiet(Date.now() + 60 * 60_000) },
      { label: 'Until tomorrow', click: () => this.deps.setQuiet(untilTomorrow) },
      { label: 'Off', enabled: quietOn, click: () => this.deps.setQuiet(null) },
      { type: 'separator' },
      {
        label: `Quiet hours ${s.quietHours.enabled ? `(${s.quietHours.start}–${s.quietHours.end})` : '(off)'}`,
        type: 'checkbox',
        checked: s.quietHours.enabled,
        click: (i) => set({ quietHours: { ...s.quietHours, enabled: i.checked } }),
      },
      { label: 'Toggle anywhere with Ctrl+Alt+Q', enabled: false },
      ...inDen('behaviour'),
    ];

    // Agents ▸: only while a coding agent runs
    const agentLines = s.agentsEnabled ? pet.agentSummary() : [];
    const agentItems: MenuItemConstructorOptions[] = [
      ...agentLines.slice(0, 8).map((l) => ({ label: l, enabled: false })),
      ...(agentLines.length > 8 ? [{ label: `and ${agentLines.length - 8} more`, enabled: false }] : []),
      { type: 'separator' },
      { label: 'Celebrate when done', type: 'checkbox', checked: s.agentsCelebrate, click: (i) => set({ agentsCelebrate: i.checked }) },
      { label: 'Notify when waiting on me', type: 'checkbox', checked: s.agentsNotify, click: (i) => set({ agentsNotify: i.checked }) },
      ...inDen('agents'),
    ];

    const showLogin = app.isPackaged && launchAtLoginSupported();
    const template: MenuItemConstructorOptions[] = [
      // the accelerator is shown only; ⌘, is not registered globally
      { label: 'Open Den', icon: icon('den'), accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => this.deps.openSettings() },
      { type: 'separator' },
      { label: `Talk to ${petName}…`, icon: icon('talk'), click: () => pet.handleGesture({ type: 'chatOpen', x: 0, y: 0 }) },
      { label: 'Feed', icon: icon('feed'), submenu: feedItems },
      { label: 'Trick', icon: icon('trick'), submenu: trickItems },
      { type: 'separator' },
      { label: 'Pet', icon: icon('pet'), submenu: petItems },
      { label: 'Sounds', icon: icon('sounds'), type: 'checkbox', checked: s.sounds, click: (i) => set({ sounds: i.checked }) },
      { label: quietOn ? 'Quiet  ●' : 'Quiet', icon: icon('quiet'), submenu: quietItems },
      ...(agentLines.length
        ? [{ type: 'separator' as const }, { label: `Agents  (${agentLines.length})`, icon: icon('agents'), submenu: agentItems }]
        : []),
      { type: 'separator' },
      { label: s.paused ? 'Resume' : 'Pause', icon: icon(s.paused ? 'resume' : 'pause'), click: () => set({ paused: !s.paused }) },
      ...(showLogin
        ? [{ label: 'Launch at login', icon: icon('login'), type: 'checkbox' as const, checked: s.launchAtLogin, click: (i: Electron.MenuItem) => void this.toggleLaunchAtLogin(i.checked) }]
        : []),
      ...(this.deps.checkForUpdates ? [{ label: 'Check for updates…', icon: icon('update'), click: () => this.deps.checkForUpdates?.() }] : []),
      ...(this.deps.openSupport ? [{ label: SUPPORT_LABEL, click: () => this.deps.openSupport?.() }] : []),
      { label: 'Quit Perch', icon: icon('quit'), accelerator: 'CmdOrCtrl+Q', registerAccelerator: false, click: () => app.quit() },
    ];
    // checkbox and radio items show their tick instead of an icon on macOS; keep the icon off them there
    if (process.platform === 'darwin') for (const t of template) if (t.type === 'checkbox') delete t.icon;

    this.menu = Menu.buildFromTemplate(template);
    if (!this.popoverClicks) this.tray.setContextMenu(this.menu);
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

  destroy(): void {
    this.tray.destroy();
  }
}
