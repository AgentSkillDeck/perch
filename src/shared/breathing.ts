/** Breathing patterns for "Breathe with me". Pure. */

export interface BreathPhase {
  label: string;
  seconds: number;
  /** -1 exhaled → +1 inhaled at the END of the phase */
  to: number;
}

export const PATTERNS: Record<string, BreathPhase[]> = {
  '478': [
    { label: 'breathe in…', seconds: 4, to: 1 },
    { label: 'hold…', seconds: 7, to: 1 },
    { label: 'breathe out…', seconds: 8, to: -1 },
  ],
  box: [
    { label: 'breathe in…', seconds: 4, to: 1 },
    { label: 'hold…', seconds: 4, to: 1 },
    { label: 'breathe out…', seconds: 4, to: -1 },
    { label: 'hold…', seconds: 4, to: -1 },
  ],
};

export function patternLength(p: BreathPhase[]): number {
  return p.reduce((a, x) => a + x.seconds, 0);
}

/** Breath value (-1..1) at time `t` seconds into a looping pattern. */
export function breathAt(p: BreathPhase[], t: number): { value: number; phase: BreathPhase; phaseT: number } {
  const len = patternLength(p);
  let x = ((t % len) + len) % len;
  let from = p[p.length - 1].to;
  for (const ph of p) {
    if (x <= ph.seconds) {
      const k = ph.seconds > 0 ? x / ph.seconds : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      return { value: from + (ph.to - from) * e, phase: ph, phaseT: x };
    }
    x -= ph.seconds;
    from = ph.to;
  }
  return { value: from, phase: p[p.length - 1], phaseT: 0 };
}
