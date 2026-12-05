import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { refill, type BudgetState } from '../../src/shared/behaviour/budget.js';
import {
  decide,
  emptyDirectorMemory,
  introductionDue,
  jointCandidates,
  jointDef,
  playTogether,
  recordJointEnd,
  recordJointStart,
  recordPick,
  type DirectorMemory,
} from '../../src/shared/household/director.js';
import { spendForJoint } from '../../src/shared/household/budget-joint.js';
import { pairKey } from '../../src/shared/household/ids.js';
import { defaultSocial } from '../../src/shared/settings.js';
import { ctx, world, wpet } from './helpers.js';
import type { WorldPet } from '../../src/shared/household/world.js';
import type { Rng } from '../../src/shared/state-machine.js';

const SOLO = [
  { id: 'wander', score: 1 },
  { id: 'loaf', score: 0.9 },
  { id: 'groom', score: 0.7 },
  { id: 'sniffAbout', score: 0.6 },
];
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 2, 9);

function randomNeeds(rng: Rng): WorldPet['needs'] {
  return { tiredness: rng(), boredom: rng(), affection: rng(), curiosity: rng() };
}

interface SimEvent {
  at: number;
  defId: string;
  category: string;
  pair: string;
  end: number;
}

/** A familiar, introduced pair so every P1 joint is reachable. */
function familiarMem(): DirectorMemory {
  const mem = emptyDirectorMemory();
  mem.pairs[pairKey('p_a', 'p_b')] = {
    rel: { familiarity: 0.5, fondness: 0.5, playfulness: 0.6, rivalry: 0, lastJointAt: 0, jointCounts: {}, introduced: true, since: 0, presenceDay: '', presenceToday: 0, lastIt: null },
    recent: [],
    starts: [],
    playStreak: 0,
    afterContest: false,
    lastPlayedAt: {},
  };
  return mem;
}

/** Decision points for a 2-pet household; returns the joint log and pick counts. */
function simulate(seed: number, picks: number, opts: { pets?: [string, string]; ctxOver?: Parameters<typeof ctx>[1]; stepMs?: [number, number] } = {}) {
  const rng = mulberry32(seed);
  const [sa, sb] = opts.pets ?? ['cat', 'dog'];
  let mem = familiarMem();
  let now = T0;
  let budget: BudgetState = ctx(now).budget;
  const log: SimEvent[] = [];
  let joint = 0;
  let total = 0;
  const [lo, hi] = opts.stepMs ?? [20_000, 240_000];
  for (let i = 0; i < picks; i++) {
    now += lo + Math.floor(rng() * (hi - lo));
    budget = refill(budget, now);
    const self = i % 2 === 0 ? 'p_a' : 'p_b';
    const a = wpet('p_a', sa, 400, { needs: randomNeeds(rng), mood: rng() < 0.2 ? 'playful' : 'content' });
    const b = wpet('p_b', sb, 400 + 64 * (1 + rng() * 4), { needs: randomNeeds(rng), asleep: rng() < 0.15 });
    if (self === 'p_b') b.asleep = false;
    const w = world(now, [a, b]);
    const c = { ...ctx(now, opts.ctxOver), budget };
    const d = decide(self, SOLO, w, mem, c, rng);
    total++;
    if (d.kind === 'joint') {
      joint++;
      const def = jointDef(d.joint.defId)!;
      mem = recordJointStart(mem, d.joint, w, now);
      budget = spendForJoint(budget, def, now);
      const end = now + d.joint.durationMs;
      log.push({ at: now, defId: def.id, category: def.category, pair: pairKey('p_a', 'p_b'), end });
      now = end;
      mem = recordJointEnd(mem, d.joint, w, now, { outcome: 'completed' });
    }
    mem = recordPick(mem, self, d.kind === 'joint');
  }
  return { log, joint, total, mem };
}

describe('social director (SPEC §3.3)', () => {
  it('11/18. across 10,000 decision points the same joint never happens twice in a row for a pair (copycat never follows copycat)', () => {
    const { log } = simulate(11, 10_000);
    expect(log.length).toBeGreaterThan(100);
    for (let i = 1; i < log.length; i++) expect(log[i].defId).not.toBe(log[i - 1].defId);
  });

  it('12. the joint share settles near the 0.2 target (socialGain)', () => {
    const { joint, total } = simulate(12, 2000);
    const share = joint / total;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.25);
  });

  it('13. cooldowns, the 60 s household gap, ≤ 3 per pair per 30 min, ≤ 2 contests per hour', () => {
    const { log } = simulate(13, 6000, { stepMs: [5_000, 40_000] });
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      if (i > 0) expect(e.at - log[i - 1].end).toBeGreaterThanOrEqual(60_000);
      const def = jointDef(e.defId)!;
      const prevSame = [...log.slice(0, i)].reverse().find((x) => x.defId === e.defId);
      if (prevSame) expect(e.at - prevSame.at).toBeGreaterThanOrEqual(def.cooldownMs);
      expect(log.filter((x) => x.at <= e.at && e.at - x.at < 30 * MIN).length).toBeLessThanOrEqual(3);
      if (e.category === 'contest') expect(log.filter((x) => x.category === 'contest' && x.at <= e.at && e.at - x.at < 60 * MIN).length).toBeLessThanOrEqual(2);
    }
  });

  it('14. after 2 play joints the next is rest or contact; after a contest the next is not a contest', () => {
    let streaks = 0;
    let contests = 0;
    for (const seed of [14, 15, 16]) {
      const { log } = simulate(seed, 6000, { stepMs: [5_000, 60_000] });
      for (let i = 2; i < log.length; i++) {
        if (log[i - 1].category === 'play' && log[i - 2].category === 'play') {
          streaks++;
          expect(['rest', 'contact']).toContain(log[i].category);
        }
        if (log[i - 1].category === 'contest') {
          contests++;
          expect(log[i].category).not.toBe('contest');
        }
      }
    }
    // the rules were exercised, not vacuous
    expect(streaks).toBeGreaterThan(0);
    expect(contests).toBeGreaterThan(0);
  });

  it('15. gates: no roughPlay joint without roughPlay, no travel when travel is off or the user is active, no setPiece without a token', () => {
    const roughIds = new Set(['tag']);
    const noRough = simulate(21, 3000, { ctxOver: { social: { ...defaultSocial(), roughPlay: false } } });
    expect(noRough.log.some((e) => roughIds.has(e.defId))).toBe(false);
    const noTravel = simulate(22, 3000, { ctxOver: { travelAllowed: false } });
    expect(noTravel.log.some((e) => jointDef(e.defId)!.gates.includes('travel'))).toBe(false);
    const active = simulate(23, 3000, { ctxOver: { activity: 'active' } });
    expect(active.log.some((e) => jointDef(e.defId)!.tier === 'motion' || jointDef(e.defId)!.gates.includes('travel'))).toBe(false);
    const rm = simulate(24, 3000, { ctxOver: { reducedMotion: true } });
    expect(rm.log.some((e) => e.defId === 'tag')).toBe(false);
    const off = simulate(25, 1000, { ctxOver: { social: { ...defaultSocial(), enabled: false } } });
    expect(off.joint).toBe(0);
    const blocked = simulate(26, 1000, { ctxOver: { blocked: true } });
    expect(blocked.joint).toBe(0);
    // setPiece: an empty bucket vetoes tag
    const now = T0;
    const empty = { ...ctx(now).budget, tokens: { ...ctx(now).budget.tokens, setPiece: 0 } };
    const w = world(now, [wpet('p_a', 'cat', 400, { needs: { tiredness: 0, boredom: 1, affection: 0.5, curiosity: 0.5 } }), wpet('p_b', 'dog', 470)]);
    const mem = familiarMem();
    for (let s = 0; s < 50; s++) expect(jointCandidates('p_a', w, mem, { ...ctx(now), budget: empty }, mulberry32(s)).some((c) => c.defId === 'tag')).toBe(false);
  });

  it('17. a sleeping partner is only ever joined (napNear), never picked for anything that needs it awake', () => {
    const now = T0;
    const mem = emptyDirectorMemory();
    for (let s = 0; s < 300; s++) {
      const rng = mulberry32(s);
      const w = world(now, [wpet('p_a', 'cat', 400, { needs: randomNeeds(rng) }), wpet('p_b', 'dog', 480, { asleep: true, available: false })]);
      for (const c of jointCandidates('p_a', w, mem, ctx(now), rng)) expect(c.defId).toBe('napNear');
    }
  });

  it('A.2: partners on another display are never considered; Play together across displays is "apart"', () => {
    const now = T0;
    const a = wpet('p_a', 'cat', 1400);
    const b = wpet('p_b', 'dog', 1500, { displayId: 2 });
    const w = world(now, [a, b]);
    expect(jointCandidates('p_a', w, emptyDirectorMemory(), ctx(now), mulberry32(1))).toEqual([]);
    expect(introductionDue(w, emptyDirectorMemory(), ctx(now))).toBeNull();
    expect(playTogether('p_a', w, emptyDirectorMemory(), { ...ctx(now), quietHours: false }, mulberry32(1))).toEqual({ kind: 'apart', focus: 'p_a' });
  });

  it('introductions: once per pair, a greet with no token; penguin pairs get penguinBow', () => {
    const now = T0;
    const w = world(now, [wpet('p_a', 'penguin', 400), wpet('p_b', 'duck', 700)]);
    const intro = introductionDue(w, emptyDirectorMemory(), ctx(now))!;
    expect(intro).toMatchObject({ defId: 'greet', special: 'penguinBow', introduction: true });
    const mem = recordJointEnd(recordJointStart(emptyDirectorMemory(), intro, w, now), intro, w, now + 8000, { outcome: 'completed' });
    expect(introductionDue(w, mem, ctx(now + 9000))).toBeNull();
    // an introduction does not start the household gap
    expect(mem.lastJointEndAt).toBe(0);
  });

  it('Play together: ignores the gap, wakes a sleeping partner, refuses in quiet hours', () => {
    const now = T0;
    const w = world(now, [wpet('p_a', 'cat', 400), wpet('p_b', 'dog', 480, { asleep: true, available: false })]);
    const mem = { ...emptyDirectorMemory(), lastJointEndAt: now - 1000 };
    const r = playTogether('p_a', w, mem, { ...ctx(now), quietHours: false }, mulberry32(3));
    expect(r.kind).toBe('joint');
    if (r.kind === 'joint') {
      expect(jointDef(r.joint.defId)!.category).toBe('play');
      expect(r.wake).toEqual(['p_b']);
    }
    expect(playTogether('p_a', w, mem, { ...ctx(now), quietHours: true }, mulberry32(3)).kind).toBe('quiet');
  });

  it('specials: catDogChase gives the dog "it" and the cat "runner"; duckWaddleLine makes the duck the leader', () => {
    const now = T0;
    const mem = familiarMem();
    let sawChase = false;
    let sawLine = false;
    for (let s = 0; s < 400 && !(sawChase && sawLine); s++) {
      const rng = mulberry32(s);
      const w = world(now, [wpet('p_a', 'cat', 400, { needs: randomNeeds(rng) }), wpet('p_b', 'dog', 470, { needs: randomNeeds(rng) })]);
      for (const c of jointCandidates('p_a', w, mem, ctx(now), rng)) {
        if (c.special === 'catDogChase') {
          sawChase = true;
          expect(c.roles).toEqual({ p_a: 'runner', p_b: 'it' });
        }
      }
      const w2 = world(now, [wpet('p_a', 'cat', 400, { needs: randomNeeds(rng) }), wpet('p_b', 'duck', 470, { needs: randomNeeds(rng) })]);
      for (const c of jointCandidates('p_a', w2, mem, ctx(now), rng)) {
        if (c.special === 'duckWaddleLine') {
          sawLine = true;
          expect(c.roles.p_b).toBe('leader');
        }
      }
    }
    expect(sawChase).toBe(true);
    expect(sawLine).toBe(true);
  });

  it('only Phase 1 behaviours start in beta.4', () => {
    const { log } = simulate(31, 4000);
    const ids = new Set(log.map((e) => e.defId));
    for (const id of ids) expect(jointDef(id)!.phase).toBe(1);
  });
});
