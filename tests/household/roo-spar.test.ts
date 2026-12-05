/**
 * Banjo's sparring match (household/roo-spar.ts) and his cursor shadow-box (behaviour/cursor-spar.ts): the state
 * machine's beats in order, the real kangaroo moves (tall guard, jabs, a push, the grapple, the hop away, the tail
 * kick at the air), every opponent in character, the gentle pat-a-cake, reduced motion, the time budget against the
 * hard stop, the anims every pet is asked for really reach its rig, the sounds, and the cursor detector's rules.
 */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { jointDef, type JointCandidate } from '../../src/shared/household/director.js';
import { startJoint, stepJoint, type JointAction, type JointRun, type PetActionOut } from '../../src/shared/household/joint.js';
import { SPAR_ANIMS, SPAR_MS, SPAR_REACT, SPAR_REACT_DEFAULT, SPAR_SFX, sparReact, sparWinner } from '../../src/shared/household/roo-spar.js';
import { SHARED_RIG_ANIMS, animForSpecies } from '../../src/shared/household/anim-for.js';
import { cueSfx } from '../../src/shared/household/joint-voice.js';
import { clipFor } from '../../src/shared/sound-map.js';
import { gentlePair } from '../../src/shared/household/chemistry.js';
import { SOCIAL } from '../../src/shared/household/social-generated.js';
import { ANIMS } from '../../src/shared/behaviour/vocab.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';
import { getTrick } from '../../src/shared/tricks/index.js';
import { SPAR_TRICKS } from '../../src/shared/tricks/spar.js';
import { SFX_IDS } from '../../src/renderer/voice/sfx.js';
import { CURSOR_SPAR_COOLDOWN_MS, CURSOR_SPAR_DWELL_MS, besideSide, initialCursorSpar, stepCursorSpar, type CursorSparInput, type CursorSparState } from '../../src/shared/behaviour/cursor-spar.js';
import type { World, WorldPet } from '../../src/shared/household/world.js';
import { Sim, world, wpet } from '../multi-pet/helpers.js';

const T0 = Date.UTC(2026, 11, 6, 1);
const TICK = 100;
const DEF = jointDef('scuffle')!;
const HARD_STOP_MS = SOCIAL.limits.runHardStopMul * DEF.durationMs[1];

function pet(id: string, species: string, x: number): WorldPet {
  if (SPECIES_IDS.includes(species as (typeof SPECIES_IDS)[number])) return wpet(id, species, x);
  return { ...wpet(id, 'cat', x), species, name: 'Stranger' };
}

function cand(roo: WorldPet, partner: WorldPet): JointCandidate {
  return { defId: 'scuffle', special: 'rooBoxing', pets: [roo.id, partner.id], roles: { [roo.id]: 'instigator', [partner.id]: 'partner' }, score: 1, durationMs: DEF.durationMs[0] };
}

/** A body sim whose pets never move (every walk times out): the slowest possible match. */
class StuckSim extends Sim {
  override apply(now: number, actions: PetActionOut[]): void {
    for (const a of actions) this.log.push({ at: now, petId: a.petId, action: a.action });
  }
}

function match(roo: WorldPet, partner: WorldPet, seed = 1, opts: { reducedMotion?: boolean; stuck?: boolean } = {}) {
  const rng = mulberry32(seed);
  let now = T0;
  const sim = opts.stuck ? new StuckSim(world(now, [roo, partner])) : new Sim(world(now, [roo, partner]));
  let r = startJoint(cand(roo, partner), sim.w, now, rng, { reducedMotion: opts.reducedMotion ?? false });
  sim.apply(now, r.actions);
  const runs: JointRun[] = r.run ? [r.run] : [];
  const worlds: World[] = [sim.w];
  let run = r.run;
  while (run) {
    now += TICK;
    const w = sim.advance(now, TICK);
    worlds.push(w);
    r = stepJoint(run, w, now, rng);
    sim.apply(now, r.actions);
    run = r.run;
    if (run) runs.push(run);
  }
  const acts = (id: string) => sim.log.filter((l) => l.petId === id).map((l) => ({ at: l.at, a: l.action }));
  const anims = (id: string) => acts(id).flatMap(({ a }) => (a.type === 'anim' ? [a.anim] : []));
  const fx = (id: string) => acts(id).flatMap(({ a }) => (a.type === 'fx' ? [a.trick] : []));
  const of = <T extends JointAction['type']>(id: string, type: T) => acts(id).flatMap(({ at, a }) => (a.type === type ? [{ at, a: a as Extract<JointAction, { type: T }> }] : []));
  const phases = runs.map((x) => x.phase).filter((p, i, all) => all[i - 1] !== p);
  return { end: r.end, elapsed: now - T0, runs, phases, anims, fx, of, sim, worlds, last: runs[runs.length - 1] };
}

const FULL = ['in', 'guard', 'jab', 'push', 'clinch', 'break', 'guard2', 'kick', 'in2', 'flurry', 'bell', 'win', 'makeup'];
const GENTLE = ['in', 'guard', 'jab', 'push', 'break', 'guard2', 'in2', 'flurry', 'bell', 'win', 'makeup'];

describe("Banjo's sparring match: the beats", () => {
  it('plays the whole match in order: square up, jabs, a push, the grapple, a hop away, the tail kick, a flurry, the bell, a winner pose, make-up', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('d', 'dog', 600));
    expect(r.end?.outcome).toBe('completed');
    expect(r.end?.contestDecided).toBe(false); // the winner is only a pose: no rivalry from a play match
    expect(r.phases).toEqual(FULL);
    expect(r.anims('k')).toEqual(expect.arrayContaining(['sparGuard', 'sparJab', 'sparPush', 'sparClinch', 'sparKick', 'sniff']));
    expect(r.fx('k').filter((f) => f.startsWith('sparbell'))).toEqual(['sparbell', 'sparbell2', 'sparbell', 'sparbell3']);
    expect(r.fx('k')).toEqual(expect.arrayContaining(['sparpunch', 'sparkick', 'hearts']));
    expect(r.fx('k')).not.toContain('scuffle'); // no dust-cloud fight
    // ends well inside the hard stop
    expect(r.elapsed).toBeLessThan(HARD_STOP_MS - 1000);
  });

  it('the kick comes once, in round 2, with the partner a body length away (it lands on air)', () => {
    for (const sp of ['dog', 'cat', 'duck', 'kangaroo', 'penguin', 'dragon', 'frog', 'slime', 'mystery']) {
      const r = match(wpet('k', 'kangaroo', 300), pet('p', sp, 600), 3);
      const kicks = r.anims('k').filter((a) => a === 'sparKick');
      expect(kicks.length, sp).toBe(1);
      const kickRun = r.runs.find((x) => x.phase === 'kick')!;
      expect(kickRun.data.round, sp).toBe(2);
      const w = r.worlds[Math.round((kickRun.phaseAt - T0) / TICK)];
      const k = w.pets.find((x) => x.id === 'k')!;
      const p = w.pets.find((x) => x.id === 'p')!;
      expect(Math.abs(k.x - p.x) - (k.width + p.width) / 2, sp).toBeGreaterThan(0.5 * k.width);
    }
  });

  it('nobody is hit: during jabs, pushes and the grapple the bodies are a hand apart (a body is about half its box)', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('c', 'cat', 700), 2);
    for (const phase of ['jab', 'push', 'clinch', 'flurry']) {
      const run = r.runs.find((x) => x.phase === phase)!;
      const w = r.worlds[Math.round((run.phaseAt - T0) / TICK)];
      const [k, c] = ['k', 'c'].map((id) => w.pets.find((x) => x.id === id)!);
      const gap = Math.abs(k.x - c.x) - (k.width + c.width) / 2;
      expect(gap, phase).toBeGreaterThan(-0.45 * k.width);
      expect(gap, phase).toBeLessThan(0);
    }
  });

  it('hops away between rounds (he cannot step back: a bound away, then he faces the partner again)', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('d', 'duck', 600), 4);
    const brk = r.runs.find((x) => x.phase === 'break')!;
    const goTo = r.of('k', 'goTo').find((g) => g.at === brk.phaseAt)!;
    expect(goTo.a.x).toBeLessThan(r.worlds[Math.round((brk.phaseAt - T0) / TICK)].pets.find((p) => p.id === 'k')!.x);
    const g2 = r.runs.find((x) => x.phase === 'guard2')!;
    expect(r.of('k', 'face').some((f) => f.at === g2.phaseAt && f.a.toward === 'd')).toBe(true);
  });

  it('every beat lasts as long as the anims it queues, so the partner stays in step', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('c', 'cat', 600), 5);
    for (const id of ['k', 'c']) {
      // per pet, anims queued at one tick never outlast the time to the next phase change
      const byTick = new Map<number, number>();
      for (const { at, a } of r.of(id, 'anim')) byTick.set(at, (byTick.get(at) ?? 0) + a.holdMs);
      const changes = r.runs.map((x) => x.phaseAt).filter((t, i, all) => all[i - 1] !== t);
      for (const [at, hold] of byTick) {
        const next = changes.find((t) => t > at) ?? Infinity;
        if (next === Infinity) continue;
        expect(hold, `${id} at ${at - T0}`).toBeLessThanOrEqual(next - at + TICK);
      }
    }
  });

  it("each pet's effects come before its anims in a beat (the household queues them in order: a bell behind an anim rings late)", () => {
    for (const sp of ['dog', 'cat', 'lyrebird', 'kangaroo']) {
      const r = match(wpet('k', 'kangaroo', 300), wpet('p', sp, 600), 15);
      for (const id of ['k', 'p']) {
        const log = r.sim.log.filter((l) => l.petId === id);
        for (const at of new Set(log.map((l) => l.at))) {
          const types = log.filter((l) => l.at === at).map((l) => l.action.type);
          const lastFx = types.lastIndexOf('fx');
          const firstAnim = types.indexOf('anim');
          if (lastFx >= 0 && firstAnim >= 0) expect(lastFx, `${sp} ${id} at ${at - T0}: ${types.join(',')}`).toBeLessThan(firstAnim);
        }
      }
    }
  });

  it('a walk that never arrives still ends the match well before the hard stop', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('d', 'dog', 1200), 6, { stuck: true });
    expect(r.phases).toEqual(FULL);
    expect(r.elapsed).toBeLessThan(HARD_STOP_MS - 500);
    const worst = SPAR_MS.inMax + SPAR_MS.guard + SPAR_MS.jab + SPAR_MS.push + SPAR_MS.clinch + SPAR_MS.breakMax + SPAR_MS.guard2 + SPAR_MS.kick + SPAR_MS.in2Max + SPAR_MS.flurry + SPAR_MS.bell + SPAR_MS.win + SPAR_MS.makeup;
    expect(worst).toBeLessThan(HARD_STOP_MS - 1500);
  });

  it('backed against a wall, the partner hops aside so the kick still lands on air', () => {
    const r = match(wpet('k', 'kangaroo', 40), wpet('d', 'dog', 140), 7);
    const kickRun = r.runs.find((x) => x.phase === 'kick')!;
    const w = r.worlds[Math.round((kickRun.phaseAt - T0) / TICK)];
    const [k, d] = ['k', 'd'].map((id) => w.pets.find((x) => x.id === id)!);
    expect(Math.abs(k.x - d.x) - 64).toBeGreaterThan(0.5 * 64);
  });

  it('reduced motion: the bump-and-giggle in place, no sparring moves, no travel', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('c', 'cat', 600), 1, { reducedMotion: true });
    expect(r.end?.outcome).toBe('completed');
    expect(r.anims('k').some((a) => a.startsWith('spar'))).toBe(false);
    expect(r.of('k', 'goTo')).toEqual([]);
  });
});

describe('every opponent plays along in character', () => {
  it('the cat bats back with a paw, and always wins (then grooms, as if nothing happened)', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('c', 'cat', 600), 8);
    expect(r.anims('c')).toContain('refusePush');
    expect(r.last.data.winner).toBe('c');
    expect(r.anims('c')).toContain('groom');
    expect(r.anims('k')).toContain('bow'); // Banjo is a good sport
  });

  it('the duck flaps and quacks', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('d', 'duck', 600), 9);
    expect(r.anims('d').filter((a) => a === 'flap').length).toBeGreaterThanOrEqual(3);
    const cues = r.of('d', 'voice').map((v) => v.a.cue);
    expect(cues).toContain('excited');
    const id = cueSfx('duck', 'excited');
    expect(id && (clipFor('duck', id, () => 0) ?? '')).toMatch(/^duck\/(quack|honk|squeak)/);
  });

  it('the corgi play-bows', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('g', 'dog', 600), 10);
    expect(r.anims('g').filter((a) => a === 'bow').length).toBeGreaterThanOrEqual(3);
    expect(r.of('g', 'voice').length).toBeGreaterThanOrEqual(2);
  });

  it('Echo the lyrebird copies the foot thump in its own voice', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('e', 'lyrebird', 600), 11);
    const copies = r.of('e', 'mimic');
    expect(copies.length).toBeGreaterThanOrEqual(2);
    for (const c of copies) expect(c.a.sfx).toBe(SPAR_SFX.thump);
    // each copy comes right after Banjo's own thump
    const thumps = r.of('k', 'sfx').filter((s) => s.a.id === SPAR_SFX.thump).map((s) => s.at);
    expect(thumps.length).toBeGreaterThanOrEqual(1);
    expect(copies[0].at).toBe(thumps[0]);
  });

  it('another kangaroo spars back, move for move', () => {
    const r = match(wpet('k', 'kangaroo', 300), wpet('j', 'kangaroo', 600), 12);
    expect(r.anims('j')).toEqual(expect.arrayContaining(['sparGuard', 'sparJab', 'sparPush', 'sparClinch']));
    expect(r.anims('j')).not.toContain('sparKick'); // the kick is Banjo's, once
  });

  it('a gentle partner (hamster, guinea pig, bunny, Echo) gets pat-a-cake: no grapple, no kick, and the little one wins', () => {
    for (const sp of ['hamster', 'guineapig', 'bunny', 'lyrebird']) {
      const r = match(wpet('k', 'kangaroo', 300), wpet('h', sp, 600), 13);
      expect(r.phases, sp).toEqual(GENTLE);
      expect(r.anims('k'), sp).not.toContain('sparClinch');
      expect(r.anims('k'), sp).not.toContain('sparKick');
      expect(r.last.data.winner, sp).toBe('h');
      expect(gentlePair('kangaroo', sp), sp).toBe(true);
    }
  });

  it('every species and a stranger: completes in time, and every anim either pet is asked for reaches its rig as is', () => {
    for (const sp of [...SPECIES_IDS, 'mystery']) {
      for (const seed of [1, 2, 3]) {
        const r = match(wpet('k', 'kangaroo', 300), pet('p', sp, 640), seed);
        expect(r.end?.outcome, sp).toBe('completed');
        expect(r.phases.at(-1), sp).toBe('makeup');
        expect(r.elapsed, sp).toBeLessThan(HARD_STOP_MS - 1000);
        for (const [id, species] of [['k', 'kangaroo'], ['p', sp]] as const) {
          // (the make-up sniff is the shared scuffle beat: household maps it as it always has)
          for (const a of r.anims(id).filter((x) => x !== 'sniff')) {
            expect(ANIMS as readonly string[], `${sp} ${id} ${a}`).toContain(a);
            expect(animForSpecies(species, a), `${sp} ${id} ${a}`).toBe(a);
          }
        }
        // sounds in both voices
        expect(r.of('k', 'voice').length + r.of('k', 'sfx').length, sp).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('the reaction table names only anims the species draws (no silent fallback to "happy")', () => {
    for (const [sp, r] of Object.entries(SPAR_REACT)) for (const a of [r.ready, r.dodge, r.answer, r.win]) expect(animForSpecies(sp, a), `${sp} ${a}`).toBe(a);
    for (const a of [SPAR_REACT_DEFAULT.ready, SPAR_REACT_DEFAULT.dodge, SPAR_REACT_DEFAULT.answer, SPAR_REACT_DEFAULT.win]) expect(SHARED_RIG_ANIMS).toContain(a);
    expect(sparReact('mystery')).toBe(SPAR_REACT_DEFAULT);
    for (const sp of SPECIES_IDS) expect(SPAR_REACT[sp], sp).toBeDefined();
  });

  it('winners: the cat and a gentle partner always win; otherwise either, or a draw', () => {
    expect(sparWinner('k', 'c', 'cat', false, () => 0.9)).toBe('c');
    expect(sparWinner('k', 'h', 'hamster', true, () => 0.3)).toBe('h');
    expect(sparWinner('k', 'd', 'dog', false, () => 0.1)).toBeNull();
    expect(sparWinner('k', 'd', 'dog', false, () => 0.3)).toBe('k');
    expect(sparWinner('k', 'd', 'dog', false, () => 0.8)).toBe('d');
  });
});

describe('sparring anims, effects and sounds', () => {
  it('sparring anims are Banjo-only: other species get a fallback they draw', () => {
    for (const a of SPAR_ANIMS) {
      expect(animForSpecies('kangaroo', a)).toBe(a);
      for (const sp of SPECIES_IDS.filter((s) => s !== 'kangaroo')) expect(animForSpecies(sp, a), `${sp} ${a}`).not.toMatch(/^spar/);
    }
  });

  it('the effects are hidden tricks with their sounds: the punch-thump, the bell, the foot thump', () => {
    const sounds: Record<string, string[]> = {};
    for (const t of SPAR_TRICKS) {
      expect(getTrick(t.id)?.hidden, t.id).toBe(true);
      const heard: string[] = [];
      const later: (() => void)[] = [];
      t.run({
        pet: { x: 100, y: 100, width: 64, height: 64, cx: 132, cy: 132, feetY: 164, facing: 1 },
        view: { width: 800, height: 600 },
        scale: 1,
        quips: [],
        rng: mulberry32(1),
        spawn: () => {},
        sticker: () => {},
        ball: () => {},
        bubble: () => {},
        petTransform: () => {},
        shake: () => {},
        after: (_ms, fn) => later.push(fn),
        fetchTarget: () => {},
        species: 'kangaroo',
        mouth: { x: 150, y: 120 },
        sound: (id) => heard.push(id),
        bubbleWrap: () => {},
        disco: () => {},
        runTrick: () => {},
      });
      while (later.length) later.shift()!();
      sounds[t.id] = heard;
      for (const id of heard) expect(SFX_IDS as readonly string[], `${t.id} ${id}`).toContain(id);
    }
    expect(sounds.sparbell).toEqual(['bell']);
    expect(sounds.sparbell3).toEqual(['bell', 'bell', 'bell']);
    expect(sounds.sparpunch).toContain('roo-punch');
    expect(sounds.sparkick).toContain('thump');
    expect(sounds.cursorspar).toContain('roo-punch');
  });

  it("Banjo's match sounds are his own (huff, grunt, thump) plus the new punch-thump and bell", () => {
    for (const id of Object.values(SPAR_SFX)) expect(SFX_IDS as readonly string[], id).toContain(id);
    const r = match(wpet('k', 'kangaroo', 300), wpet('d', 'dog', 600), 14);
    const ids = new Set(r.of('k', 'sfx').map((s) => s.a.id));
    expect([...ids].sort()).toEqual(['roo-chuff', 'roo-huff', 'thump']);
    // keeps it charming: a handful of Banjo sounds per match, not a sound per frame
    expect(r.of('k', 'sfx').length + r.of('k', 'voice').length).toBeLessThanOrEqual(10);
  });

  it('rarity: the match rides the scuffle (30 min pair cooldown); rooBoxing stays a species moment', () => {
    expect(DEF.cooldownMs).toBeGreaterThanOrEqual(30 * 60_000);
    const sp = SOCIAL.specials.find((s) => s.id === 'rooBoxing')!;
    expect(sp.base).toBe('scuffle');
    expect(sp.roles?.kangaroo).toBe('instigator');
  });
});

describe('the cursor shadow-box detector', () => {
  const PET = { x: 500, y: 800, width: 64, height: 64 };
  const beside = { x: 560, y: 770 };
  function feed(s: CursorSparState, from: number, to: number, cursor: { x: number; y: number } | null, opts: Partial<CursorSparInput> = {}, rng = () => 0) {
    let fired: { at: number; side: number } | null = null;
    for (let now = from; now <= to; now += 500) {
      const r = stepCursorSpar(s, { now, cursor, pet: PET, allowed: true, ...opts }, rng);
      s = r.state;
      if (r.fire && !fired) fired = { at: now, side: r.fire };
    }
    return { s, fired };
  }

  it('beside him, at his height, not on his body', () => {
    expect(besideSide(beside, PET)).toBe(1);
    expect(besideSide({ x: 440, y: 790 }, PET)).toBe(-1);
    expect(besideSide({ x: 505, y: 780 }, PET)).toBe(0); // on the body: a pat or a tap, never a target
    expect(besideSide({ x: 560, y: 600 }, PET)).toBe(0); // far above
    expect(besideSide({ x: 800, y: 780 }, PET)).toBe(0); // too far
  });

  it('fires after the cursor sits still beside him for the dwell, facing it', () => {
    const { fired } = feed(initialCursorSpar(), T0, T0 + 6000, beside);
    expect(fired?.side).toBe(1);
    expect(fired!.at - T0).toBeGreaterThanOrEqual(CURSOR_SPAR_DWELL_MS);
  });

  it('a moving cursor never lingers', () => {
    let s = initialCursorSpar();
    for (let i = 0; i < 20; i++) {
      const r = stepCursorSpar(s, { now: T0 + i * 500, cursor: { x: 560 + (i % 2) * 60, y: 770 }, pet: PET, allowed: true }, () => 0);
      expect(r.fire).toBeNull();
      s = r.state;
    }
  });

  it('once per cooldown, one roll per linger, and only when allowed', () => {
    const first = feed(initialCursorSpar(), T0, T0 + 4000, beside);
    expect(first.fired).not.toBeNull();
    // same linger, long after: no second go
    expect(feed(first.s, T0 + 4500, T0 + 20_000, beside).fired).toBeNull();
    // a new linger inside the cooldown: no
    const away = feed(first.s, T0 + 21_000, T0 + 21_000, null).s;
    expect(feed(away, T0 + 22_000, T0 + 30_000, beside).fired).toBeNull();
    // after the cooldown: yes
    const later = feed(away, T0 + CURSOR_SPAR_COOLDOWN_MS + 5000, T0 + CURSOR_SPAR_COOLDOWN_MS + 10_000, beside);
    expect(later.fired).not.toBeNull();
    // a lost roll uses up that linger
    expect(feed(initialCursorSpar(), T0, T0 + 20_000, beside, {}, () => 0.99).fired).toBeNull();
    // not allowed (busy, asleep, reduced motion…): never, but the linger can still count once he is free
    const busy = feed(initialCursorSpar(), T0, T0 + 6000, beside, { allowed: false });
    expect(busy.fired).toBeNull();
    expect(feed(busy.s, T0 + 6500, T0 + 7000, beside).fired).not.toBeNull();
  });
});
