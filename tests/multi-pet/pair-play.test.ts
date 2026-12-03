import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { antiLoopAllows, emptyDirectorMemory, jointCandidates, jointDef, pairMemory, recordJointEnd, recordJointStart, type JointCandidate } from '../../src/shared/household/director.js';
import { interruptJoint, showOffPath, startJoint, stepJoint, type JointAction, type JointRun } from '../../src/shared/household/joint.js';
import { applyJointOutcome, initialRelationship } from '../../src/shared/household/relationship.js';
import { audienceReaction, chemistryMul, friendliness, gentlePair, scuffleOutcome } from '../../src/shared/household/chemistry.js';
import { SOCIAL } from '../../src/shared/household/social-generated.js';
import { ENABLED_PHASE } from '../../src/shared/household/director.js';
import { apply, createPet, floorY, isFlying, step, type DisplayInfo, type PetEnv, type PetState } from '../../src/shared/state-machine.js';
import { flightBounds } from '../../src/shared/behaviour/temperament.js';
import { ctx, DISPLAY, Sim, world, wpet } from './helpers.js';
import type { WorldPet } from '../../src/shared/household/world.js';
import { defaultSocial } from '../../src/shared/settings.js';

const T0 = Date.UTC(2026, 11, 2, 9);
const TICK = 100;

function cand(defId: string, pets: [WorldPet, WorldPet], roles: [string, string]): JointCandidate {
  const def = jointDef(defId)!;
  return { defId, special: null, pets: [pets[0].id, pets[1].id], roles: { [pets[0].id]: roles[0], [pets[1].id]: roles[1] }, score: 1, durationMs: def.durationMs[0] };
}

function play(c: JointCandidate, pets: WorldPet[], seed: number, opts: { reducedMotion?: boolean } = {}) {
  const rng = mulberry32(seed);
  let now = T0;
  const sim = new Sim(world(now, pets));
  let r = startJoint(c, sim.w, now, rng, { reducedMotion: opts.reducedMotion ?? false });
  sim.apply(now, r.actions);
  let run: JointRun | null = r.run;
  let steps = 0;
  while (run && steps < 5000) {
    now += TICK;
    r = stepJoint(run, sim.advance(now, TICK), now, rng);
    sim.apply(now, r.actions);
    run = r.run;
    steps++;
  }
  const acts = (petId?: string) => sim.log.filter((l) => !petId || l.petId === petId).map((l) => l.action);
  const anims = (petId: string) => acts(petId).filter((a): a is Extract<JointAction, { type: 'anim' }> => a.type === 'anim').map((a) => a.anim);
  const fx = (petId?: string) => acts(petId).filter((a): a is Extract<JointAction, { type: 'fx' }> => a.type === 'fx').map((a) => a.trick);
  return { end: r.end, sim, elapsed: now - T0, acts, anims, fx };
}

const rel0 = initialRelationship({ energetic: 0.5, sociable: 0.5, curious: 0.5, lazy: 0.5, silly: 0.5, bold: 0.5 }, { energetic: 0.5, sociable: 0.5, curious: 0.5, lazy: 0.5, silly: 0.5, bold: 0.5 }, T0);
const rel = { ...rel0, familiarity: 0.4, fondness: 0.5, introduced: true };

describe('pair chemistry', () => {
  it('cat and dog scuffle far more than a hamster and a guinea pig; the duck gets chased; the dragon shows off', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const ham = wpet('h', 'hamster', 300);
    const gp = wpet('g', 'guineapig', 400);
    expect(chemistryMul('scuffle', cat, dog, rel)).toBeGreaterThan(3 * chemistryMul('scuffle', ham, gp, rel));
    expect(gentlePair('hamster', 'cat')).toBe(true);
    expect(gentlePair('cat', 'dog')).toBe(false);
    const duck = wpet('k', 'duck', 300);
    expect(chemistryMul('tag', duck, gp, rel)).toBeGreaterThan(chemistryMul('tag', ham, gp, rel));
    const dragon = wpet('r', 'dragon', 300);
    expect(chemistryMul('showOff', dragon, cat, rel)).toBeGreaterThan(chemistryMul('showOff', ham, cat, rel));
    // a cat pounces on a dog much more readily than on a hamster
    expect(chemistryMul('pounce', cat, dog, rel)).toBeGreaterThan(2 * chemistryMul('pounce', cat, ham, rel));
    expect(chemistryMul('greet', cat, dog, rel)).toBe(1);
  });

  it('energy and mood of the moment: tired pets scuffle less; a fresh rivalry cools it; friends play-fight more', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const tired = { tiredness: 0.95, boredom: 0.2, affection: 0.4, curiosity: 0.5 };
    expect(chemistryMul('scuffle', { ...cat, needs: tired }, { ...dog, needs: tired }, rel)).toBeLessThan(0.5 * chemistryMul('scuffle', cat, dog, rel));
    expect(chemistryMul('scuffle', cat, dog, { ...rel, rivalry: 0.5 })).toBeLessThan(0.5 * chemistryMul('scuffle', cat, dog, rel));
    expect(chemistryMul('scuffle', cat, dog, { ...rel, fondness: 0.9 })).toBeGreaterThan(chemistryMul('scuffle', cat, dog, { ...rel, fondness: 0.1 }));
  });

  it('friendliness is a 0..1 view of the relationship that rises with fondness and falls with rivalry', () => {
    expect(friendliness({ familiarity: 1, fondness: 1, playfulness: 1, rivalry: 0 })).toBe(1);
    expect(friendliness({ familiarity: 0, fondness: 0, playfulness: 0, rivalry: 0.5 })).toBe(0);
    expect(friendliness({ ...rel, fondness: 0.8 })).toBeGreaterThan(friendliness(rel));
    expect(friendliness({ ...rel, rivalry: 0.3 })).toBeLessThan(friendliness(rel));
  });

  it('scuffle outcomes: a gentle pair always ties; otherwise both ties and winners happen (deterministic per seed)', () => {
    const ham = wpet('h', 'hamster', 300);
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const rng = mulberry32(3);
    for (let i = 0; i < 50; i++) expect(scuffleOutcome(ham, dog, rng).kind).toBe('tie');
    const kinds = new Set<string>();
    const winners = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const o = scuffleOutcome(cat, dog, rng);
      kinds.add(o.kind);
      if (o.kind === 'win') winners.add(o.winner);
    }
    expect([...kinds].sort()).toEqual(['tie', 'win']);
    expect(winners.size).toBe(2);
    expect(scuffleOutcome(cat, dog, mulberry32(9))).toEqual(scuffleOutcome(cat, dog, mulberry32(9)));
  });

  it('the cat is unimpressed by a show-off; everyone else is delighted', () => {
    expect(audienceReaction('cat')).toBe('groom');
    expect(audienceReaction('dog')).toBe('happy');
  });
});

describe('pair play scripts', () => {
  it('the new pair games are phase-1 joint behaviours with their gates', () => {
    for (const id of ['scuffle', 'pounce', 'showOff']) {
      const def = jointDef(id)!;
      expect(def.phase).toBeLessThanOrEqual(ENABLED_PHASE);
      expect(def.gates).toContain('social');
      expect(def.gates).toContain('setPiece');
    }
    expect(jointDef('scuffle')!.gates).toContain('roughPlay');
    expect(jointDef('pounce')!.gates).toEqual(expect.arrayContaining(['roughPlay', 'travel', 'notReducedMotion']));
    // the scuffle keeps a reduced-motion version: it must not be gated off
    expect(jointDef('scuffle')!.gates).not.toContain('notReducedMotion');
    expect(SOCIAL.behaviours.filter((b) => ['scuffle', 'pounce', 'showOff'].includes(b.id))).toHaveLength(3);
  });

  it('cat vs dog scuffle: bow, run in, dust cloud with stars, an outcome, then always a make-up nuzzle with hearts', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const cat = wpet('c', 'cat', 300);
      const dog = wpet('d', 'dog', 520);
      const r = play(cand('scuffle', [cat, dog], ['instigator', 'partner']), [cat, dog], seed);
      expect(r.end?.outcome).toBe('completed');
      expect(r.anims('c')[0]).toBe('bow');
      expect(r.acts('c').some((a) => a.type === 'goTo')).toBe(true);
      expect(r.fx('c')).toContain('scuffle');
      expect(r.anims('c')).toContain('spin');
      expect(r.anims('d')).toContain('spin');
      // the last beat for both: a nuzzle and hearts
      expect(r.anims('c').at(-1)).toBe('sniff');
      expect(r.anims('d').at(-1)).toBe('sniff');
      expect(r.fx('c').at(-1)).toBe('hearts');
      expect(r.fx('d').at(-1)).toBe('hearts');
      const both = [...r.anims('c'), ...r.anims('d')];
      if (r.end?.contestDecided) {
        expect(both).toContain('dance'); // the winner struts
        expect(both).toContain('offended'); // the loser sulks
      } else {
        expect(r.anims('c')).toContain('dizzy');
        expect(r.anims('d')).toContain('dizzy');
      }
      expect(r.elapsed).toBeLessThan(jointDef('scuffle')!.durationMs[1] * 1.5);
    }
  });

  it('a gentle pair plays pillow-bonks: soft boops and a giggle, never the tumble cloud', () => {
    const ham = wpet('h', 'hamster', 300);
    const gp = wpet('g', 'guineapig', 420);
    const r = play(cand('scuffle', [ham, gp], ['instigator', 'partner']), [ham, gp], 4);
    expect(r.end?.outcome).toBe('completed');
    expect(r.end?.contestDecided).toBe(false);
    expect(r.fx()).not.toContain('scuffle');
    expect(r.fx()).toContain('boing');
    expect(r.anims('h')).toContain('happy');
    expect(r.anims('h').at(-1)).toBe('sniff');
  });

  it('reduced motion: a short bump-and-giggle in place, no tumble, no travel, no cloud', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 380);
    const r = play(cand('scuffle', [cat, dog], ['instigator', 'partner']), [cat, dog], 2, { reducedMotion: true });
    expect(r.end?.outcome).toBe('completed');
    expect(r.acts().some((a) => a.type === 'goTo' || a.type === 'fly')).toBe(false);
    expect(r.fx()).not.toContain('scuffle');
    expect([...r.anims('c'), ...r.anims('d')]).not.toContain('spin');
    expect(r.anims('c')).toEqual(expect.arrayContaining(['reach', 'happy', 'sniff']));
    expect(r.elapsed).toBeLessThan(6000);
  });

  it('grabbing one pet breaks up a scuffle: the other gets a graceful exit and is released', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 520);
    const rng = mulberry32(1);
    const sim = new Sim(world(T0, [cat, dog]));
    let r = startJoint(cand('scuffle', [cat, dog], ['instigator', 'partner']), sim.w, T0, rng, { reducedMotion: false });
    let now = T0;
    for (let i = 0; i < 25 && r.run; i++) {
      now += TICK;
      r = stepJoint(r.run, sim.advance(now, TICK), now, rng);
    }
    expect(r.run).not.toBeNull();
    const out = interruptJoint(r.run!, 'c', sim.w);
    expect(out.end?.outcome).toBe('interrupted');
    expect(out.actions.some((a) => a.petId === 'd' && a.action.type === 'release')).toBe(true);
    expect(out.actions.some((a) => a.petId === 'c')).toBe(false);
  });

  it('pounce: stalk, wiggle, pounce, a startled hop, a short chase', () => {
    const cat = wpet('c', 'cat', 200);
    const duck = wpet('k', 'duck', 700);
    const r = play(cand('pounce', [cat, duck], ['pouncer', 'target']), [cat, duck], 5);
    expect(r.end?.outcome).toBe('completed');
    expect(r.anims('c').slice(0, 2)).toEqual(['stare', 'stare']);
    expect(r.anims('c')).toContain('hop');
    expect(r.anims('k')).toContain('happy');
    expect(r.acts('k').some((a) => a.type === 'goTo')).toBe(true);
    // every travel target stays on the display
    for (const a of r.acts()) if (a.type === 'goTo') expect(a.x).toBeGreaterThanOrEqual(DISPLAY.left);
  });

  it('show-off: the dragon flies a loop over its audience and lands on the far side; the cat audience grooms', () => {
    const dragon = wpet('r', 'dragon', 300);
    const cat = wpet('c', 'cat', 600);
    const r = play(cand('showOff', [dragon, cat], ['performer', 'audience']), [dragon, cat], 1);
    expect(r.end?.outcome).toBe('completed');
    const fly = r.acts('r').find((a): a is Extract<JointAction, { type: 'fly' }> => a.type === 'fly');
    expect(fly).toBeTruthy();
    const ys = fly!.path.map((p) => p.y);
    expect(Math.min(...ys)).toBeLessThan(DISPLAY.y - cat.height - 40); // up over the cat's head
    const xs = fly!.path.map((p) => p.x);
    expect(Math.max(...xs)).toBeGreaterThan(cat.x); // past it
    expect(fly!.path.at(-1)!.y).toBe(DISPLAY.y);
    expect(fly!.path.at(-1)!.x).toBeGreaterThan(cat.x);
    expect(r.anims('c')).toContain('groom');
    expect(r.anims('r')).toContain('bow');
  });

  it('show-off with reduced motion: no flight, the move in place', () => {
    const dragon = wpet('r', 'dragon', 300);
    const dog = wpet('d', 'dog', 600);
    const r = play(cand('showOff', [dragon, dog], ['performer', 'audience']), [dragon, dog], 1, { reducedMotion: true });
    expect(r.acts().some((a) => a.type === 'fly')).toBe(false);
    expect(r.anims('r')).toContain('flap');
    expect(r.fx('d')).toContain('hearts');
  });

  it('a show-off loop path for a dragon stays sensible at the screen edge', () => {
    const dragon = wpet('r', 'dragon', DISPLAY.right - 40);
    const dog = wpet('d', 'dog', DISPLAY.right - 120);
    const { path } = showOffPath(dragon, dog, world(T0, [dragon, dog]));
    for (const p of path) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
});

describe('pair play in the director', () => {
  it('Play together off (social disabled): no pair games at all', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const mem = emptyDirectorMemory();
    mem.pairs['c|d'] = { ...pairMemory(mem, cat, dog, T0), rel };
    const off = jointCandidates('c', world(T0, [cat, dog]), mem, ctx(T0, { social: { ...defaultSocial(), enabled: false } }), mulberry32(1));
    expect(off).toEqual([]);
    const noRough = jointCandidates('c', world(T0, [cat, dog]), mem, ctx(T0, { social: { ...defaultSocial(), roughPlay: false } }), mulberry32(1));
    expect(noRough.map((c) => c.defId)).not.toContain('scuffle');
    expect(noRough.map((c) => c.defId)).not.toContain('pounce');
  });

  it('full screen or a meeting: no scuffle, pounce or show-off starts (same gates as solo big moves)', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const mem = emptyDirectorMemory();
    const key = Object.keys(recordJointStart(mem, cand('greet', [cat, dog], ['approacher', 'greeted']), world(T0, [cat, dog]), T0).pairs)[0];
    mem.pairs[key] = { ...pairMemory(mem, cat, dog, T0), rel };
    const pair = new Set(['scuffle', 'pounce', 'showOff']);
    let open = 0;
    for (let s = 1; s < 30; s++) {
      for (const over of [{ fullscreen: true }, { meeting: true }]) {
        for (const c of jointCandidates('c', world(T0, [cat, dog]), mem, ctx(T0, over), mulberry32(s))) expect(pair.has(c.defId), `${c.defId} with ${JSON.stringify(over)}`).toBe(false);
      }
      open += jointCandidates('c', world(T0, [cat, dog]), mem, ctx(T0), mulberry32(s)).filter((c) => pair.has(c.defId)).length;
    }
    expect(open).toBeGreaterThan(0);
  });

  it('reduced motion offers the scuffle (as a bump-and-giggle) but never the pounce', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const mem = emptyDirectorMemory();
    const key = Object.keys(recordJointStart(mem, cand('greet', [cat, dog], ['approacher', 'greeted']), world(T0, [cat, dog]), T0).pairs)[0];
    mem.pairs[key] = { ...pairMemory(mem, cat, dog, T0), rel };
    const ids = new Set<string>();
    for (let s = 1; s < 30; s++) for (const c of jointCandidates('c', world(T0, [cat, dog]), mem, ctx(T0, { reducedMotion: true }), mulberry32(s))) ids.add(c.defId);
    expect(ids.has('scuffle')).toBe(true);
    expect(ids.has('pounce')).toBe(false);
  });

  it('cooldowns and the after-contest rule: no second scuffle soon after one', () => {
    const cat = wpet('c', 'cat', 300);
    const dog = wpet('d', 'dog', 400);
    const w = world(T0, [cat, dog]);
    let mem = emptyDirectorMemory();
    const c = cand('scuffle', [cat, dog], ['instigator', 'partner']);
    mem = recordJointStart(mem, c, w, T0);
    mem = recordJointEnd(mem, c, w, T0 + 9000, { outcome: 'completed', contestDecided: true });
    const pm = pairMemory(mem, cat, dog, T0);
    const def = jointDef('scuffle')!;
    expect(antiLoopAllows(def, pm, mem, T0 + 10 * 60_000)).toBe(false); // cooldown and after-contest
    // the very next joint of the pair is never the same one (recency); once something else played and the cooldown passed, it may come back
    expect(antiLoopAllows(def, { ...pm, afterContest: false }, mem, T0 + def.cooldownMs + 60_000)).toBe(false);
    expect(antiLoopAllows(def, { ...pm, afterContest: false, recent: ['scuffle', 'greet'] }, mem, T0 + def.cooldownMs + 60_000)).toBe(true);
  });

  it('outcomes feed the relationship: a completed scuffle (make-up) grows fondness; a broken-up one only familiarity', () => {
    const def = jointDef('scuffle')!;
    const done = applyJointOutcome(rel, def, 'completed', T0, true);
    expect(done.fondness).toBeGreaterThan(rel.fondness);
    expect(done.rivalry).toBeGreaterThan(rel.rivalry);
    expect(done.jointCounts.scuffle).toBe(1);
    const broken = applyJointOutcome(rel, def, 'interrupted', T0);
    expect(broken.fondness).toBe(rel.fondness);
    expect(broken.familiarity).toBeGreaterThan(rel.familiarity);
  });
});

describe('state machine: fly a given path (show-off)', () => {
  const D: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 853 } };
  const env = (over: Partial<PetEnv> = {}): PetEnv => ({ displays: [D], width: 80, height: 80, walkSpeed: 50, runSpeed: 200, walkAround: true, sleepWhenIdle: false, idleToSleepMs: 60_000, chaseCursor: false, cursor: null, paused: false, ...over });

  it('clamps the path into the work area and lands on the floor', () => {
    let s: PetState = { ...createPet([D], { x: 300, y: floorY(D) }), mode: 'idle' };
    s = apply(s, { type: 'fly', id: 'scripted:fly', anim: 'fly', calm: 'flap', path: [{ x: 300, y: -500 }, { x: 9000, y: 400 }, { x: 700, y: floorY(D) }] }, env()).state;
    expect(isFlying(s)).toBe(true);
    const b = flightBounds(D, 80, 80);
    for (const p of s.trick!.path!) {
      expect(p.y).toBeGreaterThanOrEqual(b.top);
      expect(p.x).toBeLessThanOrEqual(b.right);
    }
    for (let i = 0; i < 2000 && s.mode !== 'idle'; i++) s = step(s, 33, env()).state;
    expect(s.y).toBe(floorY(D));
    expect(s.x).toBe(700);
  });

  it('without travel (reduced motion): the calm anim in place', () => {
    const s0: PetState = { ...createPet([D], { x: 300, y: floorY(D) }), mode: 'idle' };
    const s = apply(s0, { type: 'fly', id: 'scripted:fly', anim: 'fly', calm: 'flap', path: [{ x: 300, y: 200 }] }, env({ travelAllowed: false })).state;
    expect(isFlying(s)).toBe(false);
    expect(s.trick?.anim).toBe('flap');
    expect(s.x).toBe(300);
  });
});
