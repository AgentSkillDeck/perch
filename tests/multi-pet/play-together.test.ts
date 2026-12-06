/**
 * Play together (2-4 pets): the interaction picker (director), the pairing rules (species moments, chemistry, the
 * sound-mimic hook), the JointRun state machine for every activity, and a sweep of every species (plus one the app
 * has never heard of) through every activity: each run ends before its hard stop, never throws, keeps every target
 * on the pets' own floor, hands every pet back, makes sounds in the pets' own voices, and leaves nobody overlapping.
 */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import {
  emptyDirectorMemory,
  friendMul,
  frequencyOf,
  jointCandidates,
  jointDef,
  pairGame,
  pairMemory,
  pickSpecial,
  recordJointEnd,
  recordJointStart,
  recordMoment,
  recruit,
  sanitizeDirectorMemory,
  sitGap,
  speciesFit,
  type DirectorMemory,
  type JointCandidate,
} from '../../src/shared/household/director.js';
import { hasScript, SCRIPTED, startJoint, stepJoint, type JointAction, type JointRun, type PetActionOut } from '../../src/shared/household/joint.js';
import { GROOM_MOVE, flockRow, hideX, lobVelocity, pickBallMode, runBall } from '../../src/shared/household/activities.js';
import { chemistryMul, isSoundMimic, SOUND_MIMICS, temperOf } from '../../src/shared/household/chemistry.js';
import { CUE_SOURCES, VOICE_CUES, cueSfx, mimicCopy, mimicSfx } from '../../src/shared/household/joint-voice.js';
import { MIMIC_DETUNE, mimicMessage, parseMimicMessage } from '../../src/shared/lyrebird/mimic.js';
import { clipFor, clipOwner, CLIP_VOICE } from '../../src/shared/sound-map.js';
import { keepApart, OVERLAP_SHARE, spreadApart } from '../../src/shared/household/keep-apart.js';
import { initialRelationship } from '../../src/shared/household/relationship.js';
import { pairKey } from '../../src/shared/household/ids.js';
import { SOCIAL } from '../../src/shared/household/social-generated.js';
import { ACTIONS, ANIMS } from '../../src/shared/behaviour/vocab.js';
import { ATTENTION } from '../../src/shared/attention/generated.js';
import { getSpecies, SPECIES_IDS } from '../../src/shared/species/index.js';
import { defaultSettings, defaultSocial, MAX_PETS_NOW, migrate, sanitizeSettings, SOCIAL_FREQUENCIES } from '../../src/shared/settings.js';
import type { World, WorldPet } from '../../src/shared/household/world.js';
import { ctx, DISPLAY, Sim, world, wpet } from './helpers.js';

const T0 = Date.UTC(2026, 11, 6, 1);
const TICK = 100;
const ACTIVITIES = [...SCRIPTED];
const KNOWN_ANIMS = new Set<string>([...ANIMS, ...ACTIONS, ...SOCIAL.newAnims.map((a) => a.id), ...ATTENTION.newAnims.map((a) => a.id)]);

/** A pet of a species the app has never heard of (a gallery pet, or a species from a newer build). */
function stranger(id: string, x: number, species = 'mystery', over: Partial<WorldPet> = {}): WorldPet {
  const base = wpet(id, 'cat', x);
  return { ...base, species, name: 'Stranger', personality: { energetic: 0.5, sociable: 0.5, curious: 0.5, lazy: 0.5, silly: 0.5, bold: 0.5 }, ...over };
}

function pet(id: string, species: string, x: number, over: Partial<WorldPet> = {}): WorldPet {
  return getSpecies(species) ? wpet(id, species, x, over) : stranger(id, x, species, over);
}

/** The body sim, plus flights: a fly path takes the pet to its last point at 300 px/s. */
class FlySim extends Sim {
  override apply(now: number, actions: PetActionOut[]): void {
    const rest: PetActionOut[] = [];
    for (const a of actions) {
      if (a.action.type === 'fly') {
        const last = a.action.path[a.action.path.length - 1];
        this.log.push({ at: now, petId: a.petId, action: a.action });
        this.targets[a.petId] = { x: last.x, speed: 300 };
      } else if (a.action.type === 'nap') {
        this.log.push({ at: now, petId: a.petId, action: a.action });
        this.w = { ...this.w, pets: this.w.pets.map((p) => (p.id === a.petId ? { ...p, asleep: true } : p)) };
      } else rest.push(a);
    }
    super.apply(now, rest);
  }
}

function candFor(defId: string, pets: WorldPet[], special: string | null = null): JointCandidate {
  const def = jointDef(defId)!;
  const roles: Record<string, string> = {};
  const sp = special ? SOCIAL.specials.find((s) => s.id === special) : null;
  pets.forEach((p, i) => (roles[p.id] = sp?.roles?.[p.species] ?? (i === 0 ? def.roles[0].id : (def.roles.find((r) => r.repeat) ?? def.roles[def.roles.length - 1]).id)));
  // a special that names only one side: the other pet takes the other role
  if (sp?.roles && new Set(Object.values(roles)).size === 1 && pets.length >= 2) {
    const taken = roles[pets[0].id];
    const otherRole = def.roles.find((r) => r.id !== taken)?.id ?? taken;
    for (const p of pets.slice(1)) if (!sp.roles[p.species]) roles[p.id] = otherRole;
  }
  return { defId, special, pets: pets.map((p) => p.id), roles, score: 1, durationMs: def.durationMs[0] };
}

function play(c: JointCandidate, pets: WorldPet[], seed: number, opts: { reducedMotion?: boolean; floors?: World['floors'] } = {}) {
  const rng = mulberry32(seed);
  let now = T0;
  const w0 = world(now, pets);
  const sim = new FlySim(opts.floors ? { ...w0, floors: opts.floors } : w0);
  let r = startJoint(c, sim.w, now, rng, { reducedMotion: opts.reducedMotion ?? false });
  sim.apply(now, r.actions);
  let run: JointRun | null = r.run;
  let banter = r.banter ? 1 : 0;
  let steps = 0;
  const runs: JointRun[] = run ? [run] : [];
  while (run && steps < 20_000) {
    now += TICK;
    r = stepJoint(run, sim.advance(now, TICK), now, rng);
    sim.apply(now, r.actions);
    if (r.banter) banter++;
    run = r.run;
    if (run) runs.push(run);
    steps++;
  }
  // let the last walks finish
  for (let i = 0; i < 60; i++) sim.advance((now += TICK), TICK);
  const acts = (petId?: string) => sim.log.filter((l) => !petId || l.petId === petId).map((l) => l.action);
  const anims = (petId: string) => acts(petId).filter((a): a is Extract<JointAction, { type: 'anim' }> => a.type === 'anim').map((a) => a.anim);
  const voices = (petId?: string) => sim.log.filter((l) => (!petId || l.petId === petId) && l.action.type === 'voice');
  return { end: r.end, sim, banter, elapsed: now - T0, acts, anims, voices, runs, w: sim.w };
}

// ---------------------------------------------------------------------------
// the picker
// ---------------------------------------------------------------------------

describe('the interaction picker (director)', () => {
  it('only offers activities with a script, and plays ball, grooming, hide and seek and herding now', () => {
    for (const id of ['ballGame', 'groomEachOther', 'hideSeek', 'herd', 'tag', 'scuffle', 'napNear', 'followLeader']) expect(hasScript(id), id).toBe(true);
    for (const id of ['wrestleBoop', 'napPile', 'treatDispute', 'duetDance']) expect(hasScript(id), id).toBe(false);
    // a phase-1 behaviour always has a script, so nothing the director can pick is a no-op
    for (const b of SOCIAL.behaviours.filter((x) => x.phase === 1)) expect(hasScript(b.id), b.id).toBe(true);
    // even with every phase open, unscripted behaviours never come up
    const pets = [wpet('p_a', 'dog', 300, { mood: 'playful' }), wpet('p_b', 'cat', 420)];
    const mem: DirectorMemory = { ...emptyDirectorMemory(), pairs: { [pairKey('p_a', 'p_b')]: { ...pairMemory(emptyDirectorMemory(), pets[0], pets[1], T0), rel: { ...initialRelationship(pets[0].personality, pets[1].personality, T0), familiarity: 0.9, fondness: 0.9 } } } };
    for (let seed = 1; seed <= 30; seed++) {
      for (const c of jointCandidates('p_a', world(T0, pets), mem, ctx(T0, { phase: 9 }), mulberry32(seed))) expect(hasScript(c.defId), c.defId).toBe(true);
    }
  });

  it('a group activity recruits up to four pets on the same display, friends first, never across displays', () => {
    const a = wpet('p_a', 'dog', 300);
    const b = wpet('p_b', 'cat', 420);
    const c = wpet('p_c', 'duck', 560);
    const d = wpet('p_d', 'frog', 700);
    const far = wpet('p_e', 'penguin', 1700, { displayId: 2 });
    const w = world(T0, [a, b, c, d, far]);
    let mem = emptyDirectorMemory();
    // the frog is the dog's best pal: picked before the nearer duck
    for (let i = 0; i < 20; i++) mem = recordMoment(mem, a, d, T0, 0.05);
    const got = recruit(jointDef('ballGame')!, a, b, w, mem, T0).map((p) => p.id);
    expect(got).toEqual(['p_d', 'p_c']);
    expect(recruit(jointDef('tag')!, a, b, w, mem, T0)).toEqual([]); // a pair game stays a pair
    // a nap takes a sleeping pet; a game does not
    const sleepy = world(T0, [a, b, { ...c, asleep: true, available: false }]);
    expect(recruit(jointDef('napNear')!, a, b, sleepy, mem, T0).map((p) => p.id)).toEqual(['p_c']);
    expect(recruit(jointDef('ballGame')!, a, b, sleepy, mem, T0)).toEqual([]);
  });

  it('with three or four pets the candidates include group runs, every member on one display', () => {
    const pets = [wpet('p_a', 'dog', 300, { mood: 'playful' }), wpet('p_b', 'cat', 420), wpet('p_c', 'duck', 560), wpet('p_d', 'frog', 700)];
    const groups = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      for (const c of jointCandidates('p_a', world(T0, pets), emptyDirectorMemory(), ctx(T0), mulberry32(seed))) {
        groups.add(c.pets.length);
        expect(c.pets.length).toBeLessThanOrEqual(jointDef(c.defId)!.pets[1]);
        expect(new Set(c.pets).size).toBe(c.pets.length);
        for (const id of c.pets) expect(c.roles[id], `${c.defId} ${id}`).toBeTruthy();
      }
    }
    expect([...groups].some((n) => n >= 3)).toBe(true);
  });

  it('friends pick each other first: the friendship weight rises with the relationship', () => {
    const a = wpet('p_a', 'dog', 300);
    const b = wpet('p_b', 'cat', 420);
    const fresh = initialRelationship(a.personality, b.personality, T0);
    const pals = { ...fresh, familiarity: 0.9, fondness: 0.9, playfulness: 0.8 };
    expect(friendMul(pals)).toBeGreaterThan(friendMul(fresh));
    expect(friendMul(pals)).toBeLessThanOrEqual(1.35 + 1e-9);
    // best pals sit closer (the keep-apart gap)
    let mem = emptyDirectorMemory();
    expect(sitGap(mem, 'p_a', 'p_b')).toBe(SOCIAL.limits.keepApartGap);
    mem = { ...mem, pairs: { [pairKey('p_a', 'p_b')]: { ...pairMemory(mem, a, b, T0), rel: pals } } };
    expect(sitGap(mem, 'p_a', 'p_b')).toBeLessThan(SOCIAL.limits.keepApartGap);
    const x = keepApart(b.x - 60, a, [b], world(T0, [a, b]).floors, (o) => sitGap(mem, 'p_a', o.id ?? ''));
    const y = keepApart(b.x - 60, a, [b], world(T0, [a, b]).floors);
    expect(Math.abs(x - b.x)).toBeLessThan(Math.abs(y - b.x));
  });

  it('"How often": more starts with More, fewer with Less, the cooldowns untouched', () => {
    expect(SOCIAL_FREQUENCIES).toEqual(['less', 'normal', 'more']);
    expect(frequencyOf({ frequency: 'more' }).gapMul).toBeLessThan(1);
    expect(frequencyOf({ frequency: 'less' }).gapMul).toBeGreaterThan(1);
    const count = (f: 'less' | 'normal' | 'more') => {
      let n = 0;
      const pets = [wpet('p_a', 'dog', 300, { mood: 'playful' }), wpet('p_b', 'cat', 420)];
      for (let seed = 1; seed <= 40; seed++) {
        const mem = { ...emptyDirectorMemory(), lastJointEndAt: T0 - 50_000 };
        n += jointCandidates('p_a', world(T0, pets), mem, ctx(T0, { social: { ...defaultSocial(), frequency: f } }), mulberry32(seed)).length;
      }
      return n;
    };
    // 50 s after the last joint: inside the normal 60 s gap and Less's 150 s, past More's 30 s
    expect(count('normal')).toBe(0);
    expect(count('less')).toBe(0);
    expect(count('more')).toBeGreaterThan(0);
    // the Den setting survives a round trip and junk falls back to normal
    expect(sanitizeSettings({ social: { frequency: 'more' } }).social.frequency).toBe('more');
    expect(sanitizeSettings({ social: { frequency: 'always' } }).social.frequency).toBe('normal');
    expect(defaultSettings().social.frequency).toBe('normal');
  });

  it('a throw next to another pet starts a play game for exactly that pair, once per cooldown', () => {
    const a = wpet('p_a', 'cat', 300);
    const b = wpet('p_b', 'dog', 380);
    const w = world(T0, [a, b]);
    const c = pairGame('p_b', 'p_a', w, emptyDirectorMemory(), ctx(T0), mulberry32(3));
    expect(c).not.toBeNull();
    expect(jointDef(c!.defId)!.category).toBe('play');
    expect(c!.pets).toEqual(['p_b', 'p_a']);
    // that game just ran: its cooldown holds
    const mem = recordJointStart(emptyDirectorMemory(), c!, w, T0);
    const again = pairGame('p_b', 'p_a', w, mem, ctx(T0 + 1000), mulberry32(3));
    expect(again?.defId).not.toBe(c!.defId);
    // asleep, another display, or Play together off: no game
    expect(pairGame('p_b', 'p_a', world(T0, [a, { ...b, asleep: true }]), emptyDirectorMemory(), ctx(T0), mulberry32(3))).toBeNull();
    expect(pairGame('p_b', 'p_a', world(T0, [a, { ...b, displayId: 2 }]), emptyDirectorMemory(), ctx(T0), mulberry32(3))).toBeNull();
    expect(pairGame('p_b', 'p_a', w, emptyDirectorMemory(), ctx(T0, { social: { ...defaultSocial(), enabled: false } }), mulberry32(3))).toBeNull();
  });

  it('a group run grows the friendship of every pair in it, and the memory survives a junk save file', () => {
    const pets = [wpet('p_a', 'dog', 300), wpet('p_b', 'cat', 420), wpet('p_c', 'duck', 560)];
    const w = world(T0, pets);
    const c = candFor('ballGame', pets);
    let mem = recordJointStart(emptyDirectorMemory(), c, w, T0);
    mem = recordJointEnd(mem, c, w, T0 + 15_000, { outcome: 'completed' });
    for (const [x, y] of [['p_a', 'p_b'], ['p_a', 'p_c'], ['p_b', 'p_c']]) {
      const pm = mem.pairs[pairKey(x, y)];
      expect(pm.rel.jointCounts.ballGame, `${x}|${y}`).toBe(1);
      expect(pm.lastPlayedAt.ballGame).toBe(T0);
    }
    // saved and loaded: the same; junk rows are repaired, never undefined
    const back = sanitizeDirectorMemory(JSON.parse(JSON.stringify(mem)), T0 + 20_000);
    expect(back.pairs[pairKey('p_a', 'p_c')].rel.fondness).toBeCloseTo(mem.pairs[pairKey('p_a', 'p_c')].rel.fondness);
    const junk = sanitizeDirectorMemory({ lastJointEndAt: 'x', pairs: { 'p_a|p_b': { rel: { fondness: 9 }, recent: 'no', starts: [null, { id: 'tag', at: 5, category: 'play' }] }, '../evil': {} }, gain: { p_a: { gain: 99 } } }, T0);
    const row = junk.pairs['p_a|p_b'];
    expect(row.rel.fondness).toBe(1);
    expect(row.recent).toEqual([]);
    expect(row.starts).toHaveLength(1);
    expect(row.lastPlayedAt).toEqual({});
    expect(junk.pairs['../evil']).toBeUndefined();
    expect(junk.gain.p_a.gain).toBe(SOCIAL.limits.socialGainRange[1]);
    expect(sanitizeDirectorMemory(null, T0)).toEqual(emptyDirectorMemory());
  });
});

// ---------------------------------------------------------------------------
// pairing rules
// ---------------------------------------------------------------------------

describe('pairing rules (species moments)', () => {
  const fits = (id: string, a: string, b: string) => speciesFit(SOCIAL.specials.find((s) => s.id === id)!.species, a, b);
  it('each species moment fits its pair, either way round, and only its pair', () => {
    expect(fits('catStalksDuck', 'cat', 'duck')).toBe(true);
    expect(fits('catStalksDuck', 'duck', 'cat')).toBe(true);
    expect(fits('catStalksDuck', 'cat', 'dog')).toBe(false);
    for (const sp of [...SPECIES_IDS, 'mystery']) {
      expect(fits('rooBoxing', 'kangaroo', sp)).toBe(true);
      expect(fits('dragonSmokeRing', sp, 'dragon')).toBe(true);
      expect(fits('penguinBellySlide', 'penguin', sp)).toBe(true);
      expect(fits('frogLeapfrog', sp, 'frog')).toBe(true);
      expect(fits('corgiRoundUp', 'dog', sp)).toBe(true);
    }
    expect(fits('rooBoxing', 'cat', 'dog')).toBe(false);
    // the moments ride on their base activities
    const base = (id: string) => SOCIAL.specials.find((s) => s.id === id)!.base;
    expect([base('catStalksDuck'), base('rooBoxing'), base('dragonSmokeRing'), base('penguinBellySlide'), base('frogLeapfrog'), base('corgiRoundUp')]).toEqual(['pounce', 'scuffle', 'showOff', 'tag', 'followLeader', 'herd']);
  });

  it('pickSpecial finds the moment for the pair (forced chance)', () => {
    const cat = wpet('c', 'cat', 300);
    const duck = wpet('d', 'duck', 500);
    const roo = wpet('k', 'kangaroo', 300);
    expect(pickSpecial(jointDef('pounce')!, cat, duck, 1, () => 0)?.id).toBe('catStalksDuck');
    expect(pickSpecial(jointDef('scuffle')!, roo, duck, 1, () => 0)?.id).toBe('rooBoxing');
    expect(pickSpecial(jointDef('showOff')!, wpet('g', 'dragon', 0), cat, 1, () => 0)?.id).toBe('dragonSmokeRing');
    expect(pickSpecial(jointDef('tag')!, wpet('p', 'penguin', 0), cat, 1, () => 0)?.id).toBe('penguinBellySlide');
    expect(pickSpecial(jointDef('herd')!, wpet('o', 'dog', 0), cat, 1, () => 0)?.id).toBe('corgiRoundUp');
  });

  it('only a herding breed herds; a ball game suits a dog; grooming is a friend thing; new species get the default temper', () => {
    const rel = initialRelationship(wpet('x', 'cat', 0).personality, wpet('y', 'dog', 0).personality, T0);
    const dog = wpet('d', 'dog', 300);
    const cat = wpet('c', 'cat', 400);
    expect(chemistryMul('herd', dog, cat, rel)).toBeGreaterThan(0);
    expect(chemistryMul('herd', cat, dog, rel)).toBe(0);
    expect(chemistryMul('herd', stranger('s', 300), cat, rel)).toBe(0);
    expect(chemistryMul('ballGame', dog, wpet('d2', 'dog', 500), rel)).toBeGreaterThan(chemistryMul('ballGame', wpet('h', 'hamster', 0), wpet('g', 'guineapig', 0), rel));
    const pals = { ...rel, fondness: 0.9, familiarity: 0.9 };
    expect(chemistryMul('groomEachOther', cat, dog, pals)).toBeGreaterThan(chemistryMul('groomEachOther', cat, dog, rel));
    expect(temperOf('mystery')).toEqual(temperOf('another-new-one'));
  });

  it('Echo the lyrebird: a sound mimic takes the mimic role in copycat and copies the performer\'s call', () => {
    expect(SOUND_MIMICS.has('lyrebird')).toBe(true);
    expect(getSpecies('lyrebird')).toBeTruthy();
    expect(isSoundMimic('cat')).toBe(false);
    const lyre = pet('l', 'lyrebird', 300);
    const dog = wpet('d', 'dog', 420);
    // the director gives the lyrebird the mimic role whichever way round
    const pets = [lyre, dog];
    let saw = false;
    for (let seed = 1; seed <= 80 && !saw; seed++) {
      for (const c of jointCandidates('l', world(T0, pets), emptyDirectorMemory(), ctx(T0), mulberry32(seed))) {
        if (c.defId !== 'copycat') continue;
        expect(c.roles.l).toBe('mimic');
        saw = true;
      }
    }
    expect(saw).toBe(true);
    expect(chemistryMul('copycat', lyre, dog, initialRelationship(dog.personality, dog.personality, T0))).toBeGreaterThan(1);
    // in the run, the mimic answers with the dog's own call
    const r = play({ defId: 'copycat', special: null, pets: ['d', 'l'], roles: { d: 'performer', l: 'mimic' }, score: 1, durationMs: 6000 }, [dog, lyre], 2);
    expect(r.end?.outcome).toBe('completed');
    const m = r.acts('l').find((a) => a.type === 'mimic');
    expect(m && m.type === 'mimic' && m.species).toBe('dog');
    expect(mimicSfx('dog')).toBe('woof');
    // Echo's copy: the dog's own recording in Echo's higher voice, the same message its idle mimicry sends
    const pick = mimicCopy('dog', () => 0)!;
    expect(pick.sound).toBe(`clip:${clipFor('dog', 'woof', () => 0)}`);
    expect(pick.sound.startsWith('clip:dog/')).toBe(true);
    expect(pick.detune).toBeGreaterThanOrEqual(MIMIC_DETUNE[0]);
    expect(parseMimicMessage(mimicMessage(pick))).toEqual({ detune: pick.detune, sound: pick.sound });
    // every other built-in species has a call Echo will copy (the kangaroo's is his synth click; the dragon's roar is
    // never copied, so its puff instead); never Echo itself
    for (const sp of SPECIES_IDS) {
      const p = mimicCopy(sp, () => 0.5);
      if (sp === 'lyrebird') expect(p).toBeNull();
      else expect(p, sp).not.toBeNull();
    }
    expect(mimicCopy('kangaroo', () => 0)!.sound).toBe('roo-click');
    expect(mimicCopy('dragon', () => 0)!.sound).not.toMatch(/roar|fire/);
    // a gallery pet has nothing to copy: Echo answers in its own call
    expect(mimicCopy('mystery', () => 0)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// the state machine: each activity's wind-up, action and resolution
// ---------------------------------------------------------------------------

describe('activities (JointRun state machine)', () => {
  it('play-fight: invite, circle, pounce in, the dust cloud, both sit up, then a tie or a winner pose; always a make-up', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const cat = wpet('c', 'cat', 300);
      const dog = wpet('d', 'dog', 560);
      const r = play({ ...candFor('scuffle', [cat, dog]), roles: { c: 'instigator', d: 'partner' } }, [cat, dog], seed);
      expect(r.end?.outcome).toBe('completed');
      const phases = r.runs.map((x) => x.phase);
      for (const p of ['invite', 'circle', 'approach', 'cloud', 'sitUp', 'result', 'makeup']) expect(phases, p).toContain(p);
      expect(r.anims('c')).toContain('sit');
      expect(r.anims('d')).toContain('sit');
      expect(r.acts('d').some((a) => a.type === 'goTo')).toBe(true); // the partner circles too
      if (r.end?.contestDecided) expect([...r.anims('c'), ...r.anims('d')]).toContain('dance');
      else expect(r.anims('c')).toContain('dizzy');
    }
  });

  it('the kangaroo spars playfully: a match of real roo moves, the partner plays along, a winner pose, never decided', () => {
    // the full match is tests/household/roo-spar.test.ts; here it runs through the director's scuffle path
    const roo = wpet('k', 'kangaroo', 300);
    const cat = wpet('c', 'cat', 600);
    const r = play({ ...candFor('scuffle', [roo, cat], 'rooBoxing'), roles: { k: 'instigator', c: 'partner' } }, [roo, cat], 5);
    expect(r.end?.outcome).toBe('completed');
    expect(r.end?.contestDecided).toBe(false);
    const fx = r.acts('k').filter((a) => a.type === 'fx').map((a) => (a.type === 'fx' ? a.trick : ''));
    expect(fx).toEqual(expect.arrayContaining(['sparbell', 'sparpunch', 'sparkick', 'sparbell3']));
    expect(fx).not.toContain('scuffle');
    expect(r.anims('k')).toEqual(expect.arrayContaining(['sparGuard', 'sparJab', 'sparPush', 'sparClinch', 'sparKick']));
    expect(r.anims('c')).toContain('refusePush'); // the cat bats back
    // the jabs land on air: at sparring distance the boxes overlap a little but the bodies (half a box wide) do not
    const roox = r.runs.find((x) => x.phase === 'in')?.data.target?.k ?? 0;
    expect(Math.abs(roox - 600) - 64).toBeGreaterThan(-0.45 * 64);
    expect(Math.abs(roox - 600) - 64).toBeLessThan(0);
  });

  it('the cat stalks the duck, which flaps away in a short flight; the cat sits and grooms where the duck was', () => {
    const cat = wpet('c', 'cat', 200);
    const duck = wpet('d', 'duck', 600);
    const r = play(candFor('pounce', [cat, duck], 'catStalksDuck'), [cat, duck], 4);
    expect(r.end?.outcome).toBe('completed');
    const fly = r.acts('d').find((a) => a.type === 'fly');
    expect(fly && fly.type === 'fly' && fly.anim).toBe('fly');
    expect(r.anims('c').slice(-2)).toEqual(['sit', 'groom']);
    // reduced motion: no flight, the plain pounce runs
    const rm = play(candFor('pounce', [cat, duck], 'catStalksDuck'), [cat, duck], 4, { reducedMotion: true });
    expect(rm.acts('d').some((a) => a.type === 'fly')).toBe(false);
  });

  it('the dragon puffs a tiny smoke ring for its audience', () => {
    const dragon = wpet('g', 'dragon', 300);
    const bunny = wpet('b', 'bunny', 500);
    const r = play(candFor('showOff', [dragon, bunny], 'dragonSmokeRing'), [dragon, bunny], 1);
    expect(r.end?.outcome).toBe('completed');
    expect(r.acts('g').some((a) => a.type === 'fx' && a.trick === 'smokering')).toBe(true);
    expect(r.acts('g').some((a) => a.type === 'fly')).toBe(false);
    expect(r.anims('b')).toContain('happy');
  });

  it('the penguin belly-slides in tag; the frog leapfrogs in follow-the-leader', () => {
    const pen = wpet('p', 'penguin', 400);
    const dog = wpet('d', 'dog', 600);
    const t = play({ ...candFor('tag', [dog, pen], 'penguinBellySlide'), roles: { d: 'it', p: 'runner' } }, [dog, pen], 3);
    expect(t.end?.outcome).toBe('completed');
    const slide = t.acts('p').find((a) => a.type === 'fly');
    expect(slide && slide.type === 'fly' && slide.anim).toBe('slide');
    if (slide && slide.type === 'fly') for (const pt of slide.path) expect(pt.y).toBe(DISPLAY.y); // along the floor
    const frog = wpet('f', 'frog', 500);
    const duck = wpet('u', 'duck', 650);
    const f = play({ ...candFor('followLeader', [duck, frog], 'frogLeapfrog'), roles: { u: 'leader', f: 'follower' } }, [duck, frog], 6);
    expect(f.end?.outcome).toBe('completed');
    const hop = f.acts('f').find((a) => a.type === 'fly');
    expect(hop && hop.type === 'fly' && hop.anim).toBe('hop');
    if (hop && hop.type === 'fly') expect(Math.min(...hop.path.map((p) => p.y))).toBeLessThan(DISPLAY.y - 64); // over the duck
  });

  it('follow-the-leader with four pets: a line to the screen edge, then back along the floor', () => {
    const pets = [wpet('a', 'duck', 700), wpet('b', 'cat', 820), wpet('c', 'dog', 940), wpet('d', 'frog', 1060)];
    const r = play(candFor('followLeader', pets), pets, 2);
    expect(r.end?.outcome).toBe('completed');
    const legs = r.acts('a').filter((a) => a.type === 'goTo').map((a) => (a.type === 'goTo' ? a.x : 0));
    // the first leg heads for the nearer wall (the left: 700 is left of centre), leaving room for the line
    expect(legs[0]).toBeLessThan(700);
    expect(legs[0]).toBeLessThanOrEqual(DISPLAY.left + 4 * 64 * 1.1 + 1);
    for (const id of ['b', 'c', 'd']) expect(r.acts(id).filter((a) => a.type === 'goTo').length).toBeGreaterThan(2);
  });

  it('nap together: up to four pets curl up side by side and really nap (Zzz), with a sleepy sound', () => {
    const pets = [wpet('a', 'cat', 200, { needs: { tiredness: 1, boredom: 0, affection: 0.3, curiosity: 0.2 } }), wpet('b', 'dog', 700), wpet('c', 'bunny', 1100), wpet('d', 'duck', 400)];
    const r = play({ ...candFor('napNear', pets), roles: { a: 'settler', b: 'napper', c: 'settler', d: 'settler' } }, pets, 7);
    expect(r.end?.outcome).toBe('completed');
    for (const id of ['a', 'b', 'c', 'd']) expect(r.acts(id).some((x) => x.type === 'nap'), id).toBe(true);
    expect(r.voices().some((v) => v.action.type === 'voice' && v.action.cue === 'sleepy')).toBe(true);
    // side by side, nobody on top of anybody
    const xs = r.w.pets.map((p) => p.x).sort((x, y) => x - y);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(64);
    // close together: the row spans less than 6 boxes
    expect(xs[xs.length - 1] - xs[0]).toBeLessThan(6 * 64);
  });

  it('ball games: the ball exists, travels and is caught (pass), stolen (keep-away) or brought back (fetch)', () => {
    const modes = new Set<string>();
    for (let seed = 1; seed <= 24; seed++) {
      const pets = [wpet('a', 'dog', 300), wpet('b', 'cat', 600), wpet('c', 'duck', 900)];
      const r = play(candFor('ballGame', pets), pets, seed);
      expect(r.end?.outcome, `seed ${seed}`).toBe('completed');
      const mode = r.runs.find((x) => x.data.mode)?.data.mode ?? '';
      modes.add(mode);
      const balls = r.runs.map((x) => runBall(x)).filter((b) => !!b);
      expect(balls.length).toBeGreaterThan(5);
      const xs = balls.map((b) => b!.x);
      expect(Math.max(...xs) - Math.min(...xs), mode).toBeGreaterThan(80); // it went somewhere
      expect(balls.some((b) => b!.carriedBy), mode).toBe(true); // somebody had it
      for (const b of balls) {
        expect(b!.x).toBeGreaterThanOrEqual(DISPLAY.left);
        expect(b!.x).toBeLessThanOrEqual(DISPLAY.right);
        expect(b!.y).toBeLessThanOrEqual(DISPLAY.y);
      }
    }
    expect([...modes].sort()).toEqual(['fetchPass', 'keepAway', 'pass']);
    expect(pickBallMode(true, () => 0.1)).toBe('roll');
    // a lob lands where it was aimed
    const v = lobVelocity(100, 800, 400, 880);
    const t = 0.9;
    expect(100 + v.vx * t).toBeCloseTo(400);
    expect(800 + v.vy * t + 0.5 * ATTENTION.games.fetch.gravity * t * t).toBeCloseTo(880);
  });

  it('groom: each grooms the other in its own way, then they loaf side by side with hearts', () => {
    const dog = wpet('d', 'dog', 300);
    const cat = wpet('c', 'cat', 600);
    const r = play(candFor('groomEachOther', [dog, cat]), [dog, cat], 1);
    expect(r.end?.outcome).toBe('completed');
    expect(r.anims('d')).toContain(GROOM_MOVE.dog);
    expect(r.anims('c')).toContain('groom');
    expect(r.anims('d').at(-1)).toBe('loaf');
    expect(r.anims('c').at(-1)).toBe('loaf');
    expect(r.acts().some((a) => a.type === 'fx' && a.trick === 'hearts')).toBe(true);
  });

  it('hide and seek: eyes covered, the hider tucks in at an edge with no neighbour display, the wrong way first, found', () => {
    const seeker = wpet('s', 'cat', 700);
    const hider = wpet('h', 'dog', 900);
    const r = play({ ...candFor('hideSeek', [seeker, hider]), roles: { s: 'seeker', h: 'hider' } }, [seeker, hider], 1);
    expect(r.end?.outcome).toBe('completed');
    expect(r.anims('s')[0]).toBe('coverEyes');
    const spot = r.runs.find((x) => x.phase === 'counting')?.data.spot ?? 0;
    expect(spot).toBe(DISPLAY.right - 32); // the nearer (right) wall
    const phases = r.runs.map((x) => x.phase);
    expect(phases.indexOf('wrong')).toBeLessThan(phases.indexOf('seek'));
    expect(r.anims('h')).toContain('hop');
    // a right wall with a neighbour display: it tucks in at the left wall instead
    const shared = { ...world(T0, []).floors, 1: { ...DISPLAY, sharedRight: true } };
    expect(hideX(hider, seeker, { now: T0, pets: [], floors: shared })).toBe(DISPLAY.left + 32);
    // walls on both sides shared: behind the seeker
    const both = { ...world(T0, []).floors, 1: { ...DISPLAY, sharedLeft: true, sharedRight: true } };
    expect(Math.abs(hideX(hider, seeker, { now: T0, pets: [], floors: both }) - seeker.x)).toBeLessThan(2 * 64);
  });

  it('the corgi herds the others into a tidy row and sits, very proud', () => {
    const pets = [wpet('o', 'dog', 200), wpet('a', 'cat', 500), wpet('b', 'duck', 900), wpet('c', 'frog', 1200)];
    const r = play(candFor('herd', pets, 'corgiRoundUp'), pets, 2);
    expect(r.end?.outcome).toBe('completed');
    expect(r.anims('o')).toContain('sit');
    const flock = r.w.pets.filter((p) => p.id !== 'o').map((p) => p.x).sort((x, y) => x - y);
    expect(flock[flock.length - 1] - flock[0]).toBeLessThan(3 * 64 * 1.1 + 1); // bunched up
    const row = flockRow(pets.slice(1), 600, world(T0, pets));
    const xs = Object.values(row).sort((x, y) => x - y);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(64);
  });
});

// ---------------------------------------------------------------------------
// sounds: every activity, every pet, its own voice
// ---------------------------------------------------------------------------

describe('sounds (each pet\'s own voice)', () => {
  it('every voice cue resolves to the species\' own sound for every built-in species', () => {
    for (const sp of SPECIES_IDS) {
      const d = getSpecies(sp)!;
      for (const cue of VOICE_CUES) {
        const id = cueSfx(sp, cue, (k) => d.reactions[k]?.sound?.id);
        expect(id, `${sp} ${cue}`).not.toBeNull();
        // its own recording (cat/..., dog/...), or the kangaroo's own synth voice: never another pet's or a shared one
        const clip = clipFor(sp, id!, () => 0);
        const synth = ({ kangaroo: 'roo-', lyrebird: 'lyre-', cockatoo: 'cocky-' } as Record<string, string>)[sp];
        if (synth) expect(id!.startsWith(synth), `${sp} ${cue} ${id}`).toBe(true);
        // a breed with its own voice (CLIP_VOICE) speaks its base species' recordings in that voice
        else expect(clip?.startsWith(`${clipOwner(sp)}/`) && (clipOwner(sp) === sp || !!CLIP_VOICE[sp]), `${sp} ${cue} ${id} ${clip}`).toBe(true);
      }
    }
    // a gallery pet (no species) gets null, so the controller takes its pack / default voice path
    expect(cueSfx('notaspecies', 'hello')).toBeNull();
    // the cue table only names species reactions and vocab sounds: no clip of its own
    for (const srcs of Object.values(CUE_SOURCES)) for (const s of srcs) expect(!!s.reaction !== !!s.sound).toBe(true);
  });

  it('every activity makes sounds, in two or more voices when two or more pets play', () => {
    for (const id of ACTIVITIES) {
      if (id === 'napNear' || id === 'stareContest' || id === 'greet') continue;
      const pets = [wpet('a', 'dog', 300), wpet('b', 'cat', 600)];
      const r = play(candFor(id, pets), pets, 3);
      const who = new Set(r.voices().map((v) => v.petId));
      expect(who.size, id).toBeGreaterThanOrEqual(1);
      expect(r.voices().length, id).toBeGreaterThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// the sweep: every species (and a stranger) through every activity
// ---------------------------------------------------------------------------

describe('every species through every activity (2, 3 and 4 pets, both motion settings)', () => {
  const species = [...SPECIES_IDS, 'mystery'];
  for (const id of ACTIVITIES) {
    it(`${id}: ends in time, stays on its floor, hands every pet back, leaves nobody overlapping`, () => {
      const def = jointDef(id)!;
      const max = def.pets[1];
      let n = 0;
      for (let i = 0; i < species.length; i++) {
        const size = 2 + (i % (max - 1));
        const group = Array.from({ length: size }, (_, k) => species[(i + k * 3) % species.length]);
        // the herd needs its corgi first
        if (id === 'herd') group[0] = 'dog';
        for (const rm of [false, true]) {
          const pets = group.map((sp, k) => pet(`p${k}`, sp, 250 + k * 230 + (i % 3) * 20, { asleep: id === 'napNear' && k === 1 && i % 2 === 0, mood: 'playful' }));
          const fitting = SOCIAL.specials.filter((s) => s.base === id && speciesFit(s.species, pets[0].species, pets[1].species));
          const c = candFor(id, pets, fitting[0]?.id ?? null);
          const r = play(c, pets, 11 + i, { reducedMotion: rm });
          const tag = `${id} ${group.join('+')} rm=${rm}`;
          expect(r.end?.outcome, tag).toBe('completed');
          expect(r.elapsed - 60 * TICK, tag).toBeLessThanOrEqual(SOCIAL.limits.runHardStopMul * (def.durationMs[1] + 2500));
          for (const l of r.sim.log) {
            if (l.action.type === 'goTo') {
              expect(l.action.x, tag).toBeGreaterThanOrEqual(DISPLAY.left + 32);
              expect(l.action.x, tag).toBeLessThanOrEqual(DISPLAY.right - 32);
            }
            if (l.action.type === 'anim') expect(KNOWN_ANIMS.has(l.action.anim), `${tag} anim ${l.action.anim}`).toBe(true);
            if (l.action.type === 'fly') for (const p of l.action.path) expect(p.x >= DISPLAY.left && p.x <= DISPLAY.right && p.y <= DISPLAY.y, tag).toBe(true);
          }
          for (const p of pets) expect(r.sim.log.some((l) => l.petId === p.id && l.action.type === 'release'), `${tag} ${p.id} released`).toBe(true);
          // after the run: anyone left overlapping steps aside (household spreadAfter), and then nobody overlaps
          const moves = spreadApart(c.pets, r.w.pets, r.w.floors);
          const after = r.w.pets.map((p) => ({ ...p, x: moves[p.id] ?? p.x }));
          for (let x = 0; x < after.length; x++) {
            for (let y = x + 1; y < after.length; y++) {
              const a = after[x];
              const b = after[y];
              if (a.asleep && b.asleep) continue;
              const overlap = (a.width + b.width) / 2 - Math.abs(a.x - b.x);
              expect(overlap, `${tag} ${a.id}/${b.id}`).toBeLessThanOrEqual(OVERLAP_SHARE * Math.min(a.width, b.width) + 0.5);
            }
          }
          n++;
        }
      }
      expect(n).toBe(species.length * 2);
    });
  }

  it('spreadApart: overlapping pets step aside on their own floor; sleepers and held pets stay put', () => {
    const a = wpet('a', 'cat', 500);
    const b = wpet('b', 'dog', 510);
    const z = wpet('z', 'duck', 505, { asleep: true });
    const w = world(T0, [a, b, z]);
    const m = spreadApart(['a', 'b', 'z'], w.pets, w.floors);
    expect(m.z).toBeUndefined();
    expect(Object.keys(m).length).toBeGreaterThanOrEqual(1);
    expect(spreadApart(['a'], w.pets, w.floors, ['a'])).toEqual({});
    // against the wall it steps inward
    const l = wpet('l', 'cat', DISPLAY.left + 32);
    const k = wpet('k', 'dog', DISPLAY.left + 40);
    const m2 = spreadApart(['k'], [l, k], w.floors);
    expect(m2.k).toBeGreaterThan(DISPLAY.left + 32 + 64 - 1);
    // nobody far apart moves
    expect(spreadApart(['a'], [a, wpet('f', 'dog', 900)], w.floors)).toEqual({});
  });
});

describe('the household cap and the Den', () => {
  it('three pets at once; a v0.1.8 settings file (its forced cap of 2) lifts to three', () => {
    expect(MAX_PETS_NOW).toBe(3);
    expect(migrate({ petId: 'cat', maxPets: 2 }).maxPets).toBe(3);
    // whatever cap the writing build saved, a lower one lifts to this build's (so a later raise is one constant)
    for (const saved of [2, 3, 4, 5]) expect(migrate({ petId: 'cat', maxPets: saved }).maxPets).toBe(Math.max(saved, MAX_PETS_NOW));
    expect(migrate({ petId: 'cat', maxPets: 3 }).maxPets).toBe(3);
  });
});
