/**
 * The first five minutes: the launch greeting fits the hour (no "Good morning!" at 9 pm).
 *
 * Everything here is pure (no Electron), so the controller only feeds it the clock and the gates.
 */

/** Morning lines (and the launch "morning" greeting) only from 04:00 up to noon. */
export const MORNING_FROM_HOUR = 4;
export const MORNING_UNTIL_HOUR = 12;

export function isMorningHour(hour: number): boolean {
  return hour >= MORNING_FROM_HOUR && hour < MORNING_UNTIL_HOUR;
}

/**
 * The launch greeting (the first launch of the local day only): a morning line from 04:00 to noon, a welcomeBack
 * line later (at most one per `welcomeGapMs`), nothing before 04:00 or once today's launch greeting was used.
 */
export function launchGreeting(
  hour: number,
  ctx: { today: string; lastMorningDay: string | null; now: number; lastWelcomeBackAt: number; welcomeGapMs: number },
): 'morning' | 'welcomeBack' | null {
  if (hour < MORNING_FROM_HOUR || ctx.lastMorningDay === ctx.today) return null;
  if (isMorningHour(hour)) return 'morning';
  return ctx.now - ctx.lastWelcomeBackAt >= ctx.welcomeGapMs ? 'welcomeBack' : null;
}

/** A line that only fits the morning ("Morning! The world went white overnight."): kept for 04:00 to noon. */
export function mentionsMorning(text: string): boolean {
  return /\b(?:morning|breakfast|dawn|sunrise)\b/i.test(text);
}

/** Lines fit for this hour: outside the morning, the ones that say "morning" (or breakfast, dawn) drop out. */
export function fitsHour<T extends { say: string }>(lines: readonly T[], hour: number): readonly T[] {
  return isMorningHour(hour) ? lines : lines.filter((l) => !mentionsMorning(l.say));
}
