/**
 * Species sounds 2: the sound registry. Every built-in pet has its own welcome-back sound, a voiced flavour behaviour
 * set, and enough distinct sounds; every clip is licensed and credited; the new clips are quiet, short, varied and
 * never borrowed from an ElevenLabs take.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANSWER_SFX, BEHAVIOUR_SFX, CLIP_FOR, PETTING_LOOP, REACTION_SFX, SPECIES_CALL, SYNTH_VOICED, WELCOME_SFX, clipVoiceKind, triggerableSfx,
  clipOwner,
} from '../src/shared/sound-map.js';
import { FLAVOUR } from '../src/shared/behaviour/flavour.js';
import { DEFAULT_JITTER, MAX_JITTER, SYNTH_JITTER, drawJitter, isJitter } from '../src/shared/sound-jitter.js';
import { SPECIES_IDS, requireSpecies } from '../src/shared/species/index.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';

type Entry = {
  files: string[]; durationMs: number; loop: boolean; source?: string; sourceUrl?: string; author?: string; licence?: string;
  note?: string; plays?: string; pack?: string; kind?: string; targetLufs?: number; lufs?: number; truePeakDb?: number; jitter?: unknown;
};
const DIR = path.join(__dirname, '..', 'resources', 'sounds');
const manifest = JSON.parse(readFileSync(path.join(DIR, 'manifest.json'), 'utf8')) as Record<string, Record<string, Entry>>;
const credits = readFileSync(path.join(DIR, 'CREDITS.md'), 'utf8');
const entries = Object.entries(manifest).flatMap(([g, clips]) => Object.entries(clips).map(([id, e]) => [`${g}/${id}`, e] as const));
const pack2 = entries.filter(([, e]) => e.pack === 'species-sounds-2');

/** The eleven built-in pets this pack covers (Echo the lyrebird brought its own voice in #24). */
const PETS = ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo'];

/** A sound id a species can actually play: one of its own clips, or (for the synth-voiced pets) a synth voice. */
const playable = (species: string, id: string) => !!CLIP_FOR[species]?.[id]?.length || (SFX_IDS as readonly string[]).includes(id);

/** Flavour behaviours that are silent on purpose (a frog wiping its eyes makes no sound). */
const SILENT_FLAVOUR = new Set(['frog/eyeWipe', 'guineapig/furShake']);

describe('sound registry: every pet has every required sound', () => {
  it('covers every built-in species', () => {
    for (const s of PETS) expect(SPECIES_IDS).toContain(s);
  });

  it('every built-in pet (lyrebird included) has its own welcome-back sound, and it plays', () => {
    for (const s of SPECIES_IDS) {
      const id = WELCOME_SFX[s];
      expect(id, s).toBeTruthy();
      expect(playable(s, id!), `${s} → ${id}`).toBe(true);
    }
  });

  it('every pet has 4 to 6 flavour behaviours, each defined in its species file and each with its own sound', () => {
    for (const s of PETS) {
      const ids = FLAVOUR[s] ?? [];
      expect(ids.length, s).toBeGreaterThanOrEqual(4);
      expect(ids.length, s).toBeLessThanOrEqual(6);
      const sp = requireSpecies(s);
      for (const id of ids) {
        const def = sp.behaviours.find((b) => b.id === id);
        expect(def, `${s}/${id}`).toBeTruthy();
        if (SILENT_FLAVOUR.has(`${s}/${id}`)) continue;
        // the behaviour has a sound slot (so the controller plays it) and a species sound for it
        expect(def!.sound, `${s}/${id} sound`).toBeTruthy();
        const sfx = BEHAVIOUR_SFX[s]?.[id];
        expect(sfx, `${s}/${id} BEHAVIOUR_SFX`).toBeTruthy();
        expect(playable(s, sfx!), `${s}/${id} → ${sfx}`).toBe(true);
      }
    }
  });

  it('flavour behaviours are rare: long cooldowns, and every rare or set-piece one spends the set-piece budget', () => {
    for (const s of PETS) {
      const sp = requireSpecies(s);
      for (const id of FLAVOUR[s] ?? []) {
        const def = sp.behaviours.find((b) => b.id === id)!;
        expect(def.cooldownMs, `${s}/${id}`).toBeGreaterThanOrEqual(15 * 60_000);
        if (def.kind === 'rare' || def.kind === 'setPiece') expect(def.gates, `${s}/${id}`).toContain('setPiece');
      }
    }
  });

  it('every pet has at least 10 distinct sounds of its own', () => {
    for (const s of PETS) {
      const own = new Set<string>();
      for (const id of triggerableSfx(s)) if (playable(s, id) && (CLIP_FOR[s]?.[id] || SYNTH_VOICED.has(s))) own.add(id);
      if (SYNTH_VOICED.has(s)) {
        for (const id of [...Object.values(REACTION_SFX[s] ?? {}), ...Object.values(BEHAVIOUR_SFX[s] ?? {}), SPECIES_CALL[s]!]) own.add(id);
      }
      expect(own.size, `${s}: ${[...own].join(', ')}`).toBeGreaterThanOrEqual(10);
    }
  });

  it("each pet's voice is its own: no species-sounds-2 clip is listed under two species", () => {
    const owner = new Map<string, string>();
    for (const [s, bySfx] of Object.entries(CLIP_FOR)) {
      for (const list of Object.values(bySfx)) {
        for (const c of list) {
          if (manifest[c.split('/')[0]!]?.[c.split('/')[1]!]?.pack !== 'species-sounds-2') continue;
          // a breed with its own voice (CLIP_VOICE: the retriever, the doodle) speaks its base species' clips, re-voiced
          const own = clipOwner(s);
          if (owner.has(c)) expect(owner.get(c), c).toBe(own);
          owner.set(c, own);
          expect(c.startsWith(`${own}/`), `${s} lists ${c}`).toBe(true);
        }
      }
    }
  });

  it('call-and-answer sounds are the answering species’ own', () => {
    for (const [s, rule] of Object.entries(ANSWER_SFX)) expect(playable(s, rule.sfx), `${s} → ${rule.sfx}`).toBe(true);
  });

  it('the synth-voiced pets stay synth-only (no clip may shadow their voice)', () => {
    for (const s of SYNTH_VOICED) {
      expect(CLIP_FOR[s], s).toBeUndefined();
      expect(PETTING_LOOP[s], s).toBeUndefined();
    }
    for (const id of Object.keys(SYNTH_JITTER)) expect(SFX_IDS as readonly string[]).toContain(id);
  });
});

describe('licences are recorded for every clip', () => {
  it('every manifest clip has a licence, a source and an author', () => {
    for (const [key, e] of entries) {
      expect(e.licence?.trim(), `${key} licence`).toBeTruthy();
      expect(e.source?.trim(), `${key} source`).toBeTruthy();
      expect(e.author?.trim() || e.sourceUrl?.trim(), `${key} author`).toBeTruthy();
    }
  });

  it('every species-sounds-2 clip has a row in CREDITS.md with its licence', () => {
    for (const [key, e] of pack2) {
      const row = credits.split('\n').find((l) => l.startsWith(`| ${key} |`));
      expect(row, key).toBeTruthy();
      expect(row!.includes(e.licence!), `${key}: ${row}`).toBe(true);
    }
  });

  it('species-sounds-2 is synthesised (CC0) or derived from CC0 / public-domain clips only', () => {
    expect(pack2.length).toBeGreaterThanOrEqual(50);
    for (const [key, e] of pack2) {
      expect(e.licence, key).not.toMatch(/ElevenLabs/i);
      expect(e.licence, key).toMatch(/^(CC0 1\.0|Public domain)/);
      expect(['synth', 'derived'], key).toContain(e.kind);
      for (const f of e.files) expect(existsSync(path.join(DIR, f)), f).toBe(true);
    }
  });
});

describe('the new clips are gentle, short and varied', () => {
  it('quiet: mastered at or under their target loudness (never louder than the -16 LUFS touch sounds), peaks under 0 dBFS', () => {
    for (const [key, e] of pack2) {
      expect(e.targetLufs, key).toBeLessThanOrEqual(-19);
      expect(e.lufs!, key).toBeLessThanOrEqual(e.targetLufs! + 0.6);
      expect(e.lufs!, key).toBeGreaterThan(e.targetLufs! - 4);
      expect(e.truePeakDb!, key).toBeLessThanOrEqual(-0.3);
    }
  });

  it('short: one-shots under 1.6 s', () => {
    for (const [key, e] of pack2) {
      expect(e.loop, key).toBe(false);
      expect(e.durationMs, key).toBeLessThanOrEqual(1600);
      expect(e.durationMs, key).toBeGreaterThan(100);
    }
  });

  it('varied: every new clip has a jitter range within bounds; the busy ones come in two takes', () => {
    for (const [key, e] of pack2) {
      expect(isJitter(e.jitter), key).toBe(true);
      const j = e.jitter as { cents: number; ms: number };
      expect(j.cents, key).toBeGreaterThan(0);
      expect(j.cents, key).toBeLessThanOrEqual(MAX_JITTER.cents);
      expect(j.ms, key).toBeLessThanOrEqual(MAX_JITTER.ms);
    }
    for (const [s, id] of [['cat', 'chatter'], ['cat', 'trill'], ['dog', 'playpant'], ['frog', 'pouch'], ['hamster', 'nibble'], ['slime', 'blip']] as const) {
      expect(CLIP_FOR[s]![id]!.length, `${s}/${id}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('a jitter draw stays in range and actually varies', () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const d = drawJitter({ cents: 120, ms: 60 }, rng);
      expect(Math.abs(d.detune)).toBeLessThanOrEqual(1.2);
      expect(d.delayMs).toBeGreaterThanOrEqual(0);
      expect(d.delayMs).toBeLessThanOrEqual(60);
      seen.add(Math.round(d.detune * 100));
    }
    expect(seen.size).toBeGreaterThan(50);
    expect(drawJitter({ cents: 999, ms: 999 }, () => 1).delayMs).toBe(MAX_JITTER.ms);
    expect(drawJitter(DEFAULT_JITTER, () => 0.5).detune).toBe(0);
  });

  it('body sounds (paws, chewing, feathers, embers) may overlap another pet’s voice; calls take turns', () => {
    for (const c of ['cat/patter', 'duck/slap', 'hamster/nibble1', 'bunny/dig', 'dragon/crackle', 'penguin/slide']) expect(clipVoiceKind(c), c).toBe('sfx');
    for (const c of ['cat/trill1', 'dog/aroo', 'frog/pouch2', 'guineapig/wheekbout', 'penguin/ecstatic']) expect(clipVoiceKind(c), c).toBe('vocal');
  });
});
