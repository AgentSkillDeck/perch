import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { emptyLane, panFor, releaseLoop, requestVoice, tidyLane, type LaneState, type VoicePriority } from '../../src/shared/household/voice-lane.js';
import { canShowUnprompted, emptyBubbleLane, intersects, placeBubble, showDirect, showUnprompted, visibleBubbles, type BubblePet, type Rect } from '../../src/shared/household/bubble-layout.js';
import { emptyOwner, onDown, onMove, onUp, routeHover } from '../../src/shared/household/hover-router.js';
import { zOrderChanged, zRank } from '../../src/shared/household/zorder.js';
import { keepApart } from '../../src/shared/household/keep-apart.js';
import { DISPLAY } from './helpers.js';

describe('voice lane (SPEC §2.7)', () => {
  it('20. two vocals never overlap (fuzz)', () => {
    const rng = mulberry32(20);
    let s: LaneState = emptyLane();
    const played: { start: number; end: number; pet: string; pr: VoicePriority }[] = [];
    let now = 0;
    for (let i = 0; i < 5000; i++) {
      now += Math.floor(rng() * 900);
      s = tidyLane(s, now);
      const pr = Math.floor(rng() * 3) as VoicePriority;
      const pet = rng() < 0.5 ? 'a' : 'b';
      const g = requestVoice(s, { petId: pet, kind: 'vocal', priority: pr, clip: 'call', durMs: 300 + Math.floor(rng() * 900) }, now);
      if (!g.play) continue;
      const start = now + g.delayMs;
      if (g.preempted) {
        // the cut clip (the current owner, the last one granted) fades out now; a queued one never starts.
        // Only an unprompted clip, or the same pet's own clip replaced by its next direct reaction, is cut.
        const last = played[played.length - 1];
        expect(last.pr === 2 || (g.preempted === pet && last.pet === pet && pr === 0)).toBe(true);
        if (last.start >= now) played.pop();
        else last.end = Math.min(last.end, now);
      }
      played.push({ start, end: g.state.vocalUntil, pet: g.state.vocalOwner!, pr });
      s = g.state;
    }
    played.sort((x, y) => x.start - y.start);
    for (let i = 1; i < played.length; i++) expect(played[i].start).toBeGreaterThanOrEqual(played[i - 1].end);
    expect(played.length).toBeGreaterThan(500);
  });

  it('21. a direct request pre-empts an unprompted clip, never another direct or joint clip', () => {
    const s0 = requestVoice(emptyLane(), { petId: 'a', kind: 'vocal', priority: 2, clip: 'call', durMs: 3000 }, 0).state;
    const g = requestVoice(s0, { petId: 'b', kind: 'vocal', priority: 0, clip: 'call', durMs: 500 }, 100);
    expect(g).toMatchObject({ play: true, delayMs: 0, preempted: 'a' });
    const s1 = requestVoice(emptyLane(), { petId: 'a', kind: 'vocal', priority: 0, clip: 'call', durMs: 3000 }, 0).state;
    expect(requestVoice(s1, { petId: 'b', kind: 'vocal', priority: 0, clip: 'call', durMs: 500 }, 100).play).toBe(false);
    const s2 = requestVoice(emptyLane(), { petId: 'a', kind: 'vocal', priority: 1, clip: 'call', durMs: 3000 }, 0).state;
    expect(requestVoice(s2, { petId: 'b', kind: 'vocal', priority: 0, clip: 'call', durMs: 500 }, 100).play).toBe(false);
    // a short wait queues instead of pre-empting
    const s3 = requestVoice(emptyLane(), { petId: 'a', kind: 'vocal', priority: 2, clip: 'call', durMs: 200 }, 0).state;
    expect(requestVoice(s3, { petId: 'b', kind: 'vocal', priority: 2, clip: 'call', durMs: 500 }, 100)).toMatchObject({ play: true, delayMs: 450 });
  });

  it('rapid taps on one pet: the tap and every bonk after it play at once (the newer reaction replaces its own clip)', () => {
    let s = emptyLane();
    const keys = ['tap', 'bonk1', 'bonk2', 'bonk3', 'bonk4', 'bonk5'];
    keys.forEach((clip, i) => {
      const g = requestVoice(s, { petId: 'a', kind: 'vocal', priority: 0, clip, durMs: 900 }, i * 300);
      expect(g, clip).toMatchObject({ play: true, delayMs: 0 });
      s = g.state;
    });
    // another pet's voice still waits for its turn; its landing thump (sfx) plays over the voice
    expect(requestVoice(s, { petId: 'b', kind: 'vocal', priority: 0, clip: 'meow', durMs: 900 }, 1550).play).toBe(false);
    expect(requestVoice(s, { petId: 'b', kind: 'sfx', priority: 0, clip: 'land/thump1', durMs: 400 }, 1550)).toMatchObject({ play: true, delayMs: 0 });
    // an own clip queued behind another pet keeps its queued slot when replaced
    const b = requestVoice(emptyLane(), { petId: 'b', kind: 'vocal', priority: 0, clip: 'meow', durMs: 400 }, 0).state;
    const q = requestVoice(b, { petId: 'a', kind: 'vocal', priority: 0, clip: 'tap', durMs: 900 }, 100);
    expect(q.delayMs).toBe(650);
    expect(requestVoice(q.state, { petId: 'a', kind: 'vocal', priority: 0, clip: 'bonk1', durMs: 900 }, 300)).toMatchObject({ play: true, delayMs: 450, preempted: 'a' });
  });

  it('22. one loop household-wide; 23. at most 2 sfx at once, identical clips 120 ms apart', () => {
    let s = requestVoice(emptyLane(), { petId: 'a', kind: 'loop', priority: 0, clip: 'purr', durMs: 0 }, 0).state;
    expect(requestVoice(s, { petId: 'b', kind: 'loop', priority: 0, clip: 'purr', durMs: 0 }, 0).play).toBe(false);
    s = releaseLoop(s, 'a');
    expect(requestVoice(s, { petId: 'b', kind: 'loop', priority: 0, clip: 'purr', durMs: 0 }, 0).play).toBe(true);
    let l = emptyLane();
    const a = requestVoice(l, { petId: 'a', kind: 'sfx', priority: 0, clip: 'chomp', durMs: 400 }, 0);
    l = a.state;
    const b = requestVoice(l, { petId: 'b', kind: 'sfx', priority: 0, clip: 'chomp', durMs: 400 }, 10);
    expect(b.delayMs).toBe(110);
    l = b.state;
    expect(requestVoice(l, { petId: 'a', kind: 'sfx', priority: 0, clip: 'pop', durMs: 100 }, 20).play).toBe(false);
    expect(requestVoice(l, { petId: 'a', kind: 'sfx', priority: 0, clip: 'pop', durMs: 100 }, 600).play).toBe(true);
  });

  it('pan is ±0.3 across the display', () => {
    expect(panFor(0, 0, 1000)).toBeCloseTo(-0.3);
    expect(panFor(500, 0, 1000)).toBeCloseTo(0);
    expect(panFor(5000, 0, 1000)).toBeCloseTo(0.3);
  });
});

describe('bubbles never overlap (SPEC §2.5)', () => {
  const display: Rect = { x: 0, y: 0, width: 1470, height: 956 };
  const SIZE = { width: 220, height: 70 };
  it('24. over 5,000 random layouts of 2 pets, bubbles never intersect each other and never cover the other pet’s face', () => {
    const rng = mulberry32(24);
    for (let i = 0; i < 5000; i++) {
      const w = 48 + rng() * 80;
      const pets: BubblePet[] = [0, 1].map((n) => ({ id: `p${n}`, box: { x: 40 + rng() * 1300, y: 800 - w, width: w, height: w } }));
      const first = placeBubble('p0', pets, [], SIZE, display);
      const second = placeBubble('p1', pets, [first.rect], SIZE, display);
      expect(intersects(first.rect, second.rect), `layout ${i}`).toBe(false);
      const face = (p: BubblePet): Rect => ({ x: p.box.x, y: p.box.y, width: p.box.width, height: p.box.height * 0.45 });
      expect(intersects(first.rect, face(pets[1]))).toBe(false);
      expect(intersects(second.rect, face(pets[0]))).toBe(false);
    }
  });

  it('prefers the side away from the other pet', () => {
    const pets: BubblePet[] = [
      { id: 'a', box: { x: 600, y: 736, width: 64, height: 64 } },
      { id: 'b', box: { x: 700, y: 736, width: 64, height: 64 } },
    ];
    expect(placeBubble('a', pets, [], SIZE, display).side).toBe('left');
    expect(placeBubble('b', pets, [], SIZE, display).side).toBe('right');
  });

  it('25. at most one unprompted bubble at a time; a direct reply cuts it to 600 ms', () => {
    let l = emptyBubbleLane();
    expect(canShowUnprompted(l, 0)).toBe(true);
    l = showUnprompted(l, 'a', 3000, 0);
    expect(canShowUnprompted(l, 1000)).toBe(false);
    expect(canShowUnprompted(emptyBubbleLane(), 0, true)).toBe(false); // chat open
    l = showDirect(l, 'b', 2000, 1000);
    expect(l.unprompted!.until).toBe(1600);
    expect(visibleBubbles(l, 1500).filter((v) => v.kind === 'unprompted')).toHaveLength(1);
    expect(visibleBubbles(l, 1700).filter((v) => v.kind === 'unprompted')).toHaveLength(0);
    expect(canShowUnprompted(l, 2500)).toBe(false); // the direct reply is still up
    expect(canShowUnprompted(l, 3100)).toBe(true);
  });
});

describe('pointer routing, z-order, keep-apart (SPEC §2.4, A.1)', () => {
  const rects = [
    { id: 'a', rect: { x: 100, y: 800, width: 64, height: 64 } },
    { id: 'b', rect: { x: 140, y: 800, width: 64, height: 64 } },
  ];
  it('26. a point on A routes to A; empty space to null; the topmost pet wins in the overlap', () => {
    expect(routeHover(['b', 'a'], rects, 110, 820)).toBe('a');
    expect(routeHover(['b', 'a'], rects, 600, 820)).toBeNull();
    expect(routeHover(['b', 'a'], rects, 150, 820)).toBe('b');
    expect(routeHover(['a', 'b'], rects, 150, 820)).toBe('a');
    // a transparent pixel on the top pet passes the point down
    expect(routeHover(['b', 'a'], rects, 150, 820, (id) => id !== 'b')).toBe('a');
    // slop
    expect(routeHover(['a'], rects, 98, 820)).toBe('a');
  });

  it('27. one pet owns the pointer from press to release + 150 ms', () => {
    let o = onMove(emptyOwner(), 'a', 0);
    expect(o.petId).toBe('a');
    o = onDown(o, 'a');
    o = onMove(o, 'b', 50);
    expect(o.petId).toBe('a');
    o = onUp(o, 100);
    expect(onMove(o, 'b', 200).petId).toBe('a');
    expect(onMove(o, 'b', 260).petId).toBe('b');
  });

  it('z-order ranks dragged, pointer, front role, recent, then stable', () => {
    const base = { pets: ['a', 'b'], dragged: null, pointer: null, front: [], lastInteraction: {} };
    expect(zRank(base)).toEqual(['a', 'b']);
    expect(zRank({ ...base, lastInteraction: { b: 5 } })).toEqual(['b', 'a']);
    expect(zRank({ ...base, front: ['b'], lastInteraction: { a: 9 } })).toEqual(['b', 'a']);
    expect(zRank({ ...base, pointer: 'a', front: ['b'] })).toEqual(['a', 'b']);
    expect(zRank({ ...base, dragged: 'b', pointer: 'a' })).toEqual(['b', 'a']);
    expect(zOrderChanged(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(zOrderChanged(['a', 'b'], ['a', 'b'])).toBe(false);
  });

  it('keepApart moves a wander target off another pet and stays on the display', () => {
    const floors = { 1: { ...DISPLAY } };
    const self = { x: 300, width: 64, displayId: 1 };
    const other = { x: 600, width: 64, displayId: 1 };
    const x = keepApart(600, self, [other], floors);
    expect(Math.abs(x - 600)).toBeGreaterThanOrEqual(64 + 0.6 * 64 - 0.5);
    expect(keepApart(400, self, [other], floors)).toBe(400);
    // the other pet on another display does not count
    expect(keepApart(600, self, [{ ...other, displayId: 2 }], floors)).toBe(600);
    // pinned against the wall: searches inward, never past the wall
    const x2 = keepApart(1450, self, [{ x: 1430, width: 64, displayId: 1 }], floors);
    expect(x2).toBeLessThanOrEqual(DISPLAY.right - 32);
  });
});
