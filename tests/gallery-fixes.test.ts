/**
 * Regressions for the rendering bugs the gallery capture found (docs/GALLERY.md "Known rendering issues").
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitHeightFor, VISIBLE_TOP, wideStepFor } from '../src/renderer/overlay/pets/fit';
import { placeMini, wrapMini } from '../src/renderer/overlay/mini-rig';
import { getRig } from '../src/renderer/overlay/pets/index';
import { idlePose } from '../src/renderer/overlay/pets/types';
import { EXTRA_LINES } from '../src/shared/species/extra-lines';
import { fillSlots } from '../src/shared/lines';

describe('1. camera fit includes the ears', () => {
  it('the bunny fits higher than its nominal height, the cat keeps its own', () => {
    const bunny = getRig('bunny')!.create();
    const cat = getRig('cat')!.create();
    expect(fitHeightFor(bunny)).toBeGreaterThan(bunny.height);
    expect(fitHeightFor(cat)).toBeGreaterThanOrEqual(cat.height);
  });
  it('every built-in rig keeps its top under the visible top of the canvas', () => {
    for (const id of ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo']) {
      const rig = getRig(id)!.create();
      const fit = fitHeightFor(rig);
      const box = new THREE.Box3().setFromObject(rig.root);
      expect(box.max.y, id).toBeLessThan(fit * VISIBLE_TOP);
    }
  });
});

describe('2. canvas widens for wide poses', () => {
  it('steps 1 / 1.5 / 2 with a 12 % margin', () => {
    expect(wideStepFor(1.0, 1.6)).toBe(1);
    expect(wideStepFor(1.5, 1.6)).toBe(1.5);
    expect(wideStepFor(2.5, 1.6)).toBe(2);
    expect(wideStepFor(9, 1.6)).toBe(2);
  });
});

describe('3. pet rain minis survive the rig animating its own root', () => {
  it('the holder keeps the placement after rig.update() moves root', () => {
    const rig = getRig('cat')!.create();
    const holder = wrapMini(rig);
    expect(holder.visible).toBe(false);
    expect(rig.root.parent).toBe(holder);
    placeMini(holder, rig, { x: 300, y: 100, size: 50, rot: 0.3 }, 0, 1);
    // several frames of the fall animation, as the effects loop does
    for (let i = 0; i < 20; i++) rig.update({ ...idlePose(), anim: 'fall', t: i / 30, time: i / 30 }, 1 / 30);
    expect(holder.visible).toBe(true);
    expect(holder.position.x).toBe(300);
    expect(holder.position.y).toBe(-125);
    expect(holder.scale.x).toBeCloseTo(50 / rig.height, 5);
    const world = new THREE.Box3().setFromObject(holder);
    // the copy really is ~50 px tall on the effects canvas, not 1 unit at the origin
    expect(world.max.y - world.min.y).toBeGreaterThan(30);
    expect(world.max.y - world.min.y).toBeLessThan(90);
  });
  it('fade shrinks the holder, landing clears the spin', () => {
    const rig = getRig('dog')!.create();
    const holder = wrapMini(rig);
    placeMini(holder, rig, { x: 0, y: 0, size: 40, rot: 1, landed: true }, 0, 0.5);
    expect(holder.rotation.z).toBe(0);
    expect(holder.scale.y).toBeCloseTo((40 / rig.height) * 0.5, 5);
  });
});

describe('5. agentQuiet lines can name the agent', () => {
  it("every species has a \"{agent}'s waiting for you\" line and the slot fills", () => {
    for (const [id, lines] of Object.entries(EXTRA_LINES)) {
      const hit = lines.find((l) => l.trigger === 'agentQuiet' && l.say.includes("{agent}'s waiting for you"));
      expect(hit, id).toBeTruthy();
      expect(fillSlots(hit!.say, { name: 'Mochi', tap_count: 0, time_of_day: 'morning', agent: 'Claude' })).toContain("Claude's waiting for you");
    }
  });
});
