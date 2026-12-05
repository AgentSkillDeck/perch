/**
 * Joint behaviours that have a script in the JointRun (./joint.ts, ./activities.ts). The director only ever offers
 * these: a behaviour that exists in social.json but has no script would start a no-op run that still spends a token
 * and a cooldown. Kept on its own (no imports) so the director and the run can both read it.
 */
export const SCRIPTED: ReadonlySet<string> = new Set(['greet', 'tag', 'followLeader', 'stareContest', 'copycat', 'napNear', 'scuffle', 'pounce', 'showOff', 'ballGame', 'groomEachOther', 'hideSeek', 'herd']);

export function hasScript(defId: string): boolean {
  return SCRIPTED.has(defId);
}
