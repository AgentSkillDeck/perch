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
