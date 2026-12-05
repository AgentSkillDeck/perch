/**
 * "When I touch, why is there no pet sound?" Sounds were off by default and several recorded clips had no trigger
 * (the cat's tap played a purr loop; its meows were never used).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BEHAVIOUR_SFX, CLIP_FOR, INTENTIONALLY_UNUSED, MIN_SFX_GAP_MS, OFFENDED_SFX, PETTING_LOOP, REACTION_SFX, TOUCH_KEYS, TOY_CLIPS,
  clipFor, clipVoiceKind, mappedClips, mutedHint, reactionSfxFor, sfxGapOk, sfxIdFor, treatClipFor, triggerableSfx,
} from '../src/shared/sound-map.js';
import { IPC_READONLY_KEYS, SETTINGS_VERSION, defaultSettings, migrate, pickIpcWritable, sanitizeSettings, volumeGain } from '../src/shared/settings.js';
import { getSpecies } from '../src/shared/species/index.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';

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

  it('the reaction, offended and behaviour tables only name sfx ids that have clips (or a synth voice)', () => {
    // a synth-voiced species (the kangaroo: sfx.ts roo-*) may name a synth id with no clip; nothing may be silent
    const playable = (species: string, id: string) => !!CLIP_FOR[species]?.[id] || (SFX_IDS as readonly string[]).includes(id);
    for (const [species, table] of [...Object.entries(REACTION_SFX), ...Object.entries(BEHAVIOUR_SFX)]) {
      for (const id of Object.values(table)) expect(playable(species, id as string), `${species}/${id}`).toBe(true);
    }
    for (const [species, id] of Object.entries(OFFENDED_SFX)) expect(playable(species, id), `${species}/${id}`).toBe(true);
  });

  it('every mapped clip has both encoded files on disk', () => {
    const dir = path.join(__dirname, '..', 'resources', 'sounds');
    for (const c of mappedClips()) {
      const [g, id] = c.split('/');
      for (const f of manifest[g!]![id!]!.files) expect(existsSync(path.join(dir, f)), f).toBe(true);
    }
  });
});

describe('every touch has a real, species-true sound', () => {
  /** The recorded clips a touch plays (the petting loop when there is one), or [] for synth / silence. */
  const touchClips = (species: string, key: (typeof TOUCH_KEYS)[number]): string[] => {
    if (key === 'petting' && PETTING_LOOP[species]) return [PETTING_LOOP[species]!];
    const sfx = reactionSfxFor(species, key, getSpecies(species)?.reactions[key]?.sound?.id);
    return sfx ? (CLIP_FOR[species]?.[sfx] ?? []) : [];
  };
  const known = new Set(manifestClips);

  it('every species × touch resolves to a recorded clip in the manifest: no synth, no silence', () => {
    for (const s of SPECIES) {
      for (const key of TOUCH_KEYS) {
        const clips = touchClips(s, key);
        expect(clips.length, `${s} ${key}`).toBeGreaterThan(0);
        for (const c of clips) expect(known.has(c), `${s} ${key} → ${c}`).toBe(true);
      }
    }
  });

  it('every species has a reaction entry for every touch (playReaction needs one, or the touch is silent)', () => {
    for (const s of SPECIES) for (const key of TOUCH_KEYS) expect(getSpecies(s)?.reactions[key], `${s} ${key}`).toBeTruthy();
  });

  it('a double tap sounds different from a tap', () => {
    for (const s of SPECIES) expect(touchClips(s, 'doubleTap').sort(), s).not.toEqual(touchClips(s, 'tap').sort());
  });

  it('the bonk ladder escalates with a different sound at every level', () => {
    for (const s of SPECIES) {
      const ladder = (['bonk1', 'bonk2', 'bonk3', 'bonk4', 'bonk5'] as const).map((k) => touchClips(s, k).sort().join(','));
      expect(new Set(ladder).size, `${s}: ${ladder.join(' | ')}`).toBe(5);
    }
  });

  it('petting is a loop for every species, and the loop clips are marked as loops', () => {
    for (const s of SPECIES) {
      const loop = PETTING_LOOP[s];
      expect(loop, s).toBeTruthy();
      const [g, id] = loop!.split('/');
      expect(manifest[g!]![id!]!.loop, loop).toBe(true);
    }
  });

  it('landings fit the body: thump for fur, splat for slime and frog, flap for birds and the dragon', () => {
    const land = (s: string) => touchClips(s, 'throwLand');
    for (const s of ['cat', 'dog', 'bunny', 'hamster', 'guineapig']) expect(land(s), s).toEqual(['land/thump1', 'land/thump2']);
    for (const s of ['slime', 'frog']) expect(land(s), s).toEqual(['land/splat1', 'land/splat2']);
    for (const s of ['duck', 'penguin', 'dragon']) expect(land(s), s).toEqual(['land/flap1', 'land/flap2']);
  });

  it('toy sounds exist, and body sounds overlap other pets as sfx while voices take turns', () => {
    for (const c of Object.values(TOY_CLIPS)) expect(known.has(c), c).toBe(true);
    expect(clipVoiceKind('land/thump1')).toBe('sfx');
    expect(clipVoiceKind('toys/bounce')).toBe('sfx');
    expect(clipVoiceKind('duck/squeak1')).toBe('sfx');
    expect(clipVoiceKind('cat/meow2')).toBe('vocal');
    expect(clipVoiceKind('dog/sigh')).toBe('vocal');
  });

  it('rapid taps never machine-gun: one-shots from a pet are at least 120 ms apart', () => {
    expect(MIN_SFX_GAP_MS).toBe(120);
    expect(sfxGapOk(1000, 1100)).toBe(false);
    expect(sfxGapOk(1000, 1120)).toBe(true);
    expect(sfxGapOk(0, 5)).toBe(false);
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

  it('the cat purrs only while petted, chirps on a double tap, protests, complains and hisses up the bonk ladder', () => {
    const cat = getSpecies('cat')!;
    expect(PETTING_LOOP.cat).toBe('cat/purr');
    for (const key of ['tap', 'doubleTap', 'squishRelease', 'recover', 'greet', 'bonk1', 'bonk2', 'bonk3', 'bonk5'] as const) {
      expect(reactionSfxFor('cat', key, cat.reactions[key].sound?.id), key).not.toBe('purr');
    }
    expect(CLIP_FOR.cat![reactionSfxFor('cat', 'doubleTap', cat.reactions.doubleTap.sound?.id)!]).toEqual(['cat/chirp']);
    expect(reactionSfxFor('cat', 'bonk5', cat.reactions.bonk5.sound?.id)).toBe('sigh');
    expect(reactionSfxFor('cat', 'bonk3', cat.reactions.bonk3.sound?.id)).toBe('hiss');
    expect(reactionSfxFor('cat', 'squish', cat.reactions.squish.sound?.id)).toBe('mrrp');
    expect(OFFENDED_SFX.cat).toBe('hiss');
  });

  it('the other species use their own clips', () => {
    expect(tapClips('bunny')).toEqual(['bunny/snuffle1', 'bunny/snuffle2']);
    expect(tapClips('hamster')).toEqual(['hamster/squeak1', 'hamster/squeak2', 'hamster/squeak3']);
    expect(reactionSfxFor('dog', 'bonk3', undefined)).toBe('whine');
    expect(reactionSfxFor('dog', 'bonk2', undefined)).toBe('grumble');
    expect(reactionSfxFor('dog', 'petting', undefined)).toBe('purr');
    expect(CLIP_FOR.dog!.purr).toEqual(['dog/happy_grunt']);
    expect(reactionSfxFor('duck', 'bonk3', 'squeak')).toBe('panic');
    expect(CLIP_FOR.duck!.squeaktoy).toEqual(['duck/squeak1', 'duck/squeak2']); // the rubber-duck squish, a real squeak toy
    expect(BEHAVIOUR_SFX.duck!.panicRun).toBe('panic');
    expect(reactionSfxFor('dragon', 'bonk2', undefined)).toBe('growl');
    expect(PETTING_LOOP.dragon).toBe('dragon/purr');
    expect(reactionSfxFor('frog', 'squish', undefined)).toBe('blrrp');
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
