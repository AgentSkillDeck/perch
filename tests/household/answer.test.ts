/** Play together, call and answer (household/answer.ts). */
import { describe, expect, it } from 'vitest';
import { ANSWER_CHANCE, ANSWER_DELAY_MS, ANSWER_GAP_MS, HOUSE_ANSWER_GAP_MS, pickAnswer, startles, type Listener } from '../../src/shared/household/answer.js';

const NOW = 10_000_000;
const yes = () => 0; // under ANSWER_CHANCE, first listener, shortest delay
const L = (id: string, species: string, lastAnswerAt = 0): Listener => ({ id, species, lastAnswerAt });

describe('call and answer', () => {
  it('a frog answers another pet’s call with its pouch croak, a beat later', () => {
    const a = pickAnswer({ id: 'cat1', species: 'cat' }, 'cat/meow2', true, [L('frog1', 'frog')], 0, NOW, yes);
    expect(a).toEqual({ id: 'frog1', sfx: 'pouch', delayMs: ANSWER_DELAY_MS[0] });
  });

  it('a frog never answers a frog, a landing or a toy', () => {
    expect(pickAnswer({ id: 'f2', species: 'frog' }, 'frog/croak1', true, [L('f1', 'frog')], 0, NOW, yes)).toBeNull();
    expect(pickAnswer({ id: 'c', species: 'cat' }, 'land/thump1', false, [L('f1', 'frog')], 0, NOW, yes)).toBeNull();
    expect(pickAnswer({ id: 'c', species: 'cat' }, 'toys/bounce', true, [L('f1', 'frog')], 0, NOW, yes)).toBeNull();
  });

  it('a duck answers a quack with a kwek; a guinea pig answers a wheek; a cat answers nothing', () => {
    expect(pickAnswer({ id: 'd1', species: 'duck' }, 'duck/quack2', true, [L('d2', 'duck')], 0, NOW, yes)?.sfx).toBe('kwek');
    expect(pickAnswer({ id: 'd1', species: 'duck' }, 'duck/kwek1', true, [L('d2', 'duck')], 0, NOW, yes)).toBeNull(); // no echo chains
    expect(pickAnswer({ id: 'g1', species: 'guineapig' }, 'guineapig/wheek3', true, [L('g2', 'guineapig')], 0, NOW, yes)?.sfx).toBe('wheek');
    expect(pickAnswer({ id: 'd1', species: 'dog' }, 'dog/bark1', true, [L('c1', 'cat')], 0, NOW, yes)).toBeNull();
  });

  it('rare: the per-pet gap, the household gap and the chance all apply', () => {
    const frog = (last: number) => [L('f1', 'frog', last)];
    expect(pickAnswer({ id: 'c', species: 'cat' }, 'cat/meow2', true, frog(NOW - ANSWER_GAP_MS + 1), 0, NOW, yes)).toBeNull();
    expect(pickAnswer({ id: 'c', species: 'cat' }, 'cat/meow2', true, frog(0), NOW - HOUSE_ANSWER_GAP_MS + 1, NOW, yes)).toBeNull();
    expect(pickAnswer({ id: 'c', species: 'cat' }, 'cat/meow2', true, frog(0), 0, NOW, () => ANSWER_CHANCE)).toBeNull();
  });

  it('a pet never answers itself, and only one pet answers', () => {
    expect(pickAnswer({ id: 'f1', species: 'cat' }, 'cat/meow2', true, [L('f1', 'frog')], 0, NOW, yes)).toBeNull();
    const a = pickAnswer({ id: 'c', species: 'cat' }, 'cat/meow2', true, [L('f1', 'frog'), L('f2', 'frog')], 0, NOW, () => 0.4);
    expect(a && ['f1', 'f2']).toContain(a!.id);
  });

  it('the kangaroo’s alarm thump startles the others; his cluck does not', () => {
    expect(startles('roo-alarm')).toBe(true);
    expect(startles('roo-click')).toBe(false);
  });
});

describe('a pet only joins in when it is a good moment (PetController.answerCall / lookUp)', async () => {
  const { vi } = await import('vitest');
  const { PetController } = await import('../../src/main/pet-controller.js');
  const flag = await import('../../src/main/focus-flag.js');
  const pet = (over: { mode?: string; meeting?: boolean; fullscreen?: boolean; sounds?: boolean } = {}) => {
    const sent: string[] = [];
    const reactions: string[] = [];
    const pc = Object.create(PetController.prototype) as Record<string, unknown>;
    Object.assign(pc, {
      store: { get: () => ({ sounds: over.sounds ?? true, dndUntil: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, streamerMode: false, reducedMotion: 'off' }) },
      pack: { manifest: { type: 'procedural', model: 'frog', id: 'frog' } },
      overlays: { sendToPetDisplay: (_d: number, ch: string, msg: string) => ch === 'overlay:sfx' && sent.push(msg) },
      hh: { interruptState: () => ({ meeting: !!over.meeting, fullscreen: !!over.fullscreen }), voice: () => 0 },
      shy: null,
      guest: null,
      state: { displayId: 1, mode: over.mode ?? 'idle', behaviour: null },
      lastSfxAt: 0,
      queuedVocal: null,
      playReaction: (k: string) => reactions.push(k),
    });
    return { pc: pc as unknown as InstanceType<typeof PetController>, sent, reactions };
  };

  it('answers when idle, and stays quiet in a meeting, fullscreen, asleep, held, muted or during Focus', () => {
    vi.useFakeTimers();
    try {
      const ok = pet();
      expect(ok.pc.answerCall('pouch', 100)).toBe(true);
      vi.advanceTimersByTime(200);
      expect(ok.sent[0]).toMatch(/^clip:frog\/pouch[12]$/);
      for (const o of [{ meeting: true }, { fullscreen: true }, { mode: 'sleep' }, { mode: 'drag' }, { sounds: false }]) expect(pet(o).pc.answerCall('pouch', 100), JSON.stringify(o)).toBe(false);
      const spy = vi.spyOn(flag, 'focusFlag').mockReturnValue('focus' as ReturnType<typeof flag.focusFlag>);
      expect(pet().pc.answerCall('pouch', 100)).toBe(false);
      const f = pet();
      f.pc.lookUp();
      expect(f.reactions).toEqual([]);
      spy.mockRestore();
      const g = pet();
      g.pc.lookUp();
      expect(g.reactions).toEqual(['listen']);
      const m = pet({ meeting: true });
      m.pc.lookUp();
      expect(m.reactions).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
