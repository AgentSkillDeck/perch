import { describe, expect, it } from 'vitest';
import { driftProfile, EDGE_HEIGHT } from '../../src/renderer/overlay/season-edge.js';
import { getTrick } from '../../src/shared/tricks/index.js';

describe('season edge (static decoration)', () => {
  it('the snow drift stays inside its strip, is deterministic and piles up at the corners', () => {
    const h = EDGE_HEIGHT.snow;
    const p = driftProfile(1440, h);
    expect(p).toEqual(driftProfile(1440, h));
    for (const y of p) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(h * 0.65 + 0.1); // at least a third of the strip is always snow
    }
    const mid = p.slice(Math.floor(p.length * 0.4), Math.floor(p.length * 0.6));
    expect(Math.min(p[0], p[p.length - 1])).toBeLessThan(Math.min(...mid)); // deeper (smaller y) at the edges
  });

  it('strips are thin', () => {
    for (const h of Object.values(EDGE_HEIGHT)) expect(h).toBeLessThanOrEqual(32);
  });

  it('the snow trick reuses each rig’s own anims', () => {
    const t = getTrick('snowshake')!;
    expect(t.animFor?.('penguin')).toBe('slide');
    expect(t.animFor?.('guineapig')).toBe('shake');
    expect(t.animFor?.('some-custom-pack')).toBe('happy');
  });
});
