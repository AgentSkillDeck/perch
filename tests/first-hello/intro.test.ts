import { describe, expect, it } from 'vitest';
import { parsePet } from '../../src/main/behaviour-store.js';
import { INTRO_HELLO_DELAY_MS, INTRO_HINT_DELAY_MS, introLine, introStep, sanitizeIntroStage, toysHintLine, type IntroCtx } from '../../src/shared/first-hello.js';

const T0 = 1_000_000;
const open: IntroCtx = { now: T0, startedAt: T0, hintAt: null, gatesOpen: true, bubbles: true };

describe('first hello: the introduction', () => {
  it('says hello once, a few seconds after launch, then the toys hint a minute later', () => {
    expect(introStep('hello', { ...open, now: T0 + 1000 })).toEqual({ say: null, stage: 'hello' });
    expect(introStep('hello', { ...open, now: T0 + INTRO_HELLO_DELAY_MS })).toEqual({ say: 'hello', stage: 'hint' });
    const hintAt = T0 + INTRO_HELLO_DELAY_MS + INTRO_HINT_DELAY_MS;
    expect(introStep('hint', { ...open, now: hintAt - 1, hintAt })).toEqual({ say: null, stage: 'hint' });
    expect(introStep('hint', { ...open, now: hintAt, hintAt })).toEqual({ say: 'hint', stage: 'gestures' });
    expect(introStep('done', { ...open, now: hintAt * 2, hintAt })).toEqual({ say: null, stage: 'done' });
  });

  it('a closed gate (meeting, Quiet, full screen, asleep) only waits, and never says anything', () => {
    const shut = { ...open, gatesOpen: false };
    expect(introStep('hello', { ...shut, now: T0 + 3_600_000 })).toEqual({ say: null, stage: 'hello' });
    expect(introStep('hint', { ...shut, now: T0 + 3_600_000, hintAt: T0 })).toEqual({ say: null, stage: 'hint' });
    // the gate opens later: the hello comes then
    expect(introStep('hello', { ...open, now: T0 + 3_600_000 }).say).toBe('hello');
  });

  it('with speech bubbles off the introduction just ends (no surprise hello weeks later)', () => {
    expect(introStep('hello', { ...open, bubbles: false, now: T0 + 10_000 })).toEqual({ say: null, stage: 'done' });
    expect(introStep('hint', { ...open, bubbles: false, now: T0 + 10_000, hintAt: T0 })).toEqual({ say: null, stage: 'done' });
  });

  it('uses the pet name it is given, never a fixed one', () => {
    expect(introLine('Biscuit')).toBe("Hi, I'm Biscuit! Tap me to say hello.");
    expect(introLine('Mochi')).toContain('Mochi');
  });

  it('the toys hint names the little cat where each OS shows it', () => {
    expect(toysHintLine('darwin')).toMatch(/little cat up in your menu bar/);
    expect(toysHintLine('win32')).toMatch(/little cat by your clock \(try the \^\)/);
    expect(toysHintLine('linux')).toMatch(/little cat in your tray\./);
    for (const p of ['darwin', 'win32', 'linux']) expect(toysHintLine(p).length).toBeLessThanOrEqual(80);
  });

  it('an older behaviour file (no stage) reads as done: only a brand-new pet introduces itself', () => {
    expect(sanitizeIntroStage(undefined)).toBe('done');
    expect(sanitizeIntroStage('nonsense')).toBe('done');
    expect(sanitizeIntroStage('hello')).toBe('hello');
    expect(sanitizeIntroStage('hint')).toBe('hint');
    const base = { needs: { tiredness: 0.2 }, savedAt: 1 };
    expect(parsePet(base)?.intro).toBe('done');
    expect(parsePet({ ...base, intro: 'hint' })?.intro).toBe('hint');
  });
});
