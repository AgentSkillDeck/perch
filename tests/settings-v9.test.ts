import { describe, expect, it } from 'vitest';
import { migrate, defaultSettings, SETTINGS_VERSION } from '../src/shared/settings.js';

describe('settings v9: no Coding agents section in the popover by default', () => {
  it('defaults leave it out', () => {
    expect(defaultSettings().menuSections).not.toContain('agents');
  });
  it('v8 choices lose it once, the rest stay', () => {
    const s = migrate({ ...defaultSettings(), version: 8, menuSections: ['play', 'pet', 'agents', 'privacy'] });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.menuSections).toEqual(['play', 'pet', 'privacy']);
  });
  it('a v9 user can turn it back on', () => {
    const s = migrate({ ...defaultSettings(), version: 9, menuSections: ['play', 'agents'] });
    expect(s.menuSections).toEqual(['play', 'agents']);
  });
});
