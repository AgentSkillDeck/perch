/**
 * The one household budget and joint behaviours (design/multi-pet/SPEC.md §2.8). Pure.
 *
 * jointAmbient spends no setPiece token; jointSetPiece spends exactly one for the whole group; banter spends one
 * bubble per exchange; vocal cues spend one sound per behaviour. More pets never means more interruptions.
 */
import { can, spend, type BudgetState, type Gates } from '../behaviour/budget.js';
import type { JointDef } from './social-types.js';

/** Can this joint start under the shared budget? (Gates such as travel are checked by the director.) */
export function canStartJoint(b: BudgetState, def: Pick<JointDef, 'kind'>, gates: Gates, now: number, introduction = false): boolean {
  if (introduction) return true;
  if (def.kind === 'jointSetPiece') return can(b, 'setPiece', gates, now);
  return true;
}

/** Spend for the group, once. Returns the budget unchanged for ambient joints and introductions. */
export function spendForJoint(b: BudgetState, def: Pick<JointDef, 'kind'>, now: number, introduction = false): BudgetState {
  if (introduction || def.kind !== 'jointSetPiece') return b;
  return spend(b, 'setPiece', now);
}

/** Banter at the run's natural pause: one bubble token for the whole exchange, or play silently. */
export function tryBanterToken(b: BudgetState, gates: Gates, now: number): { budget: BudgetState; ok: boolean } {
  if (!can(b, 'bubble', gates, now)) return { budget: b, ok: false };
  return { budget: spend(b, 'bubble', now), ok: true };
}
