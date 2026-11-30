import { describe, expect, it } from 'vitest';
import { DOUBLE_TAP_TRICK, enabledTricks, getTrick, LONG_PRESS_TRICK, pickTrick, TRICKS, trickIds } from '../src/shared/tricks/index.js';
import type { TrickContext } from '../src/shared/tricks/types.js';

interface Call {
  op: string;
  args: unknown[];
}

function fakeContext(over: Partial<TrickContext> = {}): { ctx: TrickContext; calls: Call[]; flush(): void } {
  const calls: Call[] = [];
  const timers: (() => void)[] = [];
  let seed = 7;
  const rng = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const rec = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  const ctx: TrickContext = {
    pet: { x: 400, y: 600, width: 64, height: 64, cx: 432, cy: 632, feetY: 664, facing: 1 },
    view: { width: 1440, height: 900 },
    scale: 1,
    quips: ['hello', 'snack?'],
    rng,
    spawn: rec('spawn'),
    sticker: rec('sticker'),
    ball: rec('ball'),
    bubble: rec('bubble'),
    petTransform: rec('petTransform'),
    shake: rec('shake'),
    after: (ms, fn) => {
      calls.push({ op: 'after', args: [ms] });
      timers.push(fn);
    },
    fetchTarget: rec('fetchTarget'),
    ...over,
  };
  return { ctx, calls, flush: () => timers.splice(0).forEach((f) => f()) };
}

describe('registry', () => {
  it('has the ten planned tricks with unique ids and names', () => {
    expect(trickIds()).toEqual(['hearts', 'confetti', 'backflip', 'bubble', 'fireworks', 'zoomies', 'fetch', 'petrain', 'stickers', 'shake']);
    expect(new Set(TRICKS.map((t) => t.name)).size).toBe(TRICKS.length);
    for (const t of TRICKS) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.description.length).toBeGreaterThan(0);
      expect(['none', 'hold', 'zoomies', 'fetch']).toContain(t.motion);
      expect(typeof t.run).toBe('function');
    }
    expect(getTrick(DOUBLE_TAP_TRICK)).toBeDefined();
    expect(getTrick(LONG_PRESS_TRICK)).toBeDefined();
    expect(getTrick('nope')).toBeUndefined();
  });

  it('enabledTricks honours the deny-list', () => {
    expect(enabledTricks([]).length).toBe(10);
    expect(enabledTricks(['hearts', 'shake']).map((t) => t.id)).not.toContain('hearts');
    expect(enabledTricks(trickIds())).toEqual([]);
  });

  it('pickTrick: specific id, random from enabled, avoid repeat, null when none', () => {
    expect(pickTrick('fetch', trickIds())?.id).toBe('fetch');
    expect(pickTrick('nope', [])).toBeNull();
    expect(pickTrick('random', trickIds())).toBeNull();
    const only = trickIds().filter((id) => id !== 'confetti');
    expect(pickTrick('random', only)?.id).toBe('confetti');
    expect(pickTrick('random', only, Math.random, 'confetti')?.id).toBe('confetti'); // sole option: allowed
    const two = trickIds().filter((id) => id !== 'confetti' && id !== 'hearts');
    for (let i = 0; i < 20; i++) expect(pickTrick('random', two, Math.random, 'confetti')?.id).toBe('hearts');
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(pickTrick('random', [])!.id);
    expect(seen.size).toBe(10);
  });
});

describe('each trick runs against a fake context', () => {
  for (const t of TRICKS) {
    it(`${t.id} does something visible`, () => {
      const { ctx, calls, flush } = fakeContext();
      expect(() => t.run(ctx)).not.toThrow();
      flush();
      expect(calls.length).toBeGreaterThan(0);
    });
  }

  it('hearts spawn upward-moving heart particles', () => {
    const { ctx, calls } = fakeContext();
    getTrick('hearts')!.run(ctx);
    const spawns = calls.filter((c) => c.op === 'spawn').map((c) => c.args[0] as { kind: string; vy: number });
    expect(spawns.length).toBeGreaterThanOrEqual(8);
    expect(spawns.every((p) => p.kind === 'heart' && p.vy < 0)).toBe(true);
  });

  it('bubble says one of the quips, or a fallback with none', () => {
    const { ctx, calls } = fakeContext();
    getTrick('bubble')!.run(ctx);
    expect(['hello', 'snack?']).toContain(calls[0].args[0]);
    const empty = fakeContext({ quips: [] });
    getTrick('bubble')!.run(empty.ctx);
    expect(typeof empty.calls[0].args[0]).toBe('string');
  });

  it('fetch throws a ball in the facing direction and reports where it lands', () => {
    const { ctx, calls } = fakeContext();
    getTrick('fetch')!.run(ctx);
    const ball = calls.find((c) => c.op === 'ball')!;
    const spec = ball.args[0] as { vx: number; floorY: number };
    expect(spec.vx).toBeGreaterThan(0);
    expect(spec.floorY).toBe(664);
    (ball.args[1] as (x: number) => void)(900);
    expect(calls.at(-1)).toEqual({ op: 'fetchTarget', args: [900] });
  });

  it('backflip animates a full rotation and lands flat', () => {
    const { ctx, calls } = fakeContext();
    getTrick('backflip')!.run(ctx);
    const pt = calls.find((c) => c.op === 'petTransform')!;
    const fn = pt.args[1] as (t: number) => { rotate?: number; dy?: number };
    expect(fn(0.5).dy ?? 0).toBeLessThan(-30);
    expect(Math.abs(fn(0.84).rotate ?? 0)).toBeGreaterThan(300);
    expect(fn(1).rotate ?? 0).toBe(0);
  });

  it('fireworks schedule bursts after the rockets', () => {
    const { ctx, calls, flush } = fakeContext();
    getTrick('fireworks')!.run(ctx);
    const before = calls.filter((c) => c.op === 'spawn').length;
    flush();
    const after = calls.filter((c) => c.op === 'spawn').length;
    expect(after - before).toBeGreaterThanOrEqual(2 * 42);
  });

  it('stickers stay on screen', () => {
    const { ctx, calls } = fakeContext();
    getTrick('stickers')!.run(ctx);
    const stickers = calls.filter((c) => c.op === 'sticker').map((c) => c.args[0] as { x: number; y: number; ttlMs: number });
    expect(stickers.length).toBeGreaterThanOrEqual(3);
    for (const s of stickers) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1440);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.ttlMs).toBeGreaterThan(1000);
    }
  });

  it('shake never touches other windows (only ctx.shake)', () => {
    const { ctx, calls } = fakeContext();
    getTrick('shake')!.run(ctx);
    expect(calls.some((c) => c.op === 'shake')).toBe(true);
  });
});
