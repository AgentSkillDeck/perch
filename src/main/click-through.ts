/**
 * Click-through bookkeeping for the overlay (pure, unit-tested).
 *
 * macOS / Windows: the overlay ignores the mouse (forwarding moves) and the renderer asks for clicks only while the
 * pointer is over the pet, a bubble or the compose field. If that request is ever left standing (a missed leave, the
 * cursor jumping to another display, a renderer stall), the overlay would swallow every click on its display. The
 * watchdog in OverlayManager samples the real cursor and forces click-through again once the cursor has been outside
 * every hit region the renderer reported for longer than WATCHDOG_GRACE_MS.
 */
import type { Rect } from '../shared/ipc.js';
import { POINTER_SEEN_MS } from '../shared/pointer-seen.js';

export { POINTER_SEEN_MS };

/** How long an interactive overlay may see the cursor outside all of its hit regions before it is forced back. */
export const WATCHDOG_GRACE_MS = 1000;
/** Sampling period of the watchdog while any overlay is interactive. */
export const WATCHDOG_INTERVAL_MS = 200;
/** Slack around each region (the renderer's own hit tests pad by up to 8 px). */
export const REGION_PAD = 12;

/** Renderer rects are window-local; the window sits at `frame` (display-local) on a display at `origin` (global). */
export function regionsToGlobal(rects: readonly Rect[], frame: Rect | null, origin: { x: number; y: number }): Rect[] {
  const fx = (frame?.x ?? 0) + origin.x;
  const fy = (frame?.y ?? 0) + origin.y;
  return rects.map((r) => ({ x: r.x + fx, y: r.y + fy, width: r.width, height: r.height }));
}

export function pointInRegions(p: { x: number; y: number }, regions: readonly Rect[], pad = REGION_PAD): boolean {
  return regions.some((r) => p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad);
}

/**
 * A drag or squish switches the watchdog off, because the cursor may legitimately be anywhere. A hold this long is
 * treated as a lost release instead: the watchdog works again, so a pet stuck in "held" can never leave the overlay
 * swallowing every click (users saw the pet follow the cursor and could not click or close anything).
 */
export const MAX_HOLD_MS = 20_000;

/** Track how long the pointer has been held; `held` is false once the hold is older than `maxMs`. */
export function holdStep(rawHeld: boolean, since: number | null, now: number, maxMs = MAX_HOLD_MS): { since: number | null; held: boolean } {
  if (!rawHeld) return { since: null, held: false };
  const s = since ?? now;
  return { since: s, held: now - s <= maxMs };
}

export interface WatchdogInput {
  now: number;
  /** is the overlay currently taking mouse input? */
  interactive: boolean;
  /** global cursor position (DIP) */
  cursor: { x: number; y: number };
  /** the renderer's hit regions, global */
  regions: readonly Rect[];
  /** a drag or squish holds the pointer: the cursor may legitimately be anywhere */
  pointerHeld: boolean;
  /** when the cursor was first seen outside every region (null = it is inside, or the overlay is not interactive) */
  outsideSince: number | null;
}

export interface WatchdogResult {
  outsideSince: number | null;
  /** force the overlay back to click-through now */
  force: boolean;
}

export function watchdogStep(i: WatchdogInput, graceMs = WATCHDOG_GRACE_MS): WatchdogResult {
  if (!i.interactive || i.pointerHeld || pointInRegions(i.cursor, i.regions)) return { outsideSince: null, force: false };
  const since = i.outsideSince ?? i.now;
  if (i.now - since > graceMs) return { outsideSince: null, force: true };
  return { outsideSince: since, force: false };
}

/**
 * macOS pointer rescue. AppKit can silently stop delivering pointer moves to a click-through window (a quick
 * hide / show drops its background mouse-moved tracking, and re-applying forwarding doesn't bring it back), so the
 * renderer never learns the pointer is on a pet and the pet can't be clicked, dragged or petted. Main samples the real
 * cursor instead: when it enters the tight core of a pet, bubble or toy while the window is click-through, the window
 * takes the clicks. Once per visit (the latch): if the renderer then hands clicks back, it isn't forced again until
 * the cursor has left every core.
 */
export const RESCUE_INTERVAL_MS = 50;

export interface RescueInput {
  cursor: { x: number; y: number };
  /** tight hit cores, global */
  hits: readonly Rect[];
  interactive: boolean;
  latched: boolean;
  /** the overlay is shown and no native dialog is up */
  live: boolean;
}

/**
 * The rescue polls at RESCUE_INTERVAL_MS only while the cursor could reach a hit core before the next check. Farther
 * away it waits as long as a fast flick (RESCUE_MAX_PX_PER_S) needs to cover the distance, up to RESCUE_MAX_MS, so a
 * pointer parked over other apps costs ~5 polls a second instead of 20 (perf/REPORT.md, v0.1.1 pass).
 */
export const RESCUE_MAX_MS = 250;
export const RESCUE_MAX_PX_PER_S = 10_000;

/** Distance from a point to the nearest rect (0 inside one), Infinity with none. */
export function distanceToRegions(p: { x: number; y: number }, regions: readonly Rect[]): number {
  let best = Infinity;
  for (const r of regions) {
    const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
    const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

/**
 * Every pet asleep: nobody is chasing or reacting to the pointer, so the rescue polls at RESCUE_MAX_MS (4 a second)
 * wherever the cursor is, and a click on a sleeping pet still lands within ~300 ms. Within RESCUE_REACH_PX of a core
 * (the cursor is on its way onto a pet) it polls normally again.
 */
export const RESCUE_REACH_PX = 100;

/**
 * The delay before the next rescue poll, given how far the cursor is from the nearest hit core (global px).
 * `forwarding`: the overlays are hearing pointer moves (no missed move since the renderer last reported one). The
 * renderer then hit-tests every move itself, so the rescue is only a backstop for forwarding that breaks silently: it
 * polls at RESCUE_MAX_MS wherever the cursor is, which still lands a click within ~300 ms. After a missed move it
 * polls at the distance-based rate below until the renderer hears the pointer again.
 */
export function rescueDelayMs(distancePx: number, allAsleep = false, forwarding = false): number {
  if (forwarding) return RESCUE_MAX_MS;
  if (allAsleep && distancePx > RESCUE_REACH_PX) return RESCUE_MAX_MS;
  if (!(distancePx > 0)) return RESCUE_INTERVAL_MS; // on a core, or NaN: poll fast
  const reach = (distancePx / RESCUE_MAX_PX_PER_S) * 1000;
  return Math.round(Math.min(RESCUE_MAX_MS, Math.max(RESCUE_INTERVAL_MS, reach)));
}

/** True when every pet's snapshot says asleep (none known: false, poll normally). */
export function allPetsAsleep(snaps: Iterable<{ mode: string } | null | undefined>): boolean {
  let any = false;
  for (const s of snaps) {
    if (!s) continue;
    if (s.mode !== 'sleep') return false;
    any = true;
  }
  return any;
}

export function rescueStep(i: RescueInput): { latched: boolean; force: boolean } {
  if (!i.live || !pointInRegions(i.cursor, i.hits, 0)) return { latched: false, force: false };
  if (i.interactive || i.latched) return { latched: true, force: false };
  return { latched: true, force: true };
}

/**
 * Forwarding health, from events instead of a fast poll. The renderer tells main it heard a pointer move, at most once
 * every POINTER_SEEN_MS (overlay main.ts). Main already samples the cursor for the rescue: if the cursor moved inside a
 * live overlay between two samples and that overlay's renderer reported nothing, AppKit has stopped forwarding moves
 * (a missed move), and the rescue polls fast near the pets again until the renderer hears the pointer.
 */
/** Cursor moves shorter than this between two samples are not moves (rounding at fractional scale factors). */
export const MOVE_EPS_PX = 2;

export interface MissInput {
  /** the previous rescue sample (global DIP) and when it was taken; null before the first */
  prev: { x: number; y: number; at: number } | null;
  cursor: { x: number; y: number };
  /** the cursor is inside a shown, ready overlay that should be hearing it (no native dialog up) */
  covered: boolean;
  /** when that overlay's renderer last reported a pointer move (-Infinity: never) */
  heardAt: number;
}

/** True when the cursor moved across a live overlay since the last sample but its renderer heard no move. */
export function missedMove(i: MissInput): boolean {
  if (!i.prev || !i.covered) return false;
  if (Math.hypot(i.cursor.x - i.prev.x, i.cursor.y - i.prev.y) < MOVE_EPS_PX) return false;
  // any move after prev.at was either reported, or came within POINTER_SEEN_MS of a report (the renderer's throttle)
  return i.heardAt < i.prev.at - POINTER_SEEN_MS;
}

/**
 * Self-heal (macOS). The rescue forces clicks once per visit, and the renderer's hover reports can cross it in flight:
 * the renderer says "not over anything" just as main forces "take the clicks", main applies the stale "no", and the
 * renderer, which now believes it is interactive, never asks again (its setInteractive skips a repeat). Until the
 * cursor left every pet, the window stayed click-through and every click on the pet went to the app beneath.
 *
 * healStep spots the symptom with the rescue's own cursor samples (no extra timer): the cursor has rested on a hit
 * core for HEAL_DWELL_MS while the window is still click-through. Main then re-arms forwarding and asks the renderer
 * to re-run its hit test at the cursor and report the answer whatever its own flag says. Once per visit: a cursor
 * resting on a see-through gap inside a core costs one hit test, not one a second.
 */
export const HEAL_DWELL_MS = 1000;

export interface HealInput {
  now: number;
  cursor: { x: number; y: number };
  /** tight hit cores, global */
  hits: readonly Rect[];
  interactive: boolean;
  /** the overlay is shown and ready, and no native dialog is up */
  live: boolean;
  /** when the cursor came to rest on a core while the window was click-through (null: it isn't) */
  since: number | null;
  /** this visit has already been healed */
  healed: boolean;
}

export function healStep(i: HealInput): { since: number | null; healed: boolean; fire: boolean } {
  if (!i.live || !pointInRegions(i.cursor, i.hits, 0)) return { since: null, healed: false, fire: false };
  if (i.interactive) return { since: null, healed: i.healed, fire: false };
  const since = i.since ?? i.now;
  if (!i.healed && i.now - since >= HEAL_DWELL_MS) return { since: null, healed: true, fire: true };
  return { since, healed: i.healed, fire: false };
}

/**
 * Deaf overlay (macOS). Seen in v0.1.9 on a user's Mac: the overlay page stopped receiving mouse events altogether.
 * The window still took the clicks the rescue gave it (the window server said so) and the page still answered main's
 * IPC, but no pointer move, press or release reached it, so no pet could be hovered, tapped or dragged until Perch was
 * relaunched. The renderer reports every move it hears (pointer-seen, at most every POINTER_SEEN_MS), so main can
 * tell: the cursor keeps moving where the page must hear it (the window takes the clicks, or the cursor is on a pet,
 * a bubble or the compose) and nothing is reported for DEAF_MS, after the 2 s forwarding re-arm has had its chance.
 * Main then rebuilds the overlay window (OverlayManager), which gives the page a fresh window and input path.
 */
export const DEAF_MS = 4000;
/** at least this many moving samples where the page had to hear the pointer, within the window */
export const DEAF_MIN_MOVES = 5;
/** a gap this long without such a sample starts the count again (the cursor went elsewhere) */
export const DEAF_GAP_MS = 1500;
/** never rebuild one overlay more often than this */
export const DEAF_REBUILD_COOLDOWN_MS = 30_000;

export interface DeafInput {
  now: number;
  /** the overlay is shown and ready, no native dialog is up and nothing is held (a drag captures the pointer in the
   * window it started in, so another display's page rightly hears nothing) */
  live: boolean;
  /** the cursor moved (≥ MOVE_EPS_PX) since the previous sample */
  moved: boolean;
  /** the page must hear the pointer here: the window takes the clicks, or the cursor is in a hit region */
  mustHear: boolean;
  /** when the page last reported a pointer move (-Infinity: never) */
  heardAt: number;
  /** first sample of the current unheard run (null: none) */
  since: number | null;
  /** moving samples counted in the run */
  moves: number;
  /** last counted sample */
  last: number | null;
}

export interface DeafResult {
  since: number | null;
  moves: number;
  last: number | null;
  /** the page has gone deaf: rebuild its window */
  fire: boolean;
}

export function deafStep(i: DeafInput, deafMs = DEAF_MS): DeafResult {
  const reset: DeafResult = { since: null, moves: 0, last: null, fire: false };
  if (!i.live) return reset;
  // anything heard since the run began proves the page is listening
  if (i.since !== null && i.heardAt >= i.since - POINTER_SEEN_MS) return reset;
  if (!i.moved || !i.mustHear) {
    if (i.last !== null && i.now - i.last > DEAF_GAP_MS) return reset;
    return { since: i.since, moves: i.moves, last: i.last, fire: false };
  }
  if (i.last !== null && i.now - i.last > DEAF_GAP_MS) return { since: i.now, moves: 1, last: i.now, fire: false };
  const since = i.since ?? i.now;
  const moves = i.moves + 1;
  if (moves >= DEAF_MIN_MOVES && i.now - since >= deafMs && i.now - i.heardAt >= deafMs) return { ...reset, fire: true };
  return { since, moves, last: i.now, fire: false };
}

/**
 * Deaf overlay, v3: the quiet check (macOS). The overlay covers the whole display and, while click-through, macOS
 * forwards it every pointer move, so a healthy page hears the cursor wherever it goes, not only on a pet. Laxman's
 * v0.1.16 page went deaf at 21:20:54Z on 8 Dec 2026, and deafStep caught it only at 21:27:08Z, 374 s later, when the
 * cursor finally stayed on the pet's window long enough: the visit and deafStep checks wait for someone to come to a
 * pet. missedMove saw the very first unheard move, but only re-arms forwarding.
 *
 * quietStep counts main's own moving samples over a live overlay that its page did not hear. After QUIET_MS and
 * QUIET_MIN_MOVES with nothing heard (the 2 s re-arm has had its chance), main injects one move into Chromium
 * (OverlayManager.quietProbe): a page that hears it only lost macOS's forwarding, and is left alone; a page that does
 * not hear it either has a stuck input path (what the 8 Dec probe found), and goes to the deaf diagnosis (a second
 * probe, then a rebuild) before anyone has to try clicking the pet. Linux has no forwarding, so the check is macOS only.
 */
export const QUIET_MS = 3000;
/** at least this many moving samples over the overlay, with nothing heard (the rescue samples 4–20 times a second
 * while the cursor moves, so about 3 s of motion) */
export const QUIET_MIN_MOVES = 12;
/** at most one quiet probe per overlay this often (a Mac whose forwarding stays lost must not be probed nonstop) */
export const QUIET_PROBE_GAP_MS = 30_000;

export interface QuietInput {
  now: number;
  /** the overlay is shown and ready, nothing is held, no dialog, the screen is not locked or asleep */
  live: boolean;
  /** the cursor moved (≥ MOVE_EPS_PX) over this overlay since the previous sample */
  moved: boolean;
  /** when the page last reported a pointer move (-Infinity: never) */
  heardAt: number;
  /** first moving sample of the current unheard run (null: none) */
  since: number | null;
  /** moving samples counted in the run */
  moves: number;
}

export interface QuietResult {
  since: number | null;
  moves: number;
  /** probe the page: it heard none of the cursor's moves for QUIET_MS */
  fire: boolean;
}

export function quietStep(i: QuietInput): QuietResult {
  const reset: QuietResult = { since: null, moves: 0, fire: false };
  if (!i.live) return reset;
  // anything heard since the run began proves the page is listening (pauses don't: a deaf page stays deaf)
  if (i.since !== null && i.heardAt >= i.since - POINTER_SEEN_MS) return reset;
  if (!i.moved) return { since: i.since, moves: i.moves, fire: false };
  const since = i.since ?? i.now;
  const moves = i.moves + 1;
  if (moves >= QUIET_MIN_MOVES && i.now - since >= QUIET_MS && i.now - i.heardAt >= QUIET_MS) return { ...reset, fire: true };
  return { since, moves, fire: false };
}

/**
 * Last resort for a deaf overlay: a rebuilt window went deaf again, so Perch relaunches (the one cure seen to work on
 * the user's Mac). Never twice within DEAF_RELAUNCH_MIN_GAP_MS, so a Mac where it keeps happening cannot loop.
 */
export const DEAF_RELAUNCH_MIN_GAP_MS = 10 * 60_000;
export function shouldRelaunchForDeafness(lastRelaunchAt: number | null, now: number): boolean {
  return lastRelaunchAt === null || !(now - lastRelaunchAt < DEAF_RELAUNCH_MIN_GAP_MS && now >= lastRelaunchAt);
}

/**
 * Deaf overlay, v2: the "visit" check (every platform). v0.1.10's deafStep needs about 4 s of unbroken movement over
 * a pet, but someone whose pet has stopped responding moves onto it and clicks, waits, and clicks again; a pause of
 * DEAF_GAP_MS restarts deafStep's count, so on a real Mac it never fired (v0.1.10, Laxman's second laptop).
 *
 * visitStep works from main's own cursor samples and the pets' boxes (from main's snapshots, not from the renderer):
 * a visit starts when the cursor arrives on a pet. The overlay covers the pet, so a healthy page hears that arrival
 * (a forwarded or real move, reported as pointer-seen within POINTER_SEEN_MS). A visit with movement that lasts
 * STRIKE_DWELL_MS while the page reports nothing at all since before the cursor set off is a strike. DEAF_STRIKES
 * strikes within DEAF_STRIKE_WINDOW_MS, with nothing heard in between, mean the page is deaf. Anything heard clears
 * the strikes. Two visits are needed so one file dragged across a pet (the drag source app gets those moves) or a
 * glance through Mission Control never rebuilds anything.
 *
 * The moves that count are main's own samples, on every platform: the arrival on the pet counts too, so the check
 * never depends on what the renderer decides (its hit regions, its per-pixel "is this the pet?"). Each strike also
 * records whether the cursor moved while the window took the clicks (`firm`). macOS sometimes stops forwarding moves
 * to a click-through window (the pointer rescue's reason to exist): such a page misses the arrival but hears moves
 * once the window takes the clicks. A detection made only of strikes without that firm evidence still rebuilds the
 * window (a fresh window cures lost forwarding too), but never escalates to a relaunch (OverlayManager).
 */
export const STRIKE_DWELL_MS = 600;
export const DEAF_STRIKES = 2;
export const DEAF_STRIKE_WINDOW_MS = 60_000;

export interface Strike {
  at: number;
  /** the cursor moved on the pet while the window took the clicks, and the page still heard nothing */
  firm: boolean;
}

export interface VisitState {
  /** when the current visit began (null: the cursor is not on a pet) */
  since: number | null;
  /** the last sample before the visit, when the cursor was still elsewhere (or the visit's first sample) */
  before: number | null;
  /** the cursor moved during the visit (the arrival counts) */
  moved: boolean;
  /** the cursor moved during the visit while the window took the clicks */
  firm: boolean;
  /** this visit already struck */
  struck: boolean;
  /** strikes, oldest first */
  strikes: Strike[];
}

export const NEW_VISIT: VisitState = { since: null, before: null, moved: false, firm: false, struck: false, strikes: [] };

export interface VisitInput {
  now: number;
  /** the overlay is shown and ready, nothing is held, no dialog, the screen is not locked or asleep */
  live: boolean;
  /** the cursor is on a pet's core (main's own boxes) */
  onPet: boolean;
  /** the cursor moved (≥ MOVE_EPS_PX) since the previous sample */
  moved: boolean;
  /** the window took the clicks before this move (mac/win: not click-through; Linux: its input shape covers the pet) */
  takingClicks: boolean;
  /** when the previous sample was taken (null: none) */
  prevAt: number | null;
  /** when the page last reported a pointer move (-Infinity: never) */
  heardAt: number;
  state: VisitState;
  /** strikes that make the page deaf (default DEAF_STRIKES; one right after an accessibility change, axWatchStrikes) */
  need?: number;
}

export interface VisitResult {
  state: VisitState;
  strike: boolean;
  /** the page is deaf */
  fire: boolean;
  /** every strike behind `fire` was firm */
  firm: boolean;
}

export function visitStep(i: VisitInput): VisitResult {
  const s = i.state;
  // anything heard after a strike: the page listens, start over
  let strikes = s.strikes.filter((k) => i.now - k.at <= DEAF_STRIKE_WINDOW_MS && i.heardAt < k.at);
  if (!i.live || !i.onPet) return { state: { ...NEW_VISIT, strikes }, strike: false, fire: false, firm: false };
  const fresh = s.since === null;
  const since = fresh ? i.now : s.since!;
  const before = fresh ? (i.prevAt ?? i.now) : s.before!;
  const moved = s.moved || i.moved;
  const firm = s.firm || (i.moved && i.takingClicks);
  const state: VisitState = { since, before, moved, firm, struck: s.struck, strikes };
  // heard since just before the cursor set off for the pet (the renderer reports at most every POINTER_SEEN_MS)
  const heard = i.heardAt >= before - POINTER_SEEN_MS;
  if (s.struck || !moved || heard || i.now - since < STRIKE_DWELL_MS) return { state, strike: false, fire: false, firm: false };
  strikes = [...strikes, { at: i.now, firm }];
  if (strikes.length >= (i.need ?? DEAF_STRIKES)) return { state: { ...state, struck: true, strikes: [] }, strike: true, fire: true, firm: strikes.every((k) => k.firm) };
  return { state: { ...state, struck: true, strikes }, strike: true, fire: false, firm: false };
}

/**
 * An accessibility client switched Chromium's accessibility mode on or off (VoiceOver, a window manager such as
 * Rectangle, a password manager, Grammarly, an automation reading the screen: AXEnhancedUserInterface or
 * AXManualAccessibility on the app). Laxman's overlay went deaf once while AX automations ran (6 Dec 2026); a guarded
 * test found no break in the forwarding path, so it is not proven to be the trigger. Main still treats the next minute
 * as suspect: the overlays are re-armed at once (OverlayManager.onAccessibilityChanged) and ONE deaf visit to a pet,
 * not two, rebuilds the window. A healthy page is never affected: a visit only strikes when the page heard nothing.
 */
export const AX_WATCH_MS = 60_000;
export function axWatchStrikes(now: number, axChangedAt: number): number {
  return now - axChangedAt >= 0 && now - axChangedAt <= AX_WATCH_MS ? 1 : DEAF_STRIKES;
}

/** The pets' hit cores from main's snapshots (feet-centre x, feet y, box size; global DIP), inset by `inset`. */
export const PET_CORE_INSET = 0.2;
export function petCores(snaps: Iterable<{ x: number; y: number; width: number; height: number; visible: boolean; paused: boolean } | null | undefined>, inset = PET_CORE_INSET): Rect[] {
  const out: Rect[] = [];
  for (const s of snaps) {
    if (!s || !s.visible || s.paused || !(s.width > 0) || !(s.height > 0)) continue;
    out.push({ x: s.x - s.width / 2 + s.width * inset, y: s.y - s.height + s.height * inset, width: s.width * (1 - 2 * inset), height: s.height * (1 - 2 * inset) });
  }
  return out;
}

/** A rebuilt window that goes deaf again this soon after its rebuild means the cure did not hold: relaunch. */
export const DEAF_RECUR_MS = 5 * 60_000;
