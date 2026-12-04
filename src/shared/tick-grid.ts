/**
 * Quiet timers on a shared wall-clock grid. Each pet's slow tick (250 ms awake, 1 s asleep) and the pointer rescue's
 * 250 ms backstop used to run at whatever phase they happened to start, so two pets and the rescue woke the main
 * process separately, several times a second. Landing every one of them on multiples of the same period makes them
 * fire together: one wakeup instead of three. The cadence itself does not change.
 */

/** The delay that lands the next wakeup on the next multiple of `periodMs` at least `minMs` away (wall clock). */
export function gridDelay(now: number, periodMs: number, minMs = 1): number {
  const into = ((now % periodMs) + periodMs) % periodMs;
  let d = periodMs - into;
  while (d < minMs) d += periodMs;
  return d;
}
