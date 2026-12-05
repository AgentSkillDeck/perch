/**
 * Banjo's own voice (sfx.ts roo-click, roo-chuff, roo-huff, roo-joey and the foot thump) and the default voice set
 * for pets with no species sounds (gallery and imported Codex pets). These drive the real PetController sound path
 * (playSoundOf → playSfxId → overlay:sfx) on a bare instance, so they check the id each event actually sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PetController } from '../src/main/pet-controller.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';
import {
  BEHAVIOUR_SFX, CLIP_FOR, DEFAULT_PACK_VOICE, JOEY_PEEK_DELAY_MS, JOEY_SQUEAK, JOEY_SQUEAK_GAP_MS, PETTING_LOOP, REACTION_SFX,
  ROUGH_LANDING_IMPACT, SPECIES_CALL, defaultPackSfx, joeySqueakOk, synthVoiceKind,
} from '../src/shared/sound-map.js';
import { getSpecies } from '../src/shared/species/index.js';

type Sent = string[];
interface Fake {
  sent: Sent;
  settings: { sounds: boolean; dndUntil: number | null; quietHours: { enabled: boolean; start: string; end: string }; reducedMotion: string; streamerMode: boolean };
  pc: Record<string, (...a: unknown[]) => unknown>;
}

/** A PetController with only what the sound path needs: settings, the pack, and an overlay that records sounds. */
function controller(manifest: Record<string, unknown>): Fake {
  const sent: Sent = [];
  const settings = { sounds: true, dndUntil: null as number | null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, reducedMotion: 'off', streamerMode: false };
  const pc = Object.create(PetController.prototype) as Record<string, unknown>;
  Object.assign(pc, {
    store: { get: () => settings },
    pack: { manifest },
    overlays: { sendToPetDisplay: (_d: number, ch: string, msg: string) => ch === 'overlay:sfx' && sent.push(msg) },
    hh: null,
    shy: null,
    guest: null,
    state: { displayId: 1, mode: 'idle', behaviour: null },
    lastSfxAt: 0,
    lastJoeyAt: -Infinity,
    queuedVocal: null,
    act: () => undefined,
    sendTrick: () => undefined,
  });
  return { sent, settings, pc: pc as Fake['pc'] };
}

const roo = () => controller({ type: 'procedural', model: 'kangaroo', id: 'kangaroo' });
/** Comet the reindeer, as the gallery pack's pet.json has it */
const comet = () => controller({ type: 'gltf', id: 'reindeer', name: 'Comet', voice: 'jingle' });
/** an imported Codex pet: no voice at all */
const codex = () => controller({ type: 'sprite', id: 'codex-blob', name: 'Blob' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-05T12:00:00'));
});
afterEach(() => vi.useRealTimers());

/** Play one reaction's sound and let its delay run; returns what reached the overlay. */
function soundOf(f: Fake, key: string): string[] {
  f.sent.length = 0;
  f.pc.playSoundOf!(key, Date.now(), 0);
  vi.advanceTimersByTime(5000);
  return [...f.sent];
}

describe("Banjo's own sounds", () => {
  it('are real synth voices, and none of his events borrows a clip any more', () => {
    for (const id of ['roo-click', 'roo-chuff', 'roo-huff', 'roo-joey', 'thump']) expect(SFX_IDS).toContain(id);
    expect(CLIP_FOR.kangaroo).toBeUndefined();
    expect(PETTING_LOOP.kangaroo).toBeUndefined();
    expect(SPECIES_CALL.kangaroo).toBe('roo-click');
    for (const id of [...Object.values(REACTION_SFX.kangaroo!), ...Object.values(BEHAVIOUR_SFX.kangaroo!)]) {
      expect(SFX_IDS as readonly string[], id).toContain(id);
    }
  });

  it.each([
    ['tap', 'roo-click'], // affection: the soft cluck a mother gives her joey
    ['petting', 'roo-click'],
    ['recover', 'roo-click'],
    ['squishRelease', 'roo-click'],
    ['doubleTap', 'roo-chuff'], // the shadow-box: males chuff when sparring
    ['listen', 'roo-chuff'], // curious
    ['throwAir', 'roo-chuff'],
    ['bonk1', 'roo-chuff'],
    ['bonk2', 'thump'], // the alarm stomp
    ['bonk3', 'roo-huff'], // annoyed after many taps
    ['throwLand', 'thump'], // landings
  ])('%s plays %s', (key, id) => {
    expect(soundOf(roo(), key)).toEqual([id]);
  });

  it('a gentle landing is a boing and a foot thump; a rough throw ends with a huff', () => {
    const f = roo();
    f.pc.kangarooBoing!(Date.now(), false);
    vi.advanceTimersByTime(3000);
    expect(f.sent).toEqual(['boing', 'thump']);
    const g = roo();
    g.pc.kangarooBoing!(Date.now(), true);
    vi.advanceTimersByTime(3000);
    expect(g.sent).toEqual(['boing', 'thump', 'roo-huff']);
    expect(ROUGH_LANDING_IMPACT).toBe(700);
  });

  it('the rough-throw huff still plays under reduced motion (no bounce, just the huff)', () => {
    const f = roo();
    f.settings.reducedMotion = 'on';
    f.pc.kangarooBoing!(Date.now(), true);
    vi.advanceTimersByTime(3000);
    expect(f.sent).toEqual(['roo-huff']);
  });

  it('the pouch check clucks, standing tall chuffs, and the joey peeks a beat later', () => {
    expect(BEHAVIOUR_SFX.kangaroo).toMatchObject({ pouchPeek: 'roo-click', standTall: 'roo-chuff', shadowBox: 'roo-chuff' });
    const sp = getSpecies('kangaroo')!;
    for (const id of ['pouchPeek', 'standTall']) {
      const b = sp.behaviours.find((x) => x.id === id)!;
      expect(b.sound, id).toBeTruthy(); // without a sound the behaviour's own sfx never fires
      // the joey squeaks after mum's sound, never on top of it
      expect(JOEY_PEEK_DELAY_MS[id]!, id).toBeGreaterThan(b.sound!.at * b.durationMs[1] + 120);
    }
  });

  it('the faint is a huff, then the joey peeks out and squeaks', () => {
    const f = roo();
    f.pc.playReaction!('bonk5', Date.now());
    vi.advanceTimersByTime(5000);
    expect(f.sent).toEqual(['roo-huff', JOEY_SQUEAK]);
  });
});

describe('rate limits', () => {
  it('the joey squeaks at most once every 45 s', () => {
    expect(JOEY_SQUEAK_GAP_MS).toBe(45_000);
    expect(joeySqueakOk(-Infinity, 0)).toBe(true);
    expect(joeySqueakOk(1000, 1000 + 44_999)).toBe(false);
    expect(joeySqueakOk(1000, 1000 + 45_000)).toBe(true);
    const f = roo();
    f.pc.joeySqueak!(Date.now());
    vi.advanceTimersByTime(10_000);
    f.pc.joeySqueak!(Date.now());
    vi.advanceTimersByTime(30_000);
    f.pc.joeySqueak!(Date.now());
    expect(f.sent).toEqual([JOEY_SQUEAK]);
    vi.advanceTimersByTime(5_001);
    f.pc.joeySqueak!(Date.now());
    expect(f.sent).toEqual([JOEY_SQUEAK, JOEY_SQUEAK]);
  });

  it('two faints in a row squeak once', () => {
    const f = roo();
    f.pc.playReaction!('bonk5', Date.now());
    vi.advanceTimersByTime(5000);
    f.pc.playReaction!('bonk5', Date.now());
    vi.advanceTimersByTime(5000);
    expect(f.sent.filter((s) => s === JOEY_SQUEAK)).toHaveLength(1);
  });

  it('rapid taps never machine-gun: one cluck per 120 ms', () => {
    const f = roo();
    for (let i = 0; i < 10; i++) {
      f.pc.playSoundOf!('tap', Date.now(), 0);
      vi.advanceTimersByTime(20);
    }
    expect(f.sent).toEqual(['roo-click', 'roo-click']); // at 0 ms and 140 ms
  });

  it('Quiet mode, quiet hours and the Sounds switch mute Banjo like every other pet', () => {
    const off = roo();
    off.settings.sounds = false;
    expect(soundOf(off, 'tap')).toEqual([]);
    const dnd = roo();
    dnd.settings.dndUntil = Date.now() + 60_000;
    expect(soundOf(dnd, 'bonk3')).toEqual([]);
    dnd.pc.joeySqueak!(Date.now());
    dnd.pc.kangarooBoing!(Date.now(), true);
    vi.advanceTimersByTime(3000);
    expect(dnd.sent).toEqual([]);
    const night = roo();
    night.settings.quietHours = { enabled: true, start: '00:00', end: '23:59' };
    expect(soundOf(night, 'doubleTap')).toEqual([]);
  });

  it("Banjo's voices take turns in the household voice lane; the thump is a body sound", () => {
    for (const id of ['roo-click', 'roo-chuff', 'roo-huff', 'roo-joey', 'snort']) expect(synthVoiceKind(id)).toBe('vocal');
    for (const id of ['thump', 'boing', 'pop', 'jingle', 'thud', 'chime']) expect(synthVoiceKind(id)).toBe('sfx');
  });
});

describe('no pet is ever silent', () => {
  it("Comet the reindeer jingles on a tap, double tap, throw and squish release (the pet.json voice)", () => {
    for (const k of ['tap', 'doubleTap', 'throwAir', 'squishRelease']) expect(soundOf(comet(), k), k).toEqual(['jingle']);
  });

  it('Comet gets the default set for everything else: a chime when happy, a soft snort when annoyed, a thud on landing', () => {
    expect(soundOf(comet(), 'petting')).toEqual(['chime']);
    expect(soundOf(comet(), 'recover')).toEqual(['chime']);
    expect(soundOf(comet(), 'bonk3')).toEqual(['snort']);
    expect(soundOf(comet(), 'bonk4')).toEqual(['dizzy']);
    expect(soundOf(comet(), 'throwLand')).toEqual(['thud']);
  });

  it('an imported Codex pet with no voice pops on a tap, chimes when happy and thuds on landing', () => {
    expect(soundOf(codex(), 'tap')).toEqual(['pop']);
    expect(soundOf(codex(), 'doubleTap')).toEqual(['pop']);
    expect(soundOf(codex(), 'petting')).toEqual(['chime']);
    expect(soundOf(codex(), 'bonk2')).toEqual(['snort']);
    expect(soundOf(codex(), 'throwLand')).toEqual(['thud']);
    expect(soundOf(codex(), 'think')).toEqual([]); // a quiet moment stays quiet
  });

  it('a pack pet answers bonks and landings through playReaction too (it has no species reactions)', () => {
    const f = codex();
    f.pc.playReaction!('bonk3', Date.now());
    vi.advanceTimersByTime(300);
    f.pc.playReaction!('throwLand', Date.now());
    vi.advanceTimersByTime(1000);
    expect(f.sent).toEqual(['snort', 'thud']);
  });

  it('every default is a synth voice, and built-in pets never get the default set', () => {
    for (const id of Object.values(DEFAULT_PACK_VOICE)) expect(SFX_IDS as readonly string[], id).toContain(id);
    expect(defaultPackSfx('tap')).toBe('pop');
    expect(defaultPackSfx('squish')).toBe(null);
    const cat = controller({ type: 'procedural', model: 'cat', id: 'cat' });
    const [meow] = soundOf(cat, 'tap');
    expect(meow).toMatch(/^clip:cat\/meow/);
    expect(soundOf(cat, 'think')).toEqual([]);
  });
});
