import { promises as fs, existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { defaultSettings, parseSettingsFile, sanitizeSettings, type Settings } from '../shared/settings.js';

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
      try {
        this.settings = parseSettingsFile(readFileSync(file, 'utf8'));
      } catch (err) {
        console.error('[perch] could not read settings, using defaults:', err);
      }
    }
  }

  get(): Settings {
    return this.settings;
  }

  update(partial: Partial<Settings>): Settings {
    const next = sanitizeSettings({ ...this.settings, ...partial }, this.settings);
    const changed = (Object.keys(next) as (keyof Settings)[]).filter(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(this.settings[k]),
    );
    if (changed.length === 0) return this.settings;
    this.settings = next;
    this.scheduleSave();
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
