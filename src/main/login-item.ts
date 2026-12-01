import { app } from 'electron';
import { promises as fs, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Launch at login.
 * - macOS / Windows: app.setLoginItemSettings.
 * - Linux: an XDG autostart entry in ~/.config/autostart/perch.desktop.
 *   For AppImage builds Exec points at $APPIMAGE (the mount path is temporary).
 */

function autostartFile(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'autostart', 'perch.desktop');
}

export function launchAtLoginSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux';
}

export function isLaunchAtLoginEnabled(): boolean {
  if (process.platform === 'linux') return existsSync(autostartFile());
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

function quoteExec(p: string): string {
  // Desktop-entry Exec quoting (spec: backslash, quote, dollar and backtick are escaped inside the quotes, and a
  // literal % is doubled so it is not read as a field code) (review N3)
  return `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`').replace(/%/g, '%%')}"`;
}

export async function setLaunchAtLogin(enabled: boolean): Promise<void> {
  if (process.platform === 'linux') {
    const file = autostartFile();
    if (!enabled) {
      await fs.rm(file, { force: true });
      return;
    }
    const exec = process.env.APPIMAGE || process.execPath;
    const content = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Perch',
      'Comment=A small animated pet that lives on top of your desktop.',
      `Exec=${quoteExec(exec)} --ozone-platform=x11`,
      'Icon=perch',
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      'StartupNotify=false',
      '',
    ].join('\n');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf8');
    return;
  }
  if (!app.isPackaged) {
    // In development the login item would point at the electron binary; skip.
    return;
  }
  app.setLoginItemSettings({ openAtLogin: enabled });
}
