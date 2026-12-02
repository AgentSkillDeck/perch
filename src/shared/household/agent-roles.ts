/**
 * Coding-agent reactions split across pets (design/multi-pet/SPEC.md §3.7). Pure.
 * The watcher is the pet with the highest curiosity + 0.5 × curious − tiredness. Watcher i takes session i (by start
 * time) up to the pet count; extra sessions go to the last watcher. Sleeping pets are never assigned. After 30 min a
 * shift change hands the watch to an awake, available pet.
 */
import type { WorldPet } from './world.js';

export interface AgentSessionRef {
  id: string;
  startedAt: number;
}

export function watcherScore(p: WorldPet): number {
  return p.needs.curiosity + 0.5 * p.personality.curious - p.needs.tiredness;
}

/** session id → pet id. Empty when every pet sleeps. */
export function assignWatchers(pets: readonly WorldPet[], sessions: readonly AgentSessionRef[]): Record<string, string> {
  const awake = pets.filter((p) => !p.asleep).sort((a, b) => watcherScore(b) - watcherScore(a));
  if (awake.length === 0) return {};
  const out: Record<string, string> = {};
  [...sessions].sort((a, b) => a.startedAt - b.startedAt).forEach((s, i) => {
    out[s.id] = awake[Math.min(i, awake.length - 1)].id;
  });
  return out;
}

/** agentLong: the relief pet for `watcherId` (awake, available, not already watching), or null (no shift change). */
export function shiftChange(watcherId: string, pets: readonly WorldPet[], watching: ReadonlySet<string>): string | null {
  const watcher = pets.find((p) => p.id === watcherId);
  if (!watcher) return null;
  const relief = pets
    .filter((p) => p.id !== watcherId && !p.asleep && p.available && !watching.has(p.id) && p.displayId === watcher.displayId)
    .sort((a, b) => watcherScore(b) - watcherScore(a));
  return relief[0]?.id ?? null;
}
