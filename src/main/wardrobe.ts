/**
 * The wardrobe's main-process side (src/shared/wardrobe.ts): counts days of use, hands over a found item when one is
 * due (the lead pet puts it on and says a line), and serves the Den's two wardrobe calls: the honour-system supporter
 * tick and the Ko-fi link (behind the grown-up check in kid-safe mode).
 *
 * Local only: no network, no account, no verification. One unref'd timer, every 20 minutes (a day boundary is noticed
 * within that), plus a check at start.
 *
 * The reveal is gentle: it waits out quiet, shy, meetings and full screen (holdGifts), and also for a calm moment
 * (momentOk: not while you type, not while you are away, and within the interruption budget), checked again every
 * couple of minutes until one comes (after 45 minutes the budget stops counting, so other lines never starve a find).
 * Nothing is marked found until it can be shown.
 *
 * Hook for other features: `grantFind(source)` awards a find (the next everyday draw, brought forward; still at most
 * one find a day, and it waits for a calm moment like any other). Nothing calls it yet; a focus session could.
 */
import { shell, type IpcMain, type IpcMainInvokeEvent } from 'electron';
import { effectiveWear, equip, giftLine, markFound, recordActiveDay, type Accessory, type WardrobeState } from '../shared/wardrobe.js';
import { findRng, grantedGift, newSeed, nextGift, type DueFind } from '../shared/album.js';
import { activeEvents, resolveHemisphere, type EventId } from '../shared/seasons/events.js';
import type { PetsAction, PetsResult } from '../shared/household/pets-actions.js';
import type { SettingsStore } from './settings-store.js';

export const KOFI_URL = 'https://ko-fi.com/laxsociety';
const CHECK_MS = 20 * 60_000;
/** a gift that could not be handed over (quiet, shy, paused) is tried again after this long */
const RETRY_MS = 15 * 60_000;
/** a find waiting only for a calm moment (you were typing, or the budget was spent) looks again after this long */
const MOMENT_RETRY_MS = 2 * 60_000;

/** Who awarded a find through grantFind (for the log; a find is the same whoever gave it). */
export type FindSource = 'focus' | 'debug' | (string & {});

export interface WardrobeDeps {
  store: SettingsStore;
  /**
   * DND, quiet hours, shy, a meeting, full screen, paused: the moment waits. Speech bubbles off does not: the item
   * arrives with its sparkle and no line.
   */
  holdGifts: () => boolean;
  /**
   * A calm moment for the reveal: not while the user types, not while they are away, and within the interruption
   * budget. `heldForMs`: how long this find has waited for one (after a while the budget stops counting; see
   * src/shared/album.ts revealMomentOk). Default: always calm.
   */
  momentOk?: (heldForMs: number) => boolean;
  /** the reveal: the lead pet sparkles and shows the find off (calmer under reduced motion), and says the line */
  reveal: (item: Accessory, line: string) => void;
  /** the time zone for the hemisphere (seasonal pages); default the system's */
  timeZone?: () => string | undefined;
  /** the draw's randomness; default the seeded findRng(state), so a given album always gives the same find */
  rng?: () => number;
  /** the validated pets:* path (household.petsAction) */
  petsAction: (a: PetsAction) => PetsResult;
  now?: () => number;
}

export class WardrobeKeeper {
  private timer: NodeJS.Timeout | null = null;
  /** a granted find still to hand over (in memory: a restart forgets it) */
  private granted: FindSource | null = null;
  /** when the due find was first held for want of a calm moment (null = not held) */
  private momentHeldSince: number | null = null;

  constructor(private readonly deps: WardrobeDeps) {}

  /** First check shortly after launch, once the overlay is up and the pet can be seen. */
  start(firstMs = 45_000): void {
    this.schedule(firstMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), ms);
    this.timer.unref?.();
  }

  /**
   * Award a find (the hook for other features, e.g. a focus session). It is the next everyday draw brought forward,
   * handed over now if the moment is calm, else at the next calm check. Still at most one find a day: a grant on a day
   * that already had one waits for tomorrow. Returns the id handed over now, or null (waiting, or nothing left).
   */
  grantFind(source: FindSource): string | null {
    this.granted = source;
    return this.check();
  }

  /** Count today, then hand over at most one due gift. Returns the id handed over, if any (tests, the debug path). */
  check(): string | null {
    const now = this.deps.now?.() ?? Date.now();
    const s = this.deps.store.get();
    let w: WardrobeState = recordActiveDay(s.wardrobe, now);
    // an install without a draw seed (new, or saved before v0.1.8) gets one; nothing else changes
    if (w.seed === 0) w = { ...w, seed: newSeed() };
    if (w !== s.wardrobe) this.deps.store.update({ wardrobe: w });
    const events = this.events(now);
    const rng = this.deps.rng ?? findRng(w);
    let due: DueFind | null = nextGift(w, { events }, rng);
    let fromGrant = false;
    if (!due && this.granted) {
      due = grantedGift(w, rng);
      fromGrant = !!due;
      // nothing left to find: the grant has nothing to give
      if (!due && w.lastGiftDay < w.activeDays) this.granted = null;
    }
    if (!due) {
      this.momentHeldSince = null;
      this.schedule(CHECK_MS);
      return null;
    }
    if (this.deps.holdGifts()) {
      this.schedule(RETRY_MS);
      return null;
    }
    if (this.deps.momentOk) {
      this.momentHeldSince ??= now;
      if (!this.deps.momentOk(now - this.momentHeldSince)) {
        this.schedule(MOMENT_RETRY_MS);
        return null;
      }
    }
    this.momentHeldSince = null;
    if (fromGrant) {
      console.log(`[perch wardrobe] a find granted by ${this.granted}`);
      this.granted = null;
    }
    const gift = due.item;
    const n = w.found.length;
    w = markFound(w, gift.id);
    this.deps.store.update({ wardrobe: w });
    // the item appears: the lead pet puts it on (its slot's old item goes back in the wardrobe)
    const lead = this.deps.store.get().pets[0];
    // (only what is wearable now goes with it: a supporter item left on after the box was unticked would be refused)
    if (lead) {
      const r = this.deps.petsAction({ type: 'update', id: lead.id, wear: equip(effectiveWear(lead.wear, w), gift.id) });
      if (!r.ok) console.warn(`[perch wardrobe] could not put on ${gift.id}: ${r.reason}`);
    }
    this.deps.reveal(gift, giftLine(gift, n));
    // at most one find a day: the next check notices tomorrow
    this.schedule(CHECK_MS);
    return gift.id;
  }

  /** The seasonal events on now (the seasonal pages' items are found only then). */
  private events(now: number): EventId[] {
    const s = this.deps.store.get();
    let tz: string | undefined;
    try {
      tz = this.deps.timeZone ? this.deps.timeZone() : Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      tz = undefined;
    }
    return activeEvents(new Date(now), { enabled: s.seasonalEvents, hemisphere: resolveHemisphere(s.hemisphere, tz) }).map((e) => e.id);
  }
}

export interface WardrobeIpcDeps {
  store: SettingsStore;
  fromSettings: (e: IpcMainInvokeEvent) => boolean;
  yieldDialog: <T>(fn: () => T | Promise<T>) => Promise<T>;
  /** The Support pane's Ko-fi link (src/main/support.ts), so there is one grown-up check and one URL. */
  openKofi?: () => Promise<void>;
}

/** wardrobe:supporter (the honour-system tick) and wardrobe:kofi (opens Ko-fi; a grown-up confirms in kid-safe mode). */
export function registerWardrobeIpc(ipcMain: IpcMain, deps: WardrobeIpcDeps): void {
  ipcMain.handle('wardrobe:supporter', (e, on: unknown) => {
    if (!deps.fromSettings(e) || typeof on !== 'boolean') return null;
    const s = deps.store.get();
    deps.store.update({ wardrobe: { ...s.wardrobe, supporter: on } });
    return { ok: true };
  });

  ipcMain.handle('wardrobe:kofi', async (e) => {
    if (!deps.fromSettings(e)) return null;
    if (deps.openKofi) {
      await deps.openKofi();
      return { ok: true };
    }
    await shell.openExternal(KOFI_URL);
    return { ok: true };
  });
}

