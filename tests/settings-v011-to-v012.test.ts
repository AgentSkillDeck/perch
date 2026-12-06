import { describe, expect, it } from 'vitest';
import { defaultSettings, migrate, SETTINGS_VERSION } from '../src/shared/settings.js';
import { FOUND_ACCESSORIES, PITY_FINDS } from '../src/shared/wardrobe.js';

/**
 * v0.1.2 integrates two save changes: update-check's numbered v9 → v10 step (the stable channel, updateChannelTouched)
 * and album-012's shape-keyed wardrobe migration (no version bump: a wardrobe without album fields is rebuilt in
 * sanitizeWardrobe). A v0.1.1 file (version 9) must go through both in one load.
 */
function v011File(channel: 'beta' | 'stable', found: string[], activeDays: number): Record<string, unknown> {
  const d = JSON.parse(JSON.stringify(defaultSettings())) as Record<string, unknown>;
  delete d.updateChannelTouched; // v0.1.1 never wrote it
  return {
    ...d,
    version: 9,
    updateChannel: channel,
    // the v0.1.1 wardrobe shape: no lastFindDay, lastGiftDay or sinceRare
    wardrobe: { found, activeDays, lastActiveDay: '2026-12-01', supporter: false },
  };
}

describe('a v0.1.1 settings file migrates through both v0.1.2 changes at once', () => {
  const OLD13 = FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id);

  it('there was exactly one version bump in v0.1.2: 9 → 10 (v11 came later, for the phrase rate)', () => {
    expect(SETTINGS_VERSION).toBe(11);
  });

  it('default beta stays beta (untouched), and all 13 finds are kept with the album schedule rebuilt', () => {
    const s = migrate(v011File('beta', OLD13, 60));
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s).toMatchObject({ updateChannel: 'beta', updateChannelTouched: false });
    expect(s.wardrobe.found).toEqual(OLD13);
    expect(s.wardrobe.lastFindDay).toBe(37); // the 13th came on day 1 + 12 × 3
    expect(s.wardrobe.lastGiftDay).toBe(37);
    expect(s.wardrobe.sinceRare).toBe(0);
  });

  it('a picked stable is marked touched, and a part-way wardrobe keeps its schedule and pity count', () => {
    const s = migrate(v011File('stable', OLD13.slice(0, 5), 14));
    expect(s).toMatchObject({ version: SETTINGS_VERSION, updateChannel: 'stable', updateChannelTouched: true });
    expect(s.wardrobe.found).toEqual(OLD13.slice(0, 5));
    expect(s.wardrobe.lastFindDay).toBe(13);
    expect(s.wardrobe.sinceRare).toBe(PITY_FINDS - 1);
  });

  it('the migrated file is stable on reload (both migrations are idempotent)', () => {
    const once = migrate(v011File('beta', OLD13.slice(0, 7), 25));
    expect(migrate(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});
