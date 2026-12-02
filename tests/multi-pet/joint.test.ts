import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { jointDef, type JointCandidate } from '../../src/shared/household/director.js';
import { interruptJoint, startJoint, stepJoint, type JointRun } from '../../src/shared/household/joint.js';
import { DISPLAY, Sim, world, wpet } from './helpers.js';
import type { WorldPet } from '../../src/shared/household/world.js';

const T0 = Date.UTC(2026, 11, 2, 9);
const TICK = 100;

function cand(defId: string, pets: [WorldPet, WorldPet], roles: [string, string], special: string | null = null, durationMs?: number): JointCandidate {
  const def = jointDef(defId)!;
  return { defId, special, pets: [pets[0].id, pets[1].id], roles: { [pets[0].id]: roles[0], [pets[1].id]: roles[1] }, score: 1, durationMs: durationMs ?? def.durationMs[0] };
}

/** Run a JointRun to its end in the body sim. */
function play(c: JointCandidate, pets: WorldPet[], seed: number, opts: { reducedMotion?: boolean } = {}) {
  const rng = mulberry32(seed);
  let now = T0;
  const sim = new Sim(world(now, pets));
  let r = startJoint(c, sim.w, now, rng, { reducedMotion: opts.reducedMotion ?? false });
  sim.apply(now, r.actions);
  let banter = r.banter ? 1 : 0;
  let run: JointRun | null = r.run;
  let steps = 0;
  while (run && steps < 20_000) {
    now += TICK;
    const w = sim.advance(now, TICK);
    r = stepJoint(run, w, now, rng);
    sim.apply(now, r.actions);
    if (r.banter) banter++;
    run = r.run;
    steps++;
  }
  return { end: r.end, sim, banter, elapsed: now - T0 };
}

const P1: { id: string; roles: [string, string]; species: [string, string]; asleepB?: boolean }[] = [
  { id: 'greet', roles: ['approacher', 'greeted'], species: ['cat', 'dog'] },
  { id: 'tag', roles: ['it', 'runner'], species: ['dog', 'bunny'] },
  { id: 'followLeader', roles: ['leader', 'follower'], species: ['dog', 'frog'] },
  { id: 'stareContest', roles: ['a', 'b'], species: ['dog', 'frog'] },
  { id: 'copycat', roles: ['performer', 'mimic'], species: ['dog', 'cat'] },
  { id: 'napNear', roles: ['settler', 'napper'], species: ['cat', 'dog'], asleepB: true },
];

describe('JointRun (SPEC §3.3–3.5)', () => {
  for (const b of P1) {
    it(`28. ${b.id} reaches its end beat from a seeded start (20 seeds, both motion settings)`, () => {
      for (let seed = 1; seed <= 20; seed++) {
        for (const rm of [false, true]) {
          const pets = [wpet('p_a', b.species[0], 300 + seed * 7), wpet('p_b', b.species[1], 600, { asleep: b.asleepB ?? false })];
          const def = jointDef(b.id)!;
          const { end, sim, banter, elapsed } = play(cand(b.id, [pets[0], pets[1]], b.roles), pets, seed, { reducedMotion: rm });
          expect(end?.outcome, `${b.id} seed ${seed} rm ${rm}`).toBe('completed');
          expect(elapsed).toBeLessThanOrEqual(1.5 * def.durationMs[1] + 3000);
          // every travel target stays on the pets' own display
          for (const l of sim.log) if (l.action.type === 'goTo') expect(l.action.x).toBeGreaterThanOrEqual(DISPLAY.left + 32), expect(l.action.x).toBeLessThanOrEqual(DISPLAY.right - 32);
          // reduced motion: no travel for greet, tag and followLeader
          if (rm && b.id !== 'stareContest' && b.id !== 'napNear') expect(sim.log.some((l) => l.action.type === 'goTo')).toBe(false);
          // every pet is handed back
          for (const id of ['p_a', 'p_b']) expect(sim.log.some((l) => l.petId === id && l.action.type === 'release')).toBe(true);
          if (def.banter && !b.asleepB) expect(banter).toBeGreaterThanOrEqual(1);
        }
      }
    });
  }

  it('napNear never wakes a pet that is already asleep (no anim for it, only the shared breath)', () => {
    const pets = [wpet('p_a', 'cat', 300, { needs: { tiredness: 1, boredom: 0, affection: 0.3, curiosity: 0.2 } }), wpet('p_b', 'dog', 700, { asleep: true })];
    const { sim, banter } = play(cand('napNear', [pets[0], pets[1]], ['settler', 'napper'], null, 120_000), pets, 4);
    expect(sim.log.filter((l) => l.petId === 'p_b' && (l.action.type === 'anim' || l.action.type === 'goTo'))).toEqual([]);
    const syncs = sim.log.filter((l) => l.action.type === 'sync' && l.action.sync);
    expect(new Set(syncs.map((l) => l.petId))).toEqual(new Set(['p_a', 'p_b']));
    const t0s = new Set(syncs.map((l) => (l.action.type === 'sync' ? l.action.sync!.t0 : 0)));
    expect(t0s.size).toBe(1);
    expect(banter).toBe(0); // no banter once the partner sleeps
  });

  it('29. an interrupt on any participant ends the run for all, with graceful exits for the others', () => {
    for (const b of P1) {
      const rng = mulberry32(9);
      const pets = [wpet('p_a', b.species[0], 300), wpet('p_b', b.species[1], 700)];
      const sim = new Sim(world(T0, pets));
      let now = T0;
      let r = startJoint(cand(b.id, [pets[0], pets[1]], b.roles), sim.w, now, rng, { reducedMotion: false });
      sim.apply(now, r.actions);
      for (let i = 0; i < 15 && r.run; i++) {
        now += TICK;
        r = stepJoint(r.run, sim.advance(now, TICK), now, rng);
        sim.apply(now, r.actions);
      }
      if (!r.run) continue;
      const x = interruptJoint(r.run, 'p_a', sim.w);
      expect(x.run).toBeNull();
      expect(x.end).toEqual({ outcome: 'interrupted' });
      const forB = x.actions.filter((a) => a.petId === 'p_b');
      expect(forB.some((a) => a.action.type === 'anim' && (a.action.anim === 'sit' || a.action.anim === 'shrug'))).toBe(true);
      expect(forB.some((a) => a.action.type === 'release')).toBe(true);
      expect(x.actions.some((a) => a.petId === 'p_a')).toBe(false);
      // shy: no graceful beat
      expect(interruptJoint(r.run, 'p_a', sim.w, false).actions.some((a) => a.action.type === 'anim')).toBe(false);
    }
  });

  it('30. catDogChase always ends with the cat as the winner, grooming, and the dog flopped', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const pets = [wpet('p_c', 'cat', 200 + seed * 13), wpet('p_d', 'dog', 900 - seed * 5)];
      const c: JointCandidate = { defId: 'tag', special: 'catDogChase', pets: ['p_c', 'p_d'], roles: { p_c: 'runner', p_d: 'it' }, score: 1, durationMs: 10_000 + seed * 200 };
      const { end, sim } = play(c, pets, seed);
      expect(end?.outcome).toBe('completed');
      const catAnims = sim.log.filter((l) => l.petId === 'p_c' && l.action.type === 'anim').map((l) => (l.action.type === 'anim' ? l.action.anim : ''));
      const dogAnims = sim.log.filter((l) => l.petId === 'p_d' && l.action.type === 'anim').map((l) => (l.action.type === 'anim' ? l.action.anim : ''));
      expect(catAnims[catAnims.length - 1]).toBe('groom');
      expect(dogAnims.slice(-2)).toEqual(['tumble', 'happy']);
      expect(end?.lastIt).toBe('p_d');
    }
  });

  it('tag: at most 3 role swaps per round; the pet that ended as "it" is reported', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const pets = [wpet('p_a', 'dog', 300), wpet('p_b', 'bunny', 380)];
      const { end, sim } = play(cand('tag', [pets[0], pets[1]], ['it', 'runner'], null, 20_000), pets, seed);
      const boops = sim.log.filter((l) => l.action.type === 'squash').length;
      expect(boops).toBeLessThanOrEqual(3);
      expect(['p_a', 'p_b']).toContain(end?.lastIt);
    }
  });

  it('stareContest: blinks suppressed during the stare, a decided contest; catJudgeOff is a tie with a mutual groom', () => {
    const pets = [wpet('p_a', 'dog', 300), wpet('p_b', 'frog', 500)];
    const { end, sim } = play(cand('stareContest', [pets[0], pets[1]], ['a', 'b']), pets, 3);
    expect(sim.log.some((l) => l.action.type === 'suppress' && l.action.what.includes('blink'))).toBe(true);
    expect(end?.contestDecided).toBe(true);
    const cats = [wpet('p_a', 'cat', 300), wpet('p_b', 'cat', 500)];
    const j = play(cand('stareContest', [cats[0], cats[1]], ['a', 'b'], 'catJudgeOff'), cats, 3);
    expect(j.end?.contestDecided).toBe(false);
    for (const id of ['p_a', 'p_b']) expect(j.sim.log.some((l) => l.petId === id && l.action.type === 'anim' && l.action.anim === 'groom')).toBe(true);
  });

  it('copycat: a mimic without the move shrugs and waves (the slime spins)', () => {
    const pets = [wpet('p_a', 'dog', 300), wpet('p_b', 'slime', 420)];
    const { sim } = play(cand('copycat', [pets[0], pets[1]], ['performer', 'mimic']), pets, 5);
    const performed = sim.log.find((l) => l.petId === 'p_a' && l.action.type === 'anim');
    const mimic = sim.log.filter((l) => l.petId === 'p_b' && l.action.type === 'anim').map((l) => (l.action.type === 'anim' ? l.action.anim : ''));
    expect(performed).toBeDefined();
    const move = performed!.action.type === 'anim' ? performed!.action.anim : '';
    if (mimic[0] === 'shrug') expect(mimic[1]).toBe('spin');
    else expect(mimic[0]).toBe(move);
  });

  it('penguinBow: the penguin bows, the partner answers in its own way', () => {
    const pets = [wpet('p_a', 'penguin', 300), wpet('p_b', 'duck', 600)];
    const { sim } = play(cand('greet', [pets[0], pets[1]], ['approacher', 'greeted'], 'penguinBow'), pets, 2);
    expect(sim.log.some((l) => l.petId === 'p_a' && l.action.type === 'anim' && l.action.anim === 'bow')).toBe(true);
    expect(sim.log.some((l) => l.petId === 'p_b' && l.action.type === 'anim' && l.action.anim === 'peck')).toBe(true);
  });

  it('duckWaddleLine: followers waddle, then the style is cleared', () => {
    const pets = [wpet('p_d', 'duck', 500), wpet('p_c', 'cat', 420)];
    const { sim } = play(cand('followLeader', [pets[0], pets[1]], ['leader', 'follower'], 'duckWaddleLine'), pets, 6);
    const styles = sim.log.filter((l) => l.petId === 'p_c' && l.action.type === 'gaitStyle').map((l) => (l.action.type === 'gaitStyle' ? l.action.style : 'x'));
    expect(styles[0]).toBe('waddle');
    expect(styles[styles.length - 1]).toBeNull();
  });
});
