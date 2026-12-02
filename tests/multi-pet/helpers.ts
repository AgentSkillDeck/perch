import type { Needs } from '../../src/shared/behaviour/vocab.js';
import { requireSpecies } from '../../src/shared/species/index.js';
import type { World, WorldPet } from '../../src/shared/household/world.js';
import type { JointAction, PetActionOut } from '../../src/shared/household/joint.js';
import { defaultBudget, type Gates } from '../../src/shared/behaviour/budget.js';
import { defaultSocial } from '../../src/shared/settings.js';
import type { DirectorCtx } from '../../src/shared/household/director.js';

export const DISPLAY = { left: 0, right: 1470, y: 886 };

export function wpet(id: string, species: string, x: number, over: Partial<WorldPet> = {}): WorldPet {
  const sp = requireSpecies(species);
  const needs: Needs = { tiredness: 0.3, boredom: 0.6, affection: 0.4, curiosity: 0.5 };
  return { id, species, name: sp.defaultName, x, y: DISPLAY.y, width: 64, height: 64, displayId: 1, facing: 1, asleep: false, available: true, needs, personality: sp.personality, mood: 'content', ...over };
}

export function world(now: number, pets: WorldPet[]): World {
  return { now, pets, floors: { 1: { ...DISPLAY }, 2: { left: 1470, right: 3390, y: 1000 } } };
}

export const GATES: Gates = { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true };

export function ctx(now: number, over: Partial<DirectorCtx> = {}): DirectorCtx {
  return { now, social: defaultSocial(), reducedMotion: false, travelAllowed: true, activity: 'present', budget: defaultBudget(now), gates: GATES, blocked: false, ...over };
}

/**
 * A tiny body simulation for JointRun tests: goTo moves the pet at walk 60 / run 260 px/s toward its target,
 * anims are recorded. Returns the world after `dtMs`.
 */
export class Sim {
  targets: Record<string, { x: number; speed: number }> = {};
  log: { at: number; petId: string; action: JointAction }[] = [];
  constructor(public w: World) {}
  apply(now: number, actions: PetActionOut[]): void {
    for (const a of actions) {
      this.log.push({ at: now, petId: a.petId, action: a.action });
      if (a.action.type === 'goTo') this.targets[a.petId] = { x: a.action.x, speed: a.action.speed === 'run' ? 260 : 60 };
      if (a.action.type === 'release') delete this.targets[a.petId];
    }
  }
  advance(now: number, dtMs: number): World {
    const pets = this.w.pets.map((p) => {
      const t = this.targets[p.id];
      if (!t) return p;
      const step = (t.speed * dtMs) / 1000;
      const dx = t.x - p.x;
      const x = Math.abs(dx) <= step ? t.x : p.x + Math.sign(dx) * step;
      return { ...p, x, facing: (dx >= 0 ? 1 : -1) as 1 | -1 };
    });
    this.w = { ...this.w, now, pets };
    return this.w;
  }
}
