/**
 * A napping pet patted rolls over or stretches without waking (src/shared/behaviour/touch.ts): its eyes stay closed
 * through the whole reaction, on every species. Banjo used to open his eyes on his back.
 */
import { describe, expect, it } from 'vitest';
import { getRig, RIGS } from '../src/renderer/overlay/pets/index.js';
import { idlePose, type PetPose } from '../src/renderer/overlay/pets/types.js';
import { NAP_REACTIONS, sleepsThrough, TOUCH_REACTIONS } from '../src/shared/behaviour/touch.js';

/** every built-in rig, so a new species is checked too */
const SPECIES = RIGS.map((r) => r.id);

function eyesAfter(species: string, pose: Partial<PetPose>, seconds = 1.5): string[] {
  const rig = getRig(species)!.create();
  const p: PetPose = { ...idlePose(), ...pose };
  const seen: string[] = [];
  for (let i = 0; i < seconds * 30; i++) {
    p.t = i / 30;
    p.time = 100 + i / 30;
    rig.update(p, 1 / 30);
    seen.push(rig.eyeState!());
  }
  rig.dispose();
  return seen;
}

describe('sleepy reactions keep the eyes closed', () => {
  it('covers every built-in species, Banjo included', () => {
    expect(SPECIES).toContain('kangaroo');
    expect(SPECIES.length).toBeGreaterThanOrEqual(11);
  });

  it('only the sleep-through reactions set the flag', () => {
    expect(NAP_REACTIONS).toEqual(['sleepyStretch', 'rollOver']);
    expect(sleepsThrough('rollOver')).toBe(true);
    expect(sleepsThrough('sleepyStretch')).toBe(true);
    expect(sleepsThrough('headpat')).toBe(false);
    expect(sleepsThrough('bellyUp')).toBe(false);
    expect(sleepsThrough(undefined)).toBe(false);
  });

  for (const species of SPECIES) {
    it(`${species}: every frame of a roll-over and a sleepy stretch has closed eyes, even while petted`, () => {
      for (const id of NAP_REACTIONS as ('sleepyStretch' | 'rollOver')[]) {
        for (const anim of [TOUCH_REACTIONS[id].anim, TOUCH_REACTIONS[id].calmAnim]) {
          const seen = eyesAfter(species, { anim, asleep: true, pet: 0.8 });
          expect(new Set(seen), `${species} ${id} ${anim}`).toEqual(new Set(['closed']));
        }
      }
    });
  }

  it('awake, the same poses keep their own eyes (the flag is what closes them)', () => {
    // Banjo on his back, awake (a belly rub): eyes open, as designed
    expect(eyesAfter('kangaroo', { anim: 'coma' }).at(-1)).not.toBe('closed');
  });
});
