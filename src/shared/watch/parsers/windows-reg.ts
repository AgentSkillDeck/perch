/**
 * Parser for `reg query HKCU\...\CapabilityAccessManager\ConsentStore\<device> /s`.
 *
 * Each subkey is an app (packaged ids directly under the device key, classic
 * apps under NonPackaged with `#` for path separators). An app is active when
 * LastUsedTimeStart != 0 and LastUsedTimeStop == 0. Pure.
 */
import { dedupeUsers } from '../app-names.js';
import type { DeviceUser } from '../types.js';

export const CONSENT_STORE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore';
export type WinDevice = 'microphone' | 'webcam';

export function consentStoreKey(device: WinDevice): string {
  return `${CONSENT_STORE}\\${device}`;
}

/** Args for `reg`, as an array (no shell). */
export function regQueryArgs(device: WinDevice): string[] {
  return ['query', consentStoreKey(device), '/s'];
}

export interface RegAppEntry {
  /** key path below the device key, e.g. `Microsoft.WindowsCamera_8wekyb3d8bbwe` or `NonPackaged\C:#...#Zoom.exe` */
  key: string;
  start: bigint;
  stop: bigint;
}

function parseQword(v: string): bigint {
  const s = v.trim();
  try {
    if (/^0x[0-9a-f]+$/i.test(s)) return BigInt(s);
    if (/^\d+$/.test(s)) return BigInt(s);
  } catch {
    /* fall through */
  }
  return 0n;
}

/** Group a `reg query /s` dump into per-app entries. */
export function parseRegEntries(stdout: string, device: WinDevice): RegAppEntry[] {
  const lines = stdout.split(/\r?\n/);
  const entries: RegAppEntry[] = [];
  let cur: RegAppEntry | null = null;
  const marker = `\\consentstore\\${device}`;
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line) continue;
    if (/^HK[A-Z_]*\\/i.test(line) || /^HKEY_/i.test(line)) {
      const low = line.toLowerCase();
      const idx = low.indexOf(marker);
      if (idx < 0) {
        cur = null;
        continue;
      }
      const rest = line.slice(idx + marker.length);
      const key = rest.startsWith('\\') ? rest.slice(1) : rest;
      // The device key itself and the bare NonPackaged container are not apps.
      if (!key || key.toLowerCase() === 'nonpackaged') {
        cur = null;
        continue;
      }
      cur = { key, start: 0n, stop: 0n };
      entries.push(cur);
      continue;
    }
    if (!cur) continue;
    const m = /^\s+(\S+)\s+(REG_[A-Z_]+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].toLowerCase();
    if (name === 'lastusedtimestart') cur.start = parseQword(m[3]);
    else if (name === 'lastusedtimestop') cur.stop = parseQword(m[3]);
  }
  return entries;
}

/** App ids (key without the NonPackaged prefix) that are using the device right now. */
export function activeApps(entries: RegAppEntry[]): string[] {
  return entries.filter((e) => e.start !== 0n && e.stop === 0n).map((e) => e.key.replace(/^NonPackaged\\/i, ''));
}

export function parseRegActiveUsers(stdout: string, device: WinDevice): DeviceUser[] {
  return dedupeUsers(activeApps(parseRegEntries(stdout, device)));
}
