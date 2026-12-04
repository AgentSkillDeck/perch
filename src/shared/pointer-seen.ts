/**
 * The overlay renderer tells main it heard a pointer move (forwarded or real), at most once every POINTER_SEEN_MS.
 * Main compares that with its own cursor samples to tell whether macOS is still forwarding pointer moves to the
 * click-through overlay (click-through.ts missedMove), so the pointer rescue need not poll fast while it is.
 */
export const POINTER_SEEN_MS = 200;

/** Report this move? Leading edge: the first move after a quiet spell goes at once, then one per POINTER_SEEN_MS. */
export function shouldReportPointer(now: number, lastSentAt: number): boolean {
  return now - lastSentAt >= POINTER_SEEN_MS;
}
