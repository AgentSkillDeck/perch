/**
 * Whether a focus session's focus phase is running, read by every pet controller (household-wide quiet) and set only
 * by the FocusKeeper (src/main/focus.ts). 'away' = the session is paused while the user is away. Plain module state:
 * reading it costs nothing on the hot tick path.
 */
export type FocusFlag = 'off' | 'on' | 'away';

let flag: FocusFlag = 'off';

export function focusFlag(): FocusFlag {
  return flag;
}

export function setFocusFlag(v: FocusFlag): void {
  flag = v;
}
