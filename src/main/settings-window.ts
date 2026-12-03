import { app, BrowserWindow, Menu, screen } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_PANE, isSettingsPane, paneForDeepLink } from '../shared/settings-panes.js';

export const SETTINGS_DEFAULT_SIZE = { width: 860, height: 600 } as const;
export const SETTINGS_MIN_SIZE = { width: 720, height: 480 } as const;

/** Window size, position and the last pane, kept outside settings.json (it changes on every drag). */
interface WindowState {
  bounds?: { x: number; y: number; width: number; height: number };
  pane?: string;
}

let win: BrowserWindow | null = null;
let state: WindowState | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function stateFile(): string {
  return path.join(app.getPath('userData'), 'settings-window.json');
}

function loadState(): WindowState {
  if (state) return state;
  state = {};
  try {
    if (existsSync(stateFile())) {
      const raw = JSON.parse(readFileSync(stateFile(), 'utf8')) as WindowState;
      if (raw && typeof raw === 'object') {
        const b = raw.bounds;
        if (b && [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n))) state.bounds = { ...b };
        if (isSettingsPane(raw.pane)) state.pane = raw.pane;
      }
    }
  } catch {
    /* a bad file is simply ignored */
  }
  return state;
}

function saveState(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      mkdirSync(path.dirname(stateFile()), { recursive: true });
      const tmp = `${stateFile()}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(loadState()), 'utf8');
      renameSync(tmp, stateFile());
    } catch {
      /* best effort */
    }
  }, 300);
}

/** Pure: clamp saved bounds to a display, else null (the window then centres at the default size). */
export function usableBounds(
  saved: WindowState['bounds'] | undefined,
  displays: { x: number; y: number; width: number; height: number }[],
  min = SETTINGS_MIN_SIZE,
): WindowState['bounds'] | null {
  if (!saved) return null;
  const d = displays.find((a) => saved.x + 40 >= a.x && saved.x + 40 <= a.x + a.width && saved.y + 20 >= a.y && saved.y + 20 <= a.y + a.height);
  if (!d) return null;
  const width = Math.max(min.width, Math.min(saved.width, d.width));
  const height = Math.max(min.height, Math.min(saved.height, d.height));
  return { x: Math.min(saved.x, d.x + d.width - width), y: Math.min(saved.y, d.y + d.height - height), width, height };
}

/** The pane the window should open on: the requested one, else the last used, else the first. */
export function lastPane(): string {
  return loadState().pane ?? DEFAULT_PANE;
}

export function rememberPane(pane: string): void {
  if (!isSettingsPane(pane)) return;
  loadState().pane = pane;
  saveState();
}

/**
 * macOS: Perch is a menu-bar app (no Dock icon). While the Den is open it shows in the Dock and the app switcher,
 * as Keepwatch's dashboard does; closing the Den hides the Dock icon again.
 */
async function showInDock(): Promise<void> {
  if (process.platform !== 'darwin' || !app.dock) return;
  ensureAppMenu();
  try {
    await app.dock.show();
  } catch {
    /* best effort */
  }
}

/**
 * While the Den is open on macOS Perch is a regular app with a menu bar: give it a short one (App, Edit, Window) so
 * copy and paste work in the Den's text fields, instead of Electron's default menu (Reload, DevTools, Help links).
 */
let appMenuSet = false;
/** File › Open Pet Card… (src/main/friends.ts sets it) */
let openCard: (() => void) | null = null;
export function setOpenCardHandler(fn: () => void): void {
  openCard = fn;
}
function ensureAppMenu(): void {
  if (appMenuSet || process.platform !== 'darwin') return;
  appMenuSet = true;
  const file: Electron.MenuItemConstructorOptions = { label: 'File', submenu: [{ label: 'Open Pet Card…', accelerator: 'CmdOrCtrl+O', click: () => openCard?.() }, { type: 'separator' }, { role: 'close' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, file, { role: 'editMenu' }, { role: 'windowMenu' }]));
}

function hideFromDock(): void {
  if (process.platform === 'darwin') app.dock?.hide();
}

/**
 * Open the Den (the window that replaced Settings), on a pane: a deep link (src/shared/settings-panes.ts
 * paneForDeepLink), else the last used pane.
 */
export function openSettingsWindow(preloadPath: string, htmlPath: string, pane?: string): BrowserWindow {
  const target = paneForDeepLink(pane) ?? lastPane();
  if (win && !win.isDestroyed()) {
    const w = win;
    void showInDock().then(() => {
      if (w.isDestroyed()) return;
      w.show();
      w.focus();
      if (process.platform === 'darwin') app.focus({ steal: true });
    });
    win.webContents.send('settings:show-pane', target);
    rememberPane(target);
    return win;
  }
  const saved = usableBounds(loadState().bounds, screen.getAllDisplays().map((d) => d.workArea));
  win = new BrowserWindow({
    ...(saved ?? SETTINGS_DEFAULT_SIZE),
    minWidth: SETTINGS_MIN_SIZE.width,
    minHeight: SETTINGS_MIN_SIZE.height,
    title: 'Perch',
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 18 },
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  // navigation / window.open policy: src/main/web-security.ts (installed app-wide on web-contents-created)
  const w = win;
  const remember = () => {
    if (w.isDestroyed() || w.isMinimized() || w.isMaximized()) return;
    loadState().bounds = w.getBounds();
    saveState();
  };
  w.on('resize', remember);
  w.on('move', remember);
  w.once('ready-to-show', () => {
    void showInDock().then(() => {
      if (w.isDestroyed()) return;
      w.show();
      if (process.platform === 'darwin') app.focus({ steal: true });
    });
  });
  w.on('closed', () => {
    win = null;
    hideFromDock();
  });
  rememberPane(target);
  void w.loadFile(htmlPath);
  return w;
}

/** The Den is the Settings window under a new name; new code may use these. */
export const openDenWindow = openSettingsWindow;

export function settingsWindow(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}
