import { app, dialog, Menu, nativeImage, nativeTheme, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { BRAIN_PROVIDERS, QUALITIES, SIZE_LABELS, SIZES, SPEED_LABELS, SPEEDS, VOICE_MODES, VOLUME_STEPS, type Settings } from '../shared/settings.js';
import { RELIEF_TRICKS, TRICKS } from '../shared/tricks/index.js';
import { foodsFor } from '../shared/food.js';
import { BTW_FREQUENCY_LABELS, BTW_KIND_LABELS } from '../shared/watch/settings.js';
import { BTW_FREQUENCIES, BTW_KINDS } from '../shared/watch/types.js';
import { isAllowedExternalUrl, KEEPWATCH_URL, privacySettingsUrl } from '../shared/watch/settings-urls.js';
import type { WatchSnapshot } from './watch/index.js';
import { PET_COLORS } from '../shared/pet-colors.js';
import type { ProviderStatus } from '../shared/brain-types.js';
import type { PackManager } from './packs.js';
import type { SettingsStore } from './settings-store.js';
import type { PetController } from './pet-controller.js';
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
}


const PROVIDER_LABELS: Record<string, string> = { auto: 'Auto', claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', ollama: 'Ollama', local: 'Local only' };
const VOICE_LABELS: Record<string, string> = { off: 'Off', gibberish: 'Gibberish (blips)', speak: 'Read aloud' };

/**
 * The menu-bar / tray icon. Every action lives in the context menu (Linux has
 * no reliable tray click events) and the menu is rebuilt with setContextMenu
 * after every change (required on Linux, harmless elsewhere).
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

  rebuild(): void {
    if (this.tray.isDestroyed()) return; // a late poller/rescan callback after before-quit (review L4)
    const s = this.deps.store.get();
    const set = (partial: Partial<Settings>) => this.deps.store.update(partial);
    // every submenu ends with a deep link into the matching Settings pane
    const withLink = (items: MenuItemConstructorOptions[], pane: string): MenuItemConstructorOptions[] => [
      ...items,
      { type: 'separator' },
      { label: 'Settings…', click: () => this.deps.openSettings(pane) },
    ];
    const pack = this.deps.pet.currentPack;
    const species = this.deps.pet.species();
    const petName = this.deps.pet.petName();

    const petItems: MenuItemConstructorOptions[] = this.deps.packs.list().map((p) => ({
      label: p.manifest.name + (p.builtIn ? '' : '  (imported)') + (p.manifest.type === 'sprite' ? '  · 2D' : ''),
      type: 'radio',
      checked: p.manifest.id === pack.manifest.id,
      click: () => set({ petId: p.manifest.id }),
    }));
    const colours = PET_COLORS[species];
    if (pack.manifest.type === 'procedural' && colours) {
      petItems.push({ type: 'separator' });
      petItems.push({
        label: 'Colour',
        submenu: colours.map((c) => ({
          label: c.name,
          type: 'radio',
          checked: (s.petColors[pack.manifest.id] ?? colours[0].id) === c.id,
          click: () => set({ petColors: { ...s.petColors, [pack.manifest.id]: c.id } }),
        })),
      });
    }

    const tapItems: MenuItemConstructorOptions[] = [
      { label: 'Random trick', type: 'radio', checked: s.tapDoes === 'random', click: () => set({ tapDoes: 'random' }) },
      { type: 'separator' },
      ...TRICKS.map<MenuItemConstructorOptions>((t) => ({ label: t.name, type: 'radio', checked: s.tapDoes === t.id, click: () => set({ tapDoes: t.id }) })),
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

    const reliefItems: MenuItemConstructorOptions[] = [
      ...RELIEF_TRICKS.map<MenuItemConstructorOptions>((t) => ({ label: t.name, click: () => this.deps.pet.startTrick(t.id) })),
      { type: 'separator' },
      { label: `Stretch reminders (every ${s.stretchIntervalMinutes} min)`, type: 'checkbox', checked: s.stretchReminders, click: (i) => set({ stretchReminders: i.checked }) },
    ];
    // Sounds ▸ On / Volume. The nearest step is ticked when the slider sits between two.
    const nearest = VOLUME_STEPS.reduce((a, b) => (Math.abs(b - s.soundVolume) < Math.abs(a - s.soundVolume) ? b : a));
    const soundItems: MenuItemConstructorOptions[] = [
      { label: 'Sounds on', type: 'checkbox', checked: s.sounds, click: (i) => set({ sounds: i.checked }) },
      {
        label: 'Volume',
        submenu: VOLUME_STEPS.map<MenuItemConstructorOptions>((v) => ({
          label: `${Math.round(v * 100)}%`,
          type: 'radio',
          checked: v === nearest,
          click: () => set({ soundVolume: v }),
        })),
      },
    ];

    const statuses = this.deps.brainStatuses();
    const statusOf = (id: string) => statuses.find((x) => x.id === id);
    const brainItems: MenuItemConstructorOptions[] = [
      {
        label: 'Smart replies (uses your AI CLI login)',
        type: 'checkbox',
        checked: s.smartReplies,
        click: (i) => void this.deps.enableSmartReplies(i.checked),
      },
      { type: 'separator' },
      ...BRAIN_PROVIDERS.map<MenuItemConstructorOptions>((id) => {
        const st = id === 'auto' ? undefined : statusOf(id);
        const missing = id !== 'auto' && id !== 'local' && !st?.available;
        return {
          label: PROVIDER_LABELS[id] + (missing ? `  (${st?.detail || 'not found'})` : ''),
          type: 'radio',
          checked: s.brainProvider === id,
          enabled: !missing,
          click: () => set({ brainProvider: id }),
        };
      }),
      { type: 'separator' },
      { label: 'Rescan brains', click: () => void this.deps.rescanBrains() },
      { label: this.brainStatusLabel(s, statuses), enabled: false },
      ...(s.smartReplies ? [{ label: this.laneLabel(), enabled: false }] : []),
    ];

    const voiceItems: MenuItemConstructorOptions[] = [
      ...VOICE_MODES.map<MenuItemConstructorOptions>((m) => ({ label: VOICE_LABELS[m], type: 'radio', checked: s.voiceMode === m, click: () => set({ voiceMode: m }) })),
      { type: 'separator' },
      { label: 'Voice commands (mic, push to talk)', type: 'checkbox', checked: s.micEnabled, click: (i) => void this.deps.enableMic(i.checked) },
      { label: `Listen…  (${s.micShortcut.replace('Control', 'Ctrl')})`, enabled: s.micEnabled, click: () => this.deps.listen() },
    ];

    const sizeItems: MenuItemConstructorOptions[] = SIZES.map((v) => ({ label: `${SIZE_LABELS[v]}  ${v}x`, type: 'radio', checked: s.size === v, click: () => set({ size: v }) }));
    const speedItems: MenuItemConstructorOptions[] = SPEEDS.map((v) => ({ label: SPEED_LABELS[v], type: 'radio', checked: s.speed === v, click: () => set({ speed: v }) }));
    const qualityItems: MenuItemConstructorOptions[] = QUALITIES.map((q) => ({
      label: q === 'high' ? 'High (antialias, shadow, 30 fps)' : 'Low (no antialias or shadow, 24 fps)',
      type: 'radio',
      checked: s.quality === q,
      click: () => set({ quality: q }),
    }));

    const behaviourItems: MenuItemConstructorOptions[] = [
      { label: 'Walk around', type: 'checkbox', checked: s.walkAround, click: (i) => set({ walkAround: i.checked }) },
      { label: 'Sleep when idle', type: 'checkbox', checked: s.sleepWhenIdle, click: (i) => set({ sleepWhenIdle: i.checked }) },
      { label: 'Chase cursor sometimes', type: 'checkbox', checked: s.chaseCursor, click: (i) => set({ chaseCursor: i.checked }) },
      { label: 'Speech bubbles', type: 'checkbox', checked: s.speechBubbles, click: (i) => set({ speechBubbles: i.checked }) },
      { type: 'separator' },
      ...(process.platform === 'darwin'
        ? [{ label: 'Show over full-screen apps', type: 'checkbox' as const, checked: s.showOverFullscreen, click: (i: Electron.MenuItem) => set({ showOverFullscreen: i.checked }) }]
        : []),
      { label: 'Take a nap now', click: () => this.deps.pet.nap() },
      { type: 'separator' },
      { label: 'Gentle mode (no dizzy or faint)', type: 'checkbox', checked: s.gentleMode, click: (i) => set({ gentleMode: i.checked }) },
      { label: 'Mischief (knock things off)', type: 'checkbox', checked: s.mischief, click: (i) => set({ mischief: i.checked }) },
      { label: 'Kid-safe replies', type: 'checkbox', checked: s.kidMode, click: (i) => void this.deps.setKidMode(i.checked) },
      {
        label: 'Reduced motion',
        submenu: [
          { label: 'Follow system', type: 'radio', checked: s.reducedMotion === 'system', click: () => set({ reducedMotion: 'system' }) },
          { label: 'On', type: 'radio', checked: s.reducedMotion === 'on', click: () => set({ reducedMotion: 'on' }) },
          { label: 'Off', type: 'radio', checked: s.reducedMotion === 'off', click: () => set({ reducedMotion: 'off' }) },
        ],
      },
    ];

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
      { label: 'Quiet for 30 min', click: () => this.deps.setQuiet(Date.now() + 30 * 60_000) },
      { label: 'Quiet for 1 hour', click: () => this.deps.setQuiet(Date.now() + 60 * 60_000) },
      { label: 'Quiet until tomorrow', click: () => this.deps.setQuiet(untilTomorrow) },
      { label: 'Off', enabled: quietOn, click: () => this.deps.setQuiet(null) },
      { type: 'separator' },
      { label: 'Toggle with Ctrl+Alt+Q', enabled: false },
      {
        label: `Quiet hours ${s.quietHours.enabled ? `(${s.quietHours.start}–${s.quietHours.end})` : '(off)'}`,
        type: 'checkbox',
        checked: s.quietHours.enabled,
        click: (i) => set({ quietHours: { ...s.quietHours, enabled: i.checked } }),
      },
    ];

    // Feed ▸: the species' foods (favourite first); Ctrl+Alt+T drops the favourite.
    const foodItems: MenuItemConstructorOptions[] = [
      ...foodsFor(species).map((f) => ({
        label: `${f.emoji}  ${f.name}${f.kind === 'fav' ? '  (favourite)' : f.kind === 'dislike' ? '  (not a fan)' : ''}`,
        click: () => this.deps.pet.feed(f.id),
      })),
      { type: 'separator' as const },
      { label: 'Treat with Ctrl+Alt+T', enabled: false },
    ];

    // Agents ▸: react to coding agents (read-only process poll), live list, celebrate / notify toggles.
    const agentLines = this.deps.pet.agentSummary();
    const agentItems: MenuItemConstructorOptions[] = [
      { label: 'React to coding agents', type: 'checkbox', checked: s.agentsEnabled, click: (i) => set({ agentsEnabled: i.checked }) },
      { type: 'separator' },
      ...(agentLines.length ? agentLines.map((l) => ({ label: l, enabled: false })) : [{ label: s.agentsEnabled ? 'No agents running' : 'Off', enabled: false }]),
      { type: 'separator' },
      { label: 'Celebrate when done', type: 'checkbox', checked: s.agentsCelebrate, enabled: s.agentsEnabled, click: (i) => set({ agentsCelebrate: i.checked }) },
      { label: 'Notify when waiting on me', type: 'checkbox', checked: s.agentsNotify, enabled: s.agentsEnabled, click: (i) => set({ agentsNotify: i.checked }) },
      { label: 'Reads process names and arguments only (see README)', enabled: false },
    ];

    // Watch ▸: privacy alerts, shy mode, recording light, btw infos (design/watch/WIRING.md).
    const w = s.watch;
    const setWatch = (patch: Partial<typeof w>) => set({ watch: { ...w, ...patch } });
    const ws = this.deps.watch?.status();
    const avail = ws?.availability;
    const platform = process.platform === 'win32' ? 'win32' : process.platform === 'linux' ? 'linux' : 'darwin';
    const openUrl = (url: string) => {
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    };
    const watchItems: MenuItemConstructorOptions[] = [
      { label: 'Mic & camera alerts', type: 'checkbox', checked: w.privacy, click: (i) => setWatch({ privacy: i.checked }) },
      { label: 'Shy in meetings (hide while on camera)', type: 'checkbox', checked: w.shyInMeetings, enabled: w.privacy, click: (i) => setWatch({ shyInMeetings: i.checked }) },
      { label: 'Recording light', type: 'checkbox', checked: w.recordingLight, enabled: w.privacy, click: (i) => setWatch({ recordingLight: i.checked }) },
      { label: 'Also notify the system', type: 'checkbox', checked: w.systemNotifications, enabled: w.privacy, click: (i) => setWatch({ systemNotifications: i.checked }) },
      { type: 'separator' },
      { label: 'btw infos', enabled: false },
      ...BTW_FREQUENCIES.map((f) => ({ label: BTW_FREQUENCY_LABELS[f], type: 'radio' as const, checked: w.btwFrequency === f, click: () => setWatch({ btwFrequency: f }) })),
      { type: 'separator' },
      ...BTW_KINDS.map((k) => {
        const usingStretch = k === 'longSession' && s.stretchReminders;
        const macOnly = k === 'security' && platform !== 'darwin';
        return {
          label: `${BTW_KIND_LABELS[k]}${usingStretch ? ' (using Stretch reminders)' : ''}`,
          type: 'checkbox' as const,
          checked: w.btw[k],
          enabled: w.btwFrequency !== 'off' && !usingStretch && !macOnly,
          click: (i: Electron.MenuItem) => setWatch({ btw: { ...w.btw, [k]: i.checked } }),
        };
      }),
      { type: 'separator' },
      {
        label: !w.privacy ? 'Privacy: off' : !avail ? 'Privacy: starting…' : avail.kind === 'ok' ? 'Privacy: watching (local only)' : `Privacy: unavailable — ${avail.reason}`,
        enabled: false,
      },
      ...(platform === 'darwin' && avail && avail.kind !== 'ok'
        ? [{ label: 'Install Keepwatch…', click: () => (openUrl(KEEPWATCH_URL), this.deps.watch?.rescan()) }]
        : []),
      { label: 'Open mic privacy settings', click: () => openUrl(privacySettingsUrl(platform, 'microphone')) },
      { label: 'Open camera privacy settings', click: () => openUrl(privacySettingsUrl(platform, 'camera')) },
    ];

    const template: MenuItemConstructorOptions[] = [
      { label: 'Perch', enabled: false },
      { type: 'separator' },
      { label: 'Pet', submenu: withLink(petItems, 'pet') },
      { label: 'Tap does', submenu: withLink(tapItems, 'tricks') },
      { label: 'Tricks', submenu: withLink(trickItems, 'tricks') },
      { label: 'Stress relief', submenu: withLink(reliefItems, 'relief') },
      { label: 'Sounds', submenu: withLink(soundItems, 'sounds') },
      { label: 'Size', submenu: withLink(sizeItems, 'behaviour') },
      { label: 'Speed', submenu: withLink(speedItems, 'behaviour') },
      { label: 'Quality', submenu: withLink(qualityItems, 'behaviour') },
      { label: 'Behaviour', submenu: withLink(behaviourItems, 'behaviour') },
      { label: quietOn ? 'Quiet  ●' : 'Quiet', submenu: withLink(quietItems, 'behaviour') },
      { label: 'Feed', submenu: withLink(foodItems, 'feeding') },
      { label: agentLines.length ? `Agents  (${agentLines.length})` : 'Agents', submenu: withLink(agentItems, 'agents') },
      { label: 'Watch', submenu: withLink(watchItems, 'privacy') },
      { label: 'Brain', submenu: withLink(brainItems, 'brain') },
      { label: 'Voice', submenu: withLink(voiceItems, 'chat') },
      { type: 'separator' },
      { label: `Talk to ${petName}…`, click: () => this.deps.pet.handleGesture({ type: 'chatOpen', x: 0, y: 0 }) },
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

    this.menu = Menu.buildFromTemplate(template);
    if (!this.popoverClicks) this.tray.setContextMenu(this.menu);
  }

  private brainStatusLabel(s: Settings, statuses: ProviderStatus[]): string {
    if (!s.smartReplies) return 'Smart replies: off';
    const order = ['claude', 'codex', 'gemini', 'ollama'];
    const chosen = s.brainProvider === 'auto' ? order.find((id) => statuses.find((x) => x.id === id)?.available) : s.brainProvider;
    if (!chosen || chosen === 'local') return 'Smart replies: local lines only';
    const st = statuses.find((x) => x.id === chosen);
    return st?.available ? `Smart replies: on (${PROVIDER_LABELS[chosen]})` : `Smart replies: unavailable: ${st?.detail ?? 'not found'}`;
  }

  private laneLabel(): string {
    const st = this.deps.brainStatusLine();
    const base = st.state === 'thinking' ? 'Thinking…' : st.state === 'refilling' ? 'Refilling tap lines…' : `Tap-line refills today: ${st.batchesToday}/20`;
    return st.paused ? `${base} (paused until rescan)` : st.lastError ? `${base} · last error: ${st.lastError.slice(0, 40)}` : base;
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
      icon: nativeImage.createFromPath(path.join(this.deps.iconsDir, 'icon.png')),
      title: 'About Perch',
      message: `Perch ${app.getVersion()}`,
      detail: [
        'A small 3D pet that lives on top of your desktop.',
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
