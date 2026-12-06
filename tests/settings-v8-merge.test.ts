import { describe, expect, it } from 'vitest';
import { defaultSettings, migrate, SETTINGS_VERSION } from '../src/shared/settings.js';
import { DEFAULT_MENU_SECTIONS } from '../src/shared/menu-sections.js';

// The integrated chain: menu-den's v6→v7 (menuSections, custom petColors, savedColors), then autoupdate's v7→v8.
describe('settings v6 → v7 → v8 (menu-den + autoupdate)', () => {
  it('is at the current version', () => {
    expect(SETTINGS_VERSION).toBe(11);
    expect(defaultSettings().version).toBe(11);
  });

  it('a v6 file gets the popover sections, empty saved colours and the updater defaults', () => {
    const s = migrate({ version: 6, petId: 'dog', sounds: false, soundsTouched: true, soundVolume: 0.3, petColors: { dog: 'brown' } });
    expect(s.version).toBe(11);
    expect(s.petId).toBe('dog');
    expect(s.sounds).toBe(false);
    expect(s.soundVolume).toBe(0.3);
    expect(s.menuSections).toEqual([...DEFAULT_MENU_SECTIONS]);
    expect(s.savedColors).toEqual({});
    expect(s.petColors.dog).toBe('brown');
    expect(s.updateChannel).toBe('stable');
    expect(s.autoCheckUpdates).toBe(true);
    expect(s.autoDownloadUpdates).toBe(true);
    expect(s.updateNotify).toBe(false);
    expect(s.updateBubbleShownFor).toBeNull();
  });

  it('a v7 file keeps its sections and custom colours and gains the updater defaults', () => {
    const custom = { custom: { body: '#336699' } };
    const s = migrate({
      version: 7,
      petId: 'cat',
      menuSections: ['play', 'agents'],
      petColors: { cat: custom },
      savedColors: { cat: [{ body: '#112233' }] },
    });
    expect(s.version).toBe(11);
    expect(s.menuSections).toEqual(['play']);
    expect(s.petColors.cat).toEqual(custom);
    expect(s.savedColors.cat).toEqual([{ body: '#112233' }]);
    expect(s.updateChannel).toBe('stable');
    expect(s.autoCheckUpdates).toBe(true);
    expect(s.updateBubbleShownFor).toBeNull();
  });

  it('a v7 file with an empty section choice stays empty', () => {
    expect(migrate({ version: 7, menuSections: [] }).menuSections).toEqual([]);
  });

  it('a v8 file round-trips', () => {
    const d = { ...defaultSettings(), menuSections: ['pet'], updateChannel: 'stable' as const, updateBubbleShownFor: '0.1.1' };
    expect(migrate(d)).toEqual(d);
  });
});

describe('popover update banner', () => {
  it('the banner slice (MenuState.update) shows a ready update and hides after Later', async () => {
    const { menuUpdateFrom } = await import('../src/shared/updates.js');
    const ready = menuUpdateFrom(
      { status: 'ready', mode: 'auto', availableVersion: '0.1.1', releaseNotes: 'x', releaseUrl: null, currentVersion: '0.1.0', channel: 'beta', disabledReason: null, progress: null, error: null, lastCheckedAt: null, message: '' },
      null,
    );
    expect(ready).toEqual({ version: '0.1.1', notes: 'x', ready: true });
    const st = { status: 'ready', mode: 'auto', availableVersion: '0.1.1', releaseNotes: 'x', releaseUrl: null, currentVersion: '0.1.0', channel: 'beta', disabledReason: null, progress: null, error: null, lastCheckedAt: null, message: '' } as const;
    expect(menuUpdateFrom(st, '0.1.1')).toBeUndefined();
  });
});
