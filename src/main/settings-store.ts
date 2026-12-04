import { promises as fs, existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { defaultSettings, legacyToLead, onlyPositionsChanged, parseSettingsFile, sanitizeSettings, SETTINGS_VERSION, type Settings } from '../shared/settings.js';

/** `settings.json.bad-<ts>` for unparsable text, `.newer-<ts>` for a file written by a newer Perch, else null. */
export function backupNameFor(text: string, file: string, now = Date.now()): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return `${file}.bad-${now}`;
  }
  const v = typeof parsed === 'object' && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
  if (typeof v === 'number' && v > SETTINGS_VERSION) return `${file}.newer-${now}`;
  return null;
}

export type SettingsListener = (settings: Settings, changedKeys: (keyof Settings)[]) => void;

/**
 * JSON settings file with atomic writes. Loads synchronously once at startup,
 * saves debounced. `update()` runs every change through sanitizeSettings.
 */
export class SettingsStore {
  private settings: Settings;
  private listeners = new Set<SettingsListener>();
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {
    this.settings = defaultSettings();
    if (existsSync(file)) {
      let text = '';
      try {
        text = readFileSync(file, 'utf8');
      } catch (err) {
        console.error('[perch] could not read settings, using defaults:', err);
        return;
      }
      // a corrupt file or one from a newer Perch is kept next to the new one instead of being overwritten (review L15)
      const backup = backupNameFor(text, file);
      if (backup) {
        try {
          renameSync(file, backup);
          console.warn(`[perch] settings kept as ${path.basename(backup)}; starting from defaults`);
        } catch (err) {
          console.error('[perch] could not back up settings:', err);
        }
      }
      this.settings = parseSettingsFile(text);
    }
  }

  get(): Settings {
    return this.settings;
  }

  update(partial: Partial<Settings>): Settings {
    // switching Sounds on or off is an explicit choice: record it so no later default change overrides it
    if (partial.sounds !== undefined && partial.sounds !== this.settings.sounds) partial = { ...partial, soundsTouched: true };
    // picking an update channel is an explicit choice too: a later default change leaves it alone
    if (partial.updateChannel !== undefined && partial.updateChannel !== this.settings.updateChannel) partial = { ...partial, updateChannelTouched: true };
    // a legacy single-pet write (petId, petColors, petNames, petPosition) reaches the lead pet (pets[0])
    const next = legacyToLead(this.settings, partial, sanitizeSettings({ ...this.settings, ...partial }, this.settings));
    const changed = (Object.keys(next) as (keyof Settings)[]).filter(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(this.settings[k]),
    );
    if (changed.length === 0) return this.settings;
    this.scheduleSave();
    // the pet's resting position changes every few seconds: it is saved, but no tray rebuild or settings-page
    // push follows it (review L5)
    const quiet = changed.every((k) => k === 'petPosition' || (k === 'pets' && onlyPositionsChanged(this.settings.pets, next.pets)));
    this.settings = next;
    if (quiet) return next;
    for (const l of this.listeners) l(next, changed);
    return next;
  }

  onChange(l: SettingsListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), 400);
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
      await fs.rename(tmp, this.file);
    } catch (err) {
      console.error('[perch] could not save settings:', err);
    }
  }

  flushSync(): void {
    // Best effort on quit.
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
      renameSync(tmp, this.file);
    } catch (err) {
      console.error('[perch] could not save settings:', err);
    }
  }
}
