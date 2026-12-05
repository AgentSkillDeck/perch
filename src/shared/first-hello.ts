/**
 * The first five minutes: the pet introduces itself once, ever, then says once where its toys live; the launch
 * greeting fits the hour; and the pet knows its own name when asked without the AI brain.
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
 * `skip` = the day's greeting is used up without a word (a brand-new pet says its hello instead).
 */
export function launchGreeting(
  hour: number,
  ctx: { today: string; lastMorningDay: string | null; now: number; lastWelcomeBackAt: number; welcomeGapMs: number; introducing: boolean },
): 'morning' | 'welcomeBack' | 'skip' | null {
  if (hour < MORNING_FROM_HOUR || ctx.lastMorningDay === ctx.today) return null;
  if (ctx.introducing) return 'skip';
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

/**
 * What is left of the introduction: `hello` (say hi and the name), `hint` (say where the toys live), `gestures`
 * (say once that the pet can be thrown, squished and petted; skipped if you already picked it up), `done`.
 * A behaviour file from before this existed has no stage, which reads as `done`: only a brand-new pet says hello.
 */
export type IntroStage = 'hello' | 'hint' | 'gestures' | 'done';

export function sanitizeIntroStage(v: unknown): IntroStage {
  return v === 'hello' || v === 'hint' || v === 'gestures' ? v : 'done';
}

/** The hello waits this long after launch, so it follows the pet appearing instead of landing on top of it. */
export const INTRO_HELLO_DELAY_MS = 4000;
/** The toys hint comes this long after the hello, or a few seconds after the first tap, whichever is first. */
export const INTRO_HINT_DELAY_MS = 60_000;
export const INTRO_HINT_AFTER_TAP_MS = 5000;
/** The gestures hint comes this long after the toys hint (never stacked on it). */
export const INTRO_GESTURES_DELAY_MS = 90_000;

export interface IntroCtx {
  now: number;
  /** when the pet started (launch) */
  startedAt: number;
  /** when the hint is due (set once the hello was said), or null */
  hintAt: number | null;
  /** nothing in the way: no meeting, Quiet, quiet hours, full screen, pause or shy */
  gatesOpen: boolean;
  /** speech bubbles are on (with them off there is nothing to say, so the introduction just ends) */
  bubbles: boolean;
}

export interface IntroStep {
  say: 'hello' | 'hint' | 'gestures' | null;
  stage: IntroStage;
}

/** One step of the introduction. Never says anything with a gate closed; a closed gate only waits. */
export function introStep(stage: IntroStage, ctx: IntroCtx): IntroStep {
  if (stage === 'done') return { say: null, stage };
  if (!ctx.bubbles) return { say: null, stage: 'done' };
  if (!ctx.gatesOpen) return { say: null, stage };
  if (stage === 'hello') {
    if (ctx.now - ctx.startedAt < INTRO_HELLO_DELAY_MS) return { say: null, stage };
    return { say: 'hello', stage: 'hint' };
  }
  if (ctx.hintAt === null || ctx.now < ctx.hintAt) return { say: null, stage };
  return stage === 'hint' ? { say: 'hint', stage: 'gestures' } : { say: 'gestures', stage: 'done' };
}

/**
 * The pet was picked up (a drag) before the gestures hint: it has been found, so the hint never comes.
 * Any other stage is left alone.
 */
export function introAfterDrag(stage: IntroStage): IntroStage {
  return stage === 'gestures' ? 'done' : stage;
}

/** The once-only gestures hint: the things a tap doesn't show. */
export function gesturesHintLine(): string {
  return 'Psst: drag me to throw me, hold to squish, rub for a pat.';
}

/** "Hi, I'm Mochi! Tap me to say hello." with the pet's current name. */
export function introLine(name: string): string {
  return `Hi, I'm ${name}! Tap me to say hello.`;
}

/**
 * Where the toys live. The tray icon is the same small sitting cat on every OS (resources/icons/tray*): in the
 * macOS menu bar, by the clock on Windows (often under the ^ overflow at first), in the panel's tray on Linux.
 */
export function toysHintLine(platform: string): string {
  if (platform === 'darwin') return 'Psst: my toys are behind the little cat up in your menu bar.';
  // Windows 11 puts a new tray icon under the ^ (hidden icons) at first
  if (platform === 'win32') return 'Psst: my toys are behind the little cat by your clock (try the ^).';
  return 'Psst: my toys are behind the little cat in your tray.';
}

/** The reply to "what's your name?" without the AI brain; the Den note only the first time. */
export function nameReply(name: string, firstTime: boolean): string {
  return firstTime ? `I'm ${name}! You can give me a new name in the Den.` : `I'm ${name}!`;
}

const NAME_QUESTION =
  /^(?:(?:and |so |hey |hi |hello |um |oh )*)(?:whats|what is|whats is|wats|what s) (?:your|ur|yer) name|^(?:who are you|who r u|who are u|who you are)\b|^(?:do you have|have you got|got) a name\b|^(?:what do i|what should i|what can i) call you\b|^(?:what do they|what do people) call you\b|^(?:tell me|say) your name\b|^your name\b/;

/** "What's your name?", "who are you", "what do I call you": the pet answers with its own name. */
export function isNameQuestion(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.split(' ').length > 8) return false;
  return NAME_QUESTION.test(t);
}

/** The first-run arrival: a brand-new pet drops in from a little above the floor and lands. */
export const ARRIVAL_DROP_PX = 140;
/** a drop shorter than this is not worth it (a short display): the pet just appears */
export const ARRIVAL_MIN_DROP_PX = 48;
/** the pet's overlay has loaded: drop this long after, so the pet model is drawn before it falls */
export const ARRIVAL_AFTER_READY_MS = 150;
/** the overlay never came: give up and let the pet appear where it is */
export const ARRIVAL_GIVE_UP_MS = 6000;

export interface ArrivalCtx {
  reducedMotion: boolean;
  fullscreen: boolean;
  meeting: boolean;
  /** Quiet, quiet hours, a pause or shy */
  quiet: boolean;
}

/**
 * Where the drop starts (the feet y, DIP), or null to just appear on the floor: under reduced motion, in full screen,
 * a meeting or Quiet, or when the display is too short. The whole pet stays inside the display's top edge.
 */
export function arrivalStartY(
  d: { bounds: { y: number }; workArea: { y: number; height: number } },
  petHeight: number,
  ctx: ArrivalCtx,
): number | null {
  if (ctx.reducedMotion || ctx.fullscreen || ctx.meeting || ctx.quiet) return null;
  const floor = d.workArea.y + d.workArea.height;
  const top = Math.max(d.bounds.y, d.workArea.y) + petHeight; // highest feet y with the head still on screen
  const drop = Math.min(ARRIVAL_DROP_PX, floor - top);
  return drop >= ARRIVAL_MIN_DROP_PX ? floor - drop : null;
}
