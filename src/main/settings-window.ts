import { app, BrowserWindow, shell } from 'electron';

let win: BrowserWindow | null = null;

export function openSettingsWindow(preloadPath: string, htmlPath: string): BrowserWindow {
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    if (process.platform === 'darwin') app.focus({ steal: true });
    return win;
  }
  win = new BrowserWindow({
    width: 780,
    height: 720,
    minWidth: 620,
    minHeight: 480,
    title: 'Perch Settings',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.once('ready-to-show', () => {
    win?.show();
    if (process.platform === 'darwin') app.focus({ steal: true });
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadFile(htmlPath);
  return win;
}

export function settingsWindow(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}
