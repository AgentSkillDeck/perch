/**
 * Supporting Perch: the fixed links, and the one milestone thank-you card (design research #1, "the thank-you loop").
 * Pure, no Electron. Main holds the URLs; a page only ever names a link id.
 *
 * The card's rules, all checked here:
 *   - it follows a real milestone: 30 days together (from the first launch) or 500 taps and pets in total;
 *   - one card, ever (MAX_CARDS), for the first milestone reached; "Not now" ends the cards for good;
 *   - never in the first 7 days, never within 90 days of the last card;
 *   - never in quiet hours, Quiet mode or a meeting, never in kid-safe mode, never when the user switched prompts off;
 *   - it shows only inside the menu-bar panel or the Den, never over the desktop. No badge, no counter.
 */

// ---------------------------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------------------------

export const KOFI_URL = 'https://ko-fi.com/laxsociety';
export const SUPPORT_PAGE_URL = 'https://agentskilldeck.github.io/perch/support/';
/** GitHub Sponsors is waiting for approval. Flip this one constant to show the button and allow the link. */
export const GITHUB_SPONSORS_ENABLED = false;
export const GITHUB_SPONSORS_URL = 'https://github.com/sponsors/LaxSociety';
export const REPO_URL = 'https://github.com/AgentSkillDeck/perch';
export const ISSUES_URL = 'https://github.com/AgentSkillDeck/perch/issues/new/choose';
/** what "Copy link" puts on the clipboard */
export const SHARE_URL = 'https://agentskilldeck.github.io/perch/';

export const SUPPORT_LINKS = ['kofi', 'sponsors', 'page', 'star', 'issues'] as const;
export type SupportLink = (typeof SUPPORT_LINKS)[number];

export function isSupportLink(v: unknown): v is SupportLink {
  return typeof v === 'string' && (SUPPORT_LINKS as readonly string[]).includes(v);
}

/** Links where money changes hands (or that lead straight there). */
export function isDonationLink(link: SupportLink): boolean {
  return link === 'kofi' || link === 'sponsors' || link === 'page';
}

/** The fixed URL for a link id, or null when it is switched off (Sponsors until approved). */
export function supportLinkUrl(link: SupportLink, sponsorsEnabled: boolean = GITHUB_SPONSORS_ENABLED): string | null {
  switch (link) {
    case 'kofi':
      return KOFI_URL;
    case 'sponsors':
      return sponsorsEnabled ? GITHUB_SPONSORS_URL : null;
    case 'page':
      return SUPPORT_PAGE_URL;
    case 'star':
      return REPO_URL;
    case 'issues':
      return ISSUES_URL;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The milestone card
// ---------------------------------------------------------------------------------------------------------------

export const DAY_MS = 86_400_000;
/** no card in the first week, whatever else happened */
export const SETTLE_DAYS = 7;
export const DAYS_MILESTONE = 30;
export const TAPS_MILESTONE = 500;
/** at most one card per 90 days */
export const COOLDOWN_DAYS = 90;
/**
 * How many cards, ever. One: "a thank-you card, shown once". The 90-day cooldown and the second milestone are built
 * and tested for the day this is raised.
 */
export const MAX_CARDS = 1;
/** an unanswered card stops showing after two weeks (the milestone stays used) */
export const CARD_SHOW_DAYS = 14;

export const MILESTONES = ['days30', 'taps500'] as const;
export type Milestone = (typeof MILESTONES)[number];

export interface SupportCardState {
  /** milestones that already had their card (answered or not) */
  shown: Milestone[];
  /** when the last card first appeared (ms epoch) */
  lastShownAt: number | null;
  /** the card showing now, until it is answered or CARD_SHOW_DAYS pass */
  active: Milestone | null;
  /** "Not now": no more cards, ever */
  dismissed: boolean;
}

export function defaultSupportCard(): SupportCardState {
  return { shown: [], lastShownAt: null, active: null, dismissed: false };
}

function isMilestone(v: unknown): v is Milestone {
  return typeof v === 'string' && (MILESTONES as readonly string[]).includes(v);
}

const finiteTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Untrusted settings value to a card state; junk falls back to `base`. */
export function sanitizeSupportCard(raw: unknown, base: SupportCardState = defaultSupportCard()): SupportCardState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const shown = Array.isArray(r.shown) ? [...new Set(r.shown.filter(isMilestone))] : base.shown;
  const lastShownAt = r.lastShownAt === null ? null : finiteTime(r.lastShownAt) ? Math.round(r.lastShownAt) : base.lastShownAt;
  const active = r.active === null ? null : isMilestone(r.active) ? r.active : base.active;
  const dismissed = typeof r.dismissed === 'boolean' ? r.dismissed : base.dismissed;
  return { shown, lastShownAt, active: active && shown.includes(active) ? active : null, dismissed };
}

/** A first-launch time from settings: a positive finite ms epoch, else null. */
export function sanitizeFirstRunAt(raw: unknown, fallback: number | null): number | null {
  if (raw === null) return null;
  return finiteTime(raw) ? Math.round(raw) : fallback;
}

export interface SupportContext {
  now: number;
  /** first launch (ms epoch); null = not recorded yet, so no card */
  firstRunAt: number | null;
  /** taps and pets in total, ever */
  taps: number;
  /** the "Thank-you card at milestones" switch */
  promptsOn: boolean;
  kidMode: boolean;
  /** quiet hours or Quiet mode */
  quiet: boolean;
  /** shy, camera or mic on, a screen share */
  meeting: boolean;
}

/** Milestones reached so far, oldest kind first. */
export function reachedMilestones(ctx: Pick<SupportContext, 'now' | 'firstRunAt' | 'taps'>): Milestone[] {
  const out: Milestone[] = [];
  if (ctx.firstRunAt !== null && ctx.now - ctx.firstRunAt >= DAYS_MILESTONE * DAY_MS) out.push('days30');
  if (Number.isFinite(ctx.taps) && ctx.taps >= TAPS_MILESTONE) out.push('taps500');
  return out;
}

export type CardBlock = 'off' | 'kid' | 'dismissed' | 'quiet' | 'meeting' | null;

/**
 * Why no card may show right now (null = nothing blocks it). These hold for an active card too.
 *
 * Kid-safe mode does not block the card: it is a thank-you, not a payment, and kid-safe is on by default, so blocking
 * it would hide it from nearly everyone.
 */
export function cardBlock(card: SupportCardState, ctx: SupportContext): CardBlock {
  if (!ctx.promptsOn) return 'off';
  if (card.dismissed) return 'dismissed';
  if (ctx.quiet) return 'quiet';
  if (ctx.meeting) return 'meeting';
  return null;
}

/** Days until another card may start (0 = it may). */
export function cooldownLeftDays(card: SupportCardState, now: number): number {
  if (card.lastShownAt === null) return 0;
  return Math.max(0, Math.ceil((card.lastShownAt + COOLDOWN_DAYS * DAY_MS - now) / DAY_MS));
}

/**
 * Step the card state for `ctx`: expire an old unanswered card, and start a new one when a milestone is due and
 * nothing blocks it. Returns the same object when nothing changes (so callers can skip a write).
 */
export function stepSupportCard(card: SupportCardState, ctx: SupportContext, maxCards: number = MAX_CARDS): SupportCardState {
  if (card.active !== null && card.lastShownAt !== null && ctx.now - card.lastShownAt >= CARD_SHOW_DAYS * DAY_MS) {
    return { ...card, active: null };
  }
  if (card.active !== null) return card;
  if (card.shown.length >= maxCards) return card;
  if (cardBlock(card, ctx) !== null) return card;
  if (ctx.firstRunAt === null || ctx.now - ctx.firstRunAt < SETTLE_DAYS * DAY_MS) return card;
  if (cooldownLeftDays(card, ctx.now) > 0) return card;
  const due = reachedMilestones(ctx).find((m) => !card.shown.includes(m));
  if (!due) return card;
  return { ...card, shown: [...card.shown, due], lastShownAt: ctx.now, active: due };
}

/** The card to draw now, or null. Blocks hide an active card without using it up. */
export function visibleSupportCard(card: SupportCardState, ctx: SupportContext): Milestone | null {
  if (card.active === null) return null;
  if (card.lastShownAt !== null && ctx.now - card.lastShownAt >= CARD_SHOW_DAYS * DAY_MS) return null;
  return cardBlock(card, ctx) === null ? card.active : null;
}

export type CardAnswer = 'thanks' | 'notnow';

/** "Say thanks" closes this card; "Not now" closes it and every later one. */
export function answerSupportCard(card: SupportCardState, answer: CardAnswer): SupportCardState {
  return { ...card, active: null, dismissed: card.dismissed || answer === 'notnow' };
}

export interface CardCopy {
  title: string;
  body: string;
}

/** The card's words. One line from the pet, one plain sentence, no guilt. */
export function supportCardCopy(m: Milestone, petName: string): CardCopy {
  const name = petName.trim() || 'Your pet';
  const title = m === 'days30' ? `${name} and you: 30 days together 🐾` : `${name} has had 500 pats and taps 🐾`;
  return { title, body: 'Perch is free and made by one person. If it has made your days a little nicer, you can say thanks.' };
}

/** What the panel and the Den need to draw the card. Absent = no card. */
export interface SupportCardView {
  milestone: Milestone;
  title: string;
  body: string;
}

// ---------------------------------------------------------------------------------------------------------------
// The lifetime tap tally (kept in its own small file by main, not in settings: it changes on every tap)
// ---------------------------------------------------------------------------------------------------------------

/** Counting past this is pointless: the only milestone is 500. */
export const TALLY_CAP = 1_000_000;

/** Untrusted tally file contents to a count. */
export function parseTapTally(raw: unknown): number {
  if (typeof raw !== 'object' || raw === null) return 0;
  const n = (raw as Record<string, unknown>).taps;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(TALLY_CAP, Math.floor(n)) : 0;
}

// ---------------------------------------------------------------------------------------------------------------
// "Support Perch ☕" entries and the one-time hint bubble
// ---------------------------------------------------------------------------------------------------------------

/** The label on every "Support Perch" entry: the tray menu, the panel footer, the Den's About pane. */
export const SUPPORT_LABEL = 'Support Perch ☕';

/** The pet's one line, said once, ever. Tapping the bubble opens SUPPORT_PAGE_URL. */
export const SUPPORT_HINT_TEXT = 'If I make your day nicer, you can buy me a treat ☕';
/** Marks the hint's bubble so a tap on it opens the support page (SayMessage.tap). */
export const SUPPORT_HINT_TAP = 'support';
/** together at least this long (from the first launch) */
export const HINT_DAYS = 14;
/** and at least this many taps and pets in total */
export const HINT_INTERACTIONS = 30;
/** a tap on the hint's bubble counts for this long after it was said (the bubble is gone well before) */
export const HINT_TAP_WINDOW_MS = 60_000;

export interface SupportHintContext {
  now: number;
  firstRunAt: number | null;
  /** taps and pets in total, ever */
  taps: number;
  /** Settings › "Show support hints" */
  hintsOn: boolean;
  /** already said once */
  shown: boolean;
  /** "Not now" on the milestone card: no more asking, in any form */
  dismissed: boolean;
  /** Quiet mode or quiet hours */
  quiet: boolean;
  streamerMode: boolean;
  /** shy, a meeting, a recording, full screen, paused, speech bubbles off, asleep: the pet can't talk right now */
  busy: boolean;
}

/** The hint may be said now. Pure: every rule is here. */
export function supportHintDue(c: SupportHintContext): boolean {
  if (c.shown || !c.hintsOn || c.dismissed) return false;
  if (c.quiet || c.streamerMode || c.busy) return false;
  if (c.firstRunAt === null || c.now - c.firstRunAt < HINT_DAYS * DAY_MS) return false;
  return Number.isFinite(c.taps) && c.taps >= HINT_INTERACTIONS;
}
