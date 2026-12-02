/**
 * "When I touch, why is there no pet sound?" Sounds were off by default and several recorded clips had no trigger
 * (the cat's tap played a purr loop; its meows were never used).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BEHAVIOUR_SFX, CLIP_FOR, INTENTIONALLY_UNUSED, OFFENDED_SFX, PETTING_LOOP, REACTION_SFX,
  clipFor, mappedClips, mutedHint, reactionSfxFor, sfxIdFor, treatClipFor, triggerableSfx,
} from '../src/shared/sound-map.js';
import { IPC_READONLY_KEYS, SETTINGS_VERSION, defaultSettings, migrate, pickIpcWritable, sanitizeSettings, volumeGain } from '../src/shared/settings.js';
import { getSpecies } from '../src/shared/species/index.js';

type Manifest = Record<string, Record<string, { files: string[]; loop: boolean }>>;
const manifest = JSON.parse(readFileSync(path.join(__dirname, '..', 'resources', 'sounds', 'manifest.json'), 'utf8')) as Manifest;
const manifestClips = Object.entries(manifest).flatMap(([group, clips]) => Object.keys(clips).map((id) => `${group}/${id}`));
const SPECIES = ['cat', 'dog', 'duck', 'frog', 'dragon', 'penguin', 'slime', 'bunny', 'hamster', 'guineapig'];

describe('every recorded clip has a trigger', () => {
  it('no manifest clip is unmapped (unless listed as intentionally unused)', () => {
    const mapped = mappedClips();
    const unmapped = manifestClips.filter((c) => !mapped.has(c) && !INTENTIONALLY_UNUSED.has(c));
    expect(unmapped).toEqual([]);
  });

  it('every mapped or intentionally unused clip exists in the manifest', () => {
    const known = new Set(manifestClips);
    expect([...mappedClips()].filter((c) => !known.has(c))).toEqual([]);
    expect([...INTENTIONALLY_UNUSED].filter((c) => !known.has(c))).toEqual([]);
  });

  it('every sfx id with clips can be produced by some trigger for that species', () => {
    for (const [species, bySfx] of Object.entries(CLIP_FOR)) {
      const can = triggerableSfx(species);
      for (const id of Object.keys(bySfx)) expect(can.has(id), `${species}/${id}`).toBe(true);
    }
  });

  it('the reaction, offended and behaviour tables only name sfx ids that have clips', () => {
    for (const [species, table] of [...Object.entries(REACTION_SFX), ...Object.entries(BEHAVIOUR_SFX)]) {
      for (const id of Object.values(table)) expect(CLIP_FOR[species]?.[id as string], `${species}/${id}`).toBeTruthy();
    }
    for (const [species, id] of Object.entries(OFFENDED_SFX)) expect(CLIP_FOR[species]?.[id], `${species}/${id}`).toBeTruthy();
  });
});

describe('what a tap sounds like', () => {
  const tapClips = (species: string): string[] => {
    const generic = getSpecies(species)?.reactions.tap.sound?.id;
    const sfx = reactionSfxFor(species, 'tap', generic);
    expect(sfx, species).toBeTruthy();
    return CLIP_FOR[species]?.[sfx!] ?? [];
  };

  it('every species plays a recorded clip on tap', () => {
    for (const s of SPECIES) expect(tapClips(s).length, s).toBeGreaterThan(0);
  });

  it('the cat meows on tap (one of three, at random) and never purrs', () => {
    expect(tapClips('cat').sort()).toEqual(['cat/meow2', 'cat/meow3']);
    expect(clipFor('cat', 'meow', () => 0)).toBe('cat/meow2');
    expect(clipFor('cat', 'meow', () => 0.99)).toBe('cat/meow3');
    expect(sfxIdFor('cat', 'call')).toBe('meow');
  });

  it('the cat purrs only while petted, chirps on a double tap, hisses when bonked or offended', () => {
    const cat = getSpecies('cat')!;
    expect(PETTING_LOOP.cat).toBe('cat/purr');
    for (const key of ['tap', 'doubleTap', 'squishRelease', 'recover', 'greet', 'bonk1', 'bonk2', 'bonk3', 'bonk5'] as const) {
      expect(reactionSfxFor('cat', key, cat.reactions[key].sound?.id), key).not.toBe('purr');
    }
    expect(CLIP_FOR.cat![reactionSfxFor('cat', 'doubleTap', cat.reactions.doubleTap.sound?.id)!]).toEqual(['cat/chirp']);
    expect(reactionSfxFor('cat', 'bonk5', cat.reactions.bonk5.sound?.id)).toBe('hiss');
    expect(reactionSfxFor('cat', 'bonk2', cat.reactions.bonk2.sound?.id)).toBe('hiss');
    expect(OFFENDED_SFX.cat).toBe('hiss');
  });

  it('the other species use their own clips', () => {
    expect(tapClips('bunny')).toEqual(['bunny/snuffle1', 'bunny/snuffle2']);
    expect(tapClips('hamster')).toEqual(['hamster/squeak1', 'hamster/squeak2', 'hamster/squeak3']);
    expect(reactionSfxFor('dog', 'bonk2', undefined)).toBe('whine');
    expect(reactionSfxFor('dog', 'petting', undefined)).toBe('purr');
    expect(CLIP_FOR.dog!.purr).toEqual(['dog/happy_grunt']);
    expect(reactionSfxFor('duck', 'bonk5', 'squeak')).toBe('panic');
    expect(BEHAVIOUR_SFX.duck!.panicRun).toBe('panic');
    expect(reactionSfxFor('dragon', 'bonk3', undefined)).toBe('growl');
    expect(reactionSfxFor('frog', 'squish', undefined)).toBe('grunt');
    expect(reactionSfxFor('bunny', 'bonk2', 'boop')).toBe('thump');
    expect(PETTING_LOOP.bunny).toBe('bunny/tooth_purr');
    // guinea pig: tap / call wheeks, petting purrs (the bubbling purr, looped), bonk2 chatters its teeth, bonk3 rumbles,
    // happy moments get a short purr burst (no chut recording exists yet)
    expect(tapClips('guineapig')).toEqual(['guineapig/wheek1', 'guineapig/wheek2', 'guineapig/wheek3']);
    expect(sfxIdFor('guineapig', 'call')).toBe('wheek');
    expect(PETTING_LOOP.guineapig).toBe('guineapig/purr');
    const gp = getSpecies('guineapig')!;
    expect(reactionSfxFor('guineapig', 'bonk2', gp.reactions.bonk2.sound?.id)).toBe('chatter');
    expect(reactionSfxFor('guineapig', 'bonk3', gp.reactions.bonk3.sound?.id)).toBe('rumble');
    expect(reactionSfxFor('guineapig', 'doubleTap', gp.reactions.doubleTap.sound?.id)).toBe('chut');
    for (const k of ['squishRelease', 'recover'] as const) expect(reactionSfxFor('guineapig', k, gp.reactions[k].sound?.id), k).toBe('bubble');
    expect(sfxIdFor('guineapig', 'chirp')).toBe('chut'); // the popcorn / chut-walk behaviours
    expect(BEHAVIOUR_SFX.guineapig!.rumbleStrut).toBe('rumble');
    expect(OFFENDED_SFX.guineapig).toBe('chatter');
    const penguin = getSpecies('penguin')!;
    expect(CLIP_FOR.penguin![reactionSfxFor('penguin', 'doubleTap', penguin.reactions.doubleTap.sound?.id)!]).toEqual(['penguin/chirp']);
  });

  it('the cat laps milk; everyone else crunches', () => {
    expect(treatClipFor('cat')).toBe('treats/slurp');
    expect(['treats/crunch1', 'treats/crunch2']).toContain(treatClipFor('dog'));
  });
});

describe('sounds on by default (settings v6)', () => {
  it('fresh installs have sounds on at a gentle volume', () => {
    const s = defaultSettings();
    expect(SETTINGS_VERSION).toBeGreaterThanOrEqual(6);
    expect(s.sounds).toBe(true);
    expect(s.soundVolume).toBe(0.6);
    expect(s.soundsTouched).toBe(false);
    expect(s.soundHintShown).toBe(false);
  });

  it('v5 settings with the old default get sounds switched on once', () => {
    const s = migrate({ version: 5, petId: 'dog', sounds: false });
    expect(s.sounds).toBe(true);
    expect(s.soundVolume).toBe(0.6);
    expect(s.petId).toBe('dog');
    expect(s.version).toBe(SETTINGS_VERSION);
  });

  it('an explicit choice recorded by soundsTouched survives migration, and v6 files are left alone', () => {
    expect(migrate({ version: 5, sounds: false, soundsTouched: true }).sounds).toBe(false);
    expect(migrate({ version: 6, sounds: false, soundsTouched: true }).sounds).toBe(false);
    expect(migrate({ version: 6, sounds: false }).sounds).toBe(false);
    expect(migrate({ version: 2 }).sounds).toBe(true);
  });

  it('the volume is clamped to 0..1 and the bookkeeping flags are not renderer-writable', () => {
    expect(sanitizeSettings({ soundVolume: 7 }).soundVolume).toBe(1);
    expect(sanitizeSettings({ soundVolume: -1 }).soundVolume).toBe(0);
    expect(sanitizeSettings({ soundVolume: 'loud' }).soundVolume).toBe(0.6);
    expect(IPC_READONLY_KEYS).toContain('soundsTouched');
    expect(pickIpcWritable({ soundsTouched: true, soundHintShown: true, soundVolume: 0.5, sounds: false })).toEqual({ soundVolume: 0.5, sounds: false });
  });

  it('the default volume plays at the mastered level', () => {
    expect(volumeGain(0.6)).toBeCloseTo(1);
    expect(volumeGain(0.3)).toBeCloseTo(0.5);
    expect(volumeGain(1)).toBeCloseTo(1 / 0.6);
    expect(volumeGain(0)).toBe(0);
  });
});

describe('the one-time muted hint', () => {
  const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m).getTime();
  const qh = { enabled: true, start: '22:00', end: '08:00' };
  it('names quiet hours and when they end', () => {
    expect(mutedHint({ quietHours: qh, dndUntil: null }, at(23))).toBe('shh, quiet hours 🤫 (sounds are muted until 08:00)');
    expect(mutedHint({ quietHours: qh, dndUntil: null }, at(7, 59))).toContain('08:00');
  });
  it('names Quiet mode and when it ends', () => {
    expect(mutedHint({ quietHours: qh, dndUntil: at(14, 30) }, at(14))).toBe('shh, quiet time 🤫 (sounds are muted until 14:30)');
  });
  it('says nothing when sounds are not muted', () => {
    expect(mutedHint({ quietHours: qh, dndUntil: null }, at(12))).toBeNull();
    expect(mutedHint({ quietHours: { ...qh, enabled: false }, dndUntil: at(9) }, at(12))).toBeNull();
  });
});
