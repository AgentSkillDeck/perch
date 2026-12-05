/**
 * More play-together scripts for the JointRun (./joint.ts dispatches here). Pure, like the rest of the run: each step
 * reads the world and returns per-pet actions. Every one has a wind-up, an action and a resolution, a reduced-motion
 * version, and keeps every target on the pets' own display.
 *
 * - ballGame (2-4 pets): pass (an arc to the next pet, who runs under it), keep-away (carry it off, get chased, the
 *   steal swaps roles) or fetch to each other (toss it long, the other fetches it back). The ball is the attention
 *   toy (../attention/toy.ts), drawn by the household like the fetch toy.
 * - groomEachOther: up close, one grooms (or nuzzles) the other, they swap, then loaf side by side with hearts.
 * - hideSeek: the seeker covers its eyes; the hider tucks itself against the screen edge; the seeker looks the wrong
 *   way first, then finds it; the hider pops out.
 * - herd (2-4 pets, a herding breed only): the corgi trots round the far side and the others shuffle into a tidy row.
 */
import type { Rng } from '../state-machine.js';
import { ATTENTION } from '../attention/generated.js';
import { makeToy, stepToy, type Toy } from '../attention/toy.js';
import { clampToFloor, type World, type WorldPet } from './world.js';
import { ARRIVE_PX, CONTACT_GAP_PX, PHASE_TIMEOUT_MS, arrived, boxGap, chaseOff, dash, finish, idle, out, pet, roleOf, runAwayX, say, to, type JointRun, type PetActionOut, type StepResult } from './joint.js';

const G = ATTENTION.games.fetch.gravity;
/** how long a pass hangs in the air */
const PASS_FLIGHT_S = 0.9;

// ---------------------------------------------------------------------------
// the ball game
// ---------------------------------------------------------------------------

export type BallMode = 'pass' | 'keepAway' | 'fetchPass' | 'roll';

/** Which ball game: reduced motion only rolls the ball; keep-away is a chase, so it wants rested legs. */
export function pickBallMode(reducedMotion: boolean, rng: Rng): BallMode {
  if (reducedMotion) return 'roll';
  const r = rng();
  return r < 0.45 ? 'pass' : r < 0.75 ? 'keepAway' : 'fetchPass';
}

function mouth(p: WorldPet): { x: number; y: number } {
  return { x: p.x + p.facing * p.width * 0.42, y: p.y - p.height * 0.32 };
}

/** Velocity that lands a ball thrown from (x, y) at `tx` on the floor after `t` seconds (gravity G). */
export function lobVelocity(x: number, y: number, tx: number, groundY: number, t = PASS_FLIGHT_S): { vx: number; vy: number } {
  return { vx: (tx - x) / t, vy: (groundY - y - 0.5 * G * t * t) / t };
}

/** The next pet in turn after `id` (the order wraps; never `id` itself). */
function nextAfter(order: string[], id: string): string {
  const i = order.indexOf(id);
  for (let k = 1; k <= order.length; k++) {
    const c = order[(i + k) % order.length];
    if (c !== id) return c;
  }
  return id;
}

/** Physics for the ball, and a carried ball rides at its carrier's mouth. */
function moveBall(run: JointRun, w: World, now: number): Toy | null {
  const b = run.data.ball;
  if (!b) return null;
  if (b.carriedBy) {
    const c = w.pets.find((p) => p.id === b.carriedBy);
    if (!c) return { ...b, carriedBy: null, resting: false };
    const m = mouth(c);
    return { ...b, x: m.x, y: m.y };
  }
  const f = w.floors[b.displayId];
  if (!f) return b;
  return stepToy(b, Math.min(120, Math.max(0, now - (run.data.ballAt ?? now))), f);
}

function withBall(run: JointRun, ball: Toy | null, now: number): JointRun {
  return { ...run, data: { ...run.data, ball, ballAt: now } };
}

/** Can `p` take the ball now (it is down by its paws or in the air in front of its face)? */
function canGrab(p: WorldPet, b: Toy): boolean {
  return Math.abs(b.x - p.x) < p.width * 0.6 && b.y > p.y - p.height * 1.15;
}

export function stepBallGame(run0: JointRun, w: World, now: number, rng: Rng): StepResult {
  let run = withBall(run0, moveBall(run0, w, now), now);
  const since = now - run.phaseAt;
  const order = run.data.order ?? run.pets;
  const holder = run.data.it ?? roleOf(run, 'thrower')[0] ?? run.pets[0];
  const ball = run.data.ball ?? null;
  const floor = w.floors[pet(w, holder).displayId];
  const maxRounds = 3 + run.pets.length;
  const wrapUp = () => {
    const b = ball ? { ...ball, carriedBy: null, resting: false, vx: 0, vy: 0 } : null;
    return { run: to(withBall(run, b, now), 'wrap', now, { target: undefined }), actions: [...run.pets.map((id) => out(id, { type: 'anim', anim: 'sit', holdMs: 900 })), say(holder, 'content')], banter: true, end: null } as StepResult;
  };
  switch (run.phase) {
    case 'start': {
      const h = pet(w, holder);
      const first = pet(w, nextAfter(order, holder));
      const dir = first.x >= h.x ? 1 : -1;
      const scale = Math.max(0.6, h.height / 80);
      const b = floor ? makeToy('ball', h.x + dir * h.width * 0.6, floor, h.displayId, scale) : null;
      const actions: PetActionOut[] = [out(holder, { type: 'face', toward: first.id }), out(holder, { type: 'anim', anim: 'bow', holdMs: 600 }), say(holder, 'excited')];
      for (const id of run.pets) if (id !== holder) actions.push(out(id, { type: 'face', toward: holder }), out(id, { type: 'anim', anim: 'stare', holdMs: 600 }));
      return { run: to(withBall(run, b, now), 'show', now, { order, it: holder, round: 0, mode: run.special === 'cockyBallThief' && !run.reducedMotion ? 'keepAway' : pickBallMode(run.reducedMotion, rng) }), actions, banter: false, end: null };
    }
    case 'show': {
      if (since < 800) return idle(run);
      const mode = run.data.mode as BallMode;
      if (mode === 'keepAway') return keepAwayStart(run, w, now, rng, holder);
      if (mode === 'fetchPass') return stepBallGame(to(run, 'toss', now), w, now, rng);
      if (mode === 'roll') return rollStart(run, w, now, holder);
      return passStart(run, w, now, rng, holder);
    }
    // ---- pass: an arc to the next pet, who runs under it and catches it
    case 'flight': {
      const rcv = pet(w, nextAfter(order, holder));
      if (ball && !ball.carriedBy && canGrab(rcv, ball) && since > 250) {
        const b = { ...ball, carriedBy: rcv.id, resting: false, vx: 0, vy: 0 };
        return { run: to(withBall(run, b, now), 'caught', now, { it: rcv.id, round: (run.data.round ?? 0) + 1, target: undefined }), actions: [out(rcv.id, { type: 'anim', anim: 'hop', holdMs: 400 }), say(rcv.id, 'boop')], banter: false, end: null };
      }
      if (since > 5000 || (ball?.resting && since > 600)) {
        // a miss: it trots over and picks it up
        if (ball && Math.abs(ball.x - rcv.x) > rcv.width * 0.5 && since < 7000) return { run, actions: since % 1000 < 120 ? [out(rcv.id, { type: 'goTo', x: clampToFloor(ball.x, rcv, w.floors), speed: 'run' })] : [], banter: false, end: null };
        const b = ball ? { ...ball, carriedBy: rcv.id, resting: false } : null;
        return { run: to(withBall(run, b, now), 'caught', now, { it: rcv.id, round: (run.data.round ?? 0) + 1, target: undefined }), actions: [out(rcv.id, { type: 'anim', anim: 'happy', holdMs: 400 })], banter: false, end: null };
      }
      return idle(run);
    }
    case 'caught':
      if (since < 700) return idle(run);
      if ((run.data.round ?? 0) >= maxRounds || now >= run.endsAt) return wrapUp();
      return passStart(run, w, now, rng, run.data.it ?? holder);
    // ---- keep-away: the holder runs with it, the chaser steals it, they swap
    case 'keep': {
      const chaser = pet(w, nextAfter(order, holder));
      const h = pet(w, holder);
      if (boxGap(chaser, h) < CONTACT_GAP_PX + 4) {
        const round = (run.data.round ?? 0) + 1;
        const b = ball ? { ...ball, carriedBy: chaser.id } : null;
        const actions = [out(holder, { type: 'anim', anim: 'shrug', holdMs: 500 }), out(chaser.id, { type: 'anim', anim: 'hop', holdMs: 400 }), say(chaser.id, 'excited')];
        if (round >= 3 || now >= run.endsAt) {
          const wu = wrapUp();
          return { ...wu, actions: [...actions, ...wu.actions] };
        }
        return { run: to(withBall(run, b, now), 'steal', now, { it: chaser.id, round, target: undefined }), actions, banter: false, end: null };
      }
      if (since > 6000 || now >= run.endsAt) return wrapUp();
      const actions = [out(chaser.id, { type: 'goTo', x: h.x, speed: 'run' })];
      if (arrived(w, run)) {
        const x = runAwayX(h, chaser, w, rng);
        return { run: to(run, 'keep', now, { target: { [holder]: x } }), actions: [...actions, dash(run, h, x, w)], banter: false, end: null };
      }
      return { run, actions, banter: false, end: null };
    }
    case 'steal':
      if (since < 600) return idle(run);
      return keepAwayStart(run, w, now, rng, holder);
    // ---- fetch to each other: toss it long, the other fetches it back
    case 'toss': {
      const h = pet(w, holder);
      const fetcher = pet(w, nextAfter(order, holder));
      const f = floor;
      if (!ball || !f) return wrapUp();
      const room = f.right - h.x > h.x - f.left ? 1 : -1;
      const tx = clampToFloor(h.x + room * (240 + 160 * rng()), h, w.floors);
      const m = mouth({ ...h, facing: room as 1 | -1 });
      const v = lobVelocity(m.x, m.y, tx, f.y - ball.radius, 1.1);
      const b: Toy = { ...ball, x: m.x, y: m.y, vx: v.vx, vy: v.vy, carriedBy: null, resting: false };
      const actions: PetActionOut[] = [out(holder, { type: 'face', toward: fetcher.id }), out(holder, { type: 'anim', anim: 'reach', holdMs: 400 }), say(holder, 'excited'), out(fetcher.id, { type: 'goTo', x: clampToFloor(tx, fetcher, w.floors), speed: 'run' }), say(fetcher.id, 'whee')];
      return { run: to(withBall(run, b, now), 'fetch', now, { spot: tx, target: undefined }), actions, banter: false, end: null };
    }
    case 'fetch': {
      const fetcher = pet(w, nextAfter(order, holder));
      if (ball && (canGrab(fetcher, ball) || since > 7000)) {
        const h = pet(w, holder);
        const side = fetcher.x >= h.x ? 1 : -1;
        const x = clampToFloor(h.x + side * (h.width / 2 + fetcher.width / 2 + 8), fetcher, w.floors);
        const b = { ...ball, carriedBy: fetcher.id, resting: false };
        return { run: to(withBall(run, b, now), 'return', now, { target: { [fetcher.id]: x } }), actions: [out(fetcher.id, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
      }
      // the ball rolled on: follow it (re-aimed about twice a second)
      if (ball?.resting && Math.abs(ball.x - fetcher.x) > fetcher.width * 0.5 && since % 500 < 120) return { run, actions: [out(fetcher.id, { type: 'goTo', x: clampToFloor(ball.x, fetcher, w.floors), speed: 'run' })], banter: false, end: null };
      return idle(run);
    }
    case 'return': {
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      const fetcher = nextAfter(order, holder);
      const fp = pet(w, fetcher);
      const h = pet(w, holder);
      const dropX = (fp.x + h.x) / 2;
      const b = ball && floor ? { ...ball, carriedBy: null, x: dropX, y: floor.y - ball.radius, vx: 0, vy: 0, resting: true } : ball;
      const round = (run.data.round ?? 0) + 1;
      const actions = [out(fetcher, { type: 'face', toward: holder }), out(fetcher, { type: 'anim', anim: 'happy', holdMs: 700 }), out(holder, { type: 'anim', anim: 'happy', holdMs: 700 }), out(holder, { type: 'fx', trick: 'hearts' }), say(fetcher, 'proud')];
      // the fetcher throws next
      return { run: to(withBall(run, b, now), 'returned', now, { round, it: fetcher, target: undefined }), actions, banter: false, end: null };
    }
    case 'returned':
      if (since < 900) return idle(run);
      if ((run.data.round ?? 0) >= Math.min(maxRounds, 1 + run.pets.length) || now >= run.endsAt) return wrapUp();
      return stepBallGame(to(run, 'toss', now), w, now, rng);
    // ---- reduced motion: the ball rolls gently between two pets, each taps it back
    case 'rolling': {
      const from = run.data.spot ?? (ball?.x ?? 0);
      const rcv = pet(w, nextAfter(order, holder));
      const k = Math.min(1, since / 1300);
      const tx = rcv.x - Math.sign(rcv.x - from || 1) * rcv.width * 0.45;
      const b = ball ? { ...ball, x: from + (tx - from) * k, resting: k >= 1, vx: 0, vy: 0 } : null;
      if (k < 1) return idle(withBall(run, b, now));
      const round = (run.data.round ?? 0) + 1;
      const r2 = to(withBall(run, b, now), 'tapped', now, { it: rcv.id, round });
      return { run: r2, actions: [out(rcv.id, { type: 'anim', anim: 'reach', holdMs: 400 }), say(rcv.id, 'boop')], banter: false, end: null };
    }
    case 'tapped':
      if (since < 500) return idle(run);
      if ((run.data.round ?? 0) >= 4 || now >= run.endsAt) return wrapUp();
      return rollStart(run, w, now, holder);
    case 'wrap':
      if (since < 1200) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

function passStart(run: JointRun, w: World, now: number, rng: Rng, holder: string): StepResult {
  const order = run.data.order ?? run.pets;
  const h = pet(w, holder);
  const rcv = pet(w, nextAfter(order, holder));
  const f = w.floors[h.displayId];
  const ball = run.data.ball;
  if (!f || !ball) return finish(run, 'completed', []);
  // aim a little off the receiver so it has to run under it
  const tx = clampToFloor(rcv.x + (rng() - 0.5) * rcv.width * 1.6, rcv, w.floors);
  const dir = rcv.x >= h.x ? 1 : -1;
  const m = mouth({ ...h, facing: dir as 1 | -1 });
  const v = lobVelocity(m.x, m.y, tx, f.y - ball.radius);
  const b: Toy = { ...ball, x: m.x, y: m.y, vx: v.vx, vy: v.vy, carriedBy: null, resting: false };
  const actions: PetActionOut[] = [out(holder, { type: 'face', toward: rcv.id }), out(holder, { type: 'anim', anim: 'reach', holdMs: 400 }), out(rcv.id, { type: 'goTo', x: tx, speed: 'run' })];
  if ((run.data.round ?? 0) % 2 === 0) actions.push(say(holder, 'excited'));
  for (const id of run.pets) if (id !== holder && id !== rcv.id) actions.push(out(id, { type: 'face', toward: rcv.id }));
  return { run: to(withBall(run, b, now), 'flight', now, { it: holder, spot: tx, target: undefined }), actions, banter: false, end: null };
}

function keepAwayStart(run: JointRun, w: World, now: number, rng: Rng, holder: string): StepResult {
  const order = run.data.order ?? run.pets;
  const h = pet(w, holder);
  const chaser = pet(w, nextAfter(order, holder));
  const ball = run.data.ball ? { ...run.data.ball, carriedBy: holder } : null;
  const x = runAwayX(h, chaser, w, rng);
  return {
    run: to(withBall(run, ball, now), 'keep', now, { it: holder, target: { [holder]: x } }),
    // the lyrebird flutters off with it, or flutters after it (joint.ts dash / chaseOff)
    actions: [dash(run, h, x, w), say(holder, 'whee'), chaseOff(run, chaser, h.x, w)],
    banter: false,
    end: null,
  };
}

function rollStart(run: JointRun, w: World, now: number, holder: string): StepResult {
  const ball = run.data.ball;
  const order = run.data.order ?? run.pets;
  const rcv = nextAfter(order, holder);
  return { run: to(run, 'rolling', now, { it: holder, spot: ball?.x ?? pet(w, holder).x }), actions: [out(holder, { type: 'anim', anim: 'reach', holdMs: 400 }), out(rcv, { type: 'face', toward: holder })], banter: false, end: null };
}

// ---------------------------------------------------------------------------
// groomEachOther: a groom (or a nuzzle), a swap, then loafing side by side
// ---------------------------------------------------------------------------

/** How each species grooms a friend (social.json groomEachOther beats); anything else grooms with a paw. */
export const GROOM_MOVE: Record<string, string> = { dog: 'tongue', retriever: 'tongue', doodle: 'tongue', slime: 'reach', penguin: 'peck', duck: 'peck', hamster: 'groom', kangaroo: 'groom', dragon: 'sniff', frog: 'sniff' };

export function groomMove(species: string): string {
  return GROOM_MOVE[species] ?? 'groom';
}

export function stepGroom(run: JointRun, w: World, now: number, _rng: Rng): StepResult {
  const [g0] = roleOf(run, 'groomer');
  const groomer = g0 ?? run.pets[0];
  const groomed = run.pets.find((id) => id !== groomer) ?? groomer;
  const a = pet(w, groomer);
  const b = pet(w, groomed);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      const side = a.x <= b.x ? -1 : 1;
      const x = clampToFloor(b.x + side * (a.width / 2 + b.width / 2 + 2), a, w.floors);
      const move = Math.abs(x - a.x) > ARRIVE_PX && !run.reducedMotion;
      return { run: to(run, 'approach', now, { target: move ? { [groomer]: x } : undefined }), actions: move ? [out(groomer, { type: 'goTo', x, speed: 'walk' })] : [], banter: false, end: null };
    }
    case 'approach':
      if (run.data.target && !arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      return groomTurn(to(run, 'groom1', now, { target: undefined }), groomer, groomed, a, b);
    case 'groom1':
      if (since < 2600) return idle(run);
      // swap: the groomed one returns the favour
      return groomTurn(to(run, 'groom2', now), groomed, groomer, b, a);
    case 'groom2':
      if (since < 2600) return idle(run);
      return {
        run: to(run, 'loaf', now),
        actions: [out(groomer, { type: 'anim', anim: 'loaf', holdMs: 2000 }), out(groomed, { type: 'anim', anim: 'loaf', holdMs: 2000 }), out(groomer, { type: 'fx', trick: 'hearts' }), say(groomed, 'content')],
        banter: true,
        end: null,
      };
    case 'loaf':
      if (since < 2100) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

function groomTurn(run: JointRun, who: string, whom: string, a: WorldPet, _b: WorldPet): StepResult {
  return {
    run,
    actions: [out(who, { type: 'face', toward: whom }), out(whom, { type: 'face', toward: who }), out(whom, { type: 'anim', anim: 'loaf', holdMs: 2500 }), out(who, { type: 'anim', anim: groomMove(a.species), holdMs: 2400 }), say(whom, 'content')],
    banter: false,
    end: null,
  };
}

// ---------------------------------------------------------------------------
// hideSeek: covers its eyes, the hider tucks in at the edge, the wrong way first, found!
// ---------------------------------------------------------------------------

/** Where the hider tucks in: against the nearer wall with no neighbour display (else the far one, else behind the seeker). */
export function hideX(hider: WorldPet, seeker: WorldPet, w: World): number {
  const f = w.floors[hider.displayId];
  const inside = (x: number) => clampToFloor(x, hider, w.floors);
  if (!f) return inside(seeker.x - seeker.facing * (seeker.width / 2 + hider.width / 2 + 4));
  const opts: ('left' | 'right')[] = [];
  if (!f.sharedLeft) opts.push('left');
  if (!f.sharedRight) opts.push('right');
  if (opts.length === 0) return inside(seeker.x - seeker.facing * (seeker.width / 2 + hider.width / 2 + 4));
  const nearer = hider.x - f.left <= f.right - hider.x ? 'left' : 'right';
  const edge = opts.includes(nearer) ? nearer : opts[0];
  return inside(edge === 'left' ? f.left : f.right);
}

export function stepHideSeek(run: JointRun, w: World, now: number, _rng: Rng): StepResult {
  const [seeker] = roleOf(run, 'seeker');
  const hider = run.pets.find((id) => id !== seeker) ?? run.pets[0];
  const s = pet(w, seeker);
  const h = pet(w, hider);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      const x = run.reducedMotion ? h.x : hideX(h, s, w);
      const actions: PetActionOut[] = [out(seeker, { type: 'anim', anim: 'coverEyes', holdMs: 3200 }), say(seeker, 'call'), say(hider, 'excited')];
      if (!run.reducedMotion) actions.push(out(hider, { type: 'goTo', x, speed: 'run' }));
      return { run: to(run, 'counting', now, { spot: x, target: run.reducedMotion ? undefined : { [hider]: x } }), actions, banter: false, end: null };
    }
    case 'counting': {
      if (since < 3300) return idle(run);
      // peeking from the edge: low and still
      const hidden = [out(hider, { type: 'face', toward: seeker }), out(hider, { type: 'anim', anim: 'loaf', holdMs: 5000 })];
      if (run.reducedMotion) return { run: to(run, 'turn', now, { target: undefined }), actions: [...hidden, out(seeker, { type: 'face', toward: hider }), out(seeker, { type: 'anim', anim: 'stare', holdMs: 800 })], banter: false, end: null };
      const f = w.floors[s.displayId];
      const away = h.x >= s.x ? -1 : 1;
      let wrong = clampToFloor(s.x + away * Math.min(220, 3 * s.width), s, w.floors);
      if (f && Math.abs(wrong - s.x) < 40) wrong = s.x;
      return { run: to(run, 'wrong', now, { target: { [seeker]: wrong } }), actions: [...hidden, out(seeker, { type: 'anim', anim: 'stare', holdMs: 400 }), out(seeker, { type: 'goTo', x: wrong, speed: 'walk' })], banter: false, end: null };
    }
    case 'wrong':
      if (!arrived(w, run) && since < 5000) return idle(run);
      return { run: to(run, 'sniff', now, { target: undefined }), actions: [out(seeker, { type: 'anim', anim: 'sniff', holdMs: 900 })], banter: false, end: null };
    case 'sniff': {
      if (since < 1000) return idle(run);
      const side = s.x <= h.x ? -1 : 1;
      const x = clampToFloor(h.x + side * (h.width / 2 + s.width / 2 + 0.4 * s.width), s, w.floors);
      return { run: to(run, 'seek', now, { target: { [seeker]: x } }), actions: [out(seeker, { type: 'face', toward: hider }), out(seeker, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
    }
    case 'seek':
    case 'turn':
      if (run.phase === 'seek' && !arrived(w, run) && since < 7000) return idle(run);
      if (run.phase === 'turn' && since < 900) return idle(run);
      return found(run, seeker, hider, now);
    case 'found':
      if (since < 1500) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

function found(run: JointRun, seeker: string, hider: string, now: number): StepResult {
  return {
    run: to(run, 'found', now, { target: undefined }),
    actions: [out(hider, { type: 'anim', anim: run.reducedMotion ? 'happy' : 'hop', holdMs: 500 }), out(hider, { type: 'anim', anim: 'happy', holdMs: 600 }), say(hider, 'excited'), out(seeker, { type: 'anim', anim: 'happy', holdMs: 900 }), say(seeker, 'boop')],
    banter: true,
    end: null,
  };
}

// ---------------------------------------------------------------------------
// herd: the corgi rounds everyone up into a tidy row
// ---------------------------------------------------------------------------

/** A tidy row for the flock around `cx`, nearest-first, each a box apart, on its own floor. */
export function flockRow(flock: WorldPet[], cx: number, w: World): Record<string, number> {
  const sorted = [...flock].sort((a, b) => a.x - b.x);
  const width = sorted.reduce((s, p) => s + p.width * 1.1, 0);
  let x = cx - width / 2;
  const out: Record<string, number> = {};
  for (const p of sorted) {
    out[p.id] = clampToFloor(x + p.width * 0.55, p, w.floors);
    x += p.width * 1.1;
  }
  return out;
}

export function stepHerd(run: JointRun, w: World, now: number, _rng: Rng): StepResult {
  const [herder] = roleOf(run, 'herder');
  const dogId = herder ?? run.pets[0];
  const flockIds = run.pets.filter((id) => id !== dogId);
  const dog = pet(w, dogId);
  const flock = flockIds.map((id) => pet(w, id));
  const since = now - run.phaseAt;
  const cx = flock.reduce((s, p) => s + p.x, 0) / Math.max(1, flock.length);
  switch (run.phase) {
    case 'start':
      return { run: to(run, run.reducedMotion ? 'look' : 'bow', now, { round: 0 }), actions: [out(dogId, { type: 'anim', anim: 'bow', holdMs: 700 }), say(dogId, 'call'), ...flockIds.flatMap((id) => [out(id, { type: 'face', toward: dogId }), out(id, { type: 'anim', anim: 'stare', holdMs: 700 })])], banter: false, end: null };
    case 'look': {
      // reduced motion: the herder looks from one to the next, then a happy wiggle
      if (since < 700) return idle(run);
      const i = run.data.round ?? 0;
      if (i >= flockIds.length) return { run: to(run, 'proud', now), actions: [out(dogId, { type: 'anim', anim: 'happy', holdMs: 900 }), say(dogId, 'proud')], banter: true, end: null };
      return { run: to(run, 'look', now, { round: i + 1 }), actions: [out(dogId, { type: 'face', toward: flockIds[i] })], banter: false, end: null };
    }
    case 'bow': {
      if (since < 800) return idle(run);
      // trot round the far side of the flock
      const right = dog.x < cx;
      const edge = right ? Math.max(...flock.map((p) => p.x + p.width / 2)) : Math.min(...flock.map((p) => p.x - p.width / 2));
      const x = clampToFloor(edge + (right ? 1 : -1) * (dog.width * 0.9), dog, w.floors);
      return { run: to(run, 'round', now, { target: { [dogId]: x }, spot: right ? 1 : -1 }), actions: [out(dogId, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
    }
    case 'round': {
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      // push: the flock shuffles together away from the herder, into a tidy row; the herder follows behind
      const side = run.data.spot ?? 1;
      const rowCx = clampToFloor(cx - side * dog.width * 0.4, dog, w.floors);
      const row = flockRow(flock, rowCx, w);
      const last = side > 0 ? Math.max(...Object.values(row)) : Math.min(...Object.values(row));
      const lastW = Math.max(...flock.map((p) => p.width));
      const dx = clampToFloor(last + side * (lastW / 2 + dog.width / 2 + 0.3 * dog.width), dog, w.floors);
      const actions: PetActionOut[] = [out(dogId, { type: 'face', toward: flockIds[0] }), say(dogId, 'call')];
      for (const p of flock) actions.push(out(p.id, { type: 'goTo', x: row[p.id], speed: Math.abs(row[p.id] - p.x) > 3 * p.width ? 'run' : 'walk' }));
      actions.push(out(dogId, { type: 'goTo', x: dx, speed: 'walk' }));
      return { run: to(run, 'push', now, { target: { ...row, [dogId]: dx } }), actions, banter: false, end: null };
    }
    case 'push': {
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      const actions: PetActionOut[] = [out(dogId, { type: 'face', toward: flockIds[0] }), out(dogId, { type: 'anim', anim: 'sit', holdMs: 1400 }), say(dogId, 'proud')];
      flockIds.forEach((id, i) => {
        actions.push(out(id, { type: 'face', toward: dogId }), out(id, { type: 'anim', anim: i === 0 ? 'shrug' : 'sit', holdMs: 1200 }));
      });
      return { run: to(run, 'proud', now, { target: undefined }), actions, banter: true, end: null };
    }
    case 'proud':
      if (since < 1500) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

/** The ball the household draws while a ball game runs (null: none). */
export function runBall(run: JointRun | null): Toy | null {
  return run?.defId === 'ballGame' ? (run.data.ball ?? null) : null;
}
