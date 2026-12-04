/**
 * The wardrobe's main-process side (src/shared/wardrobe.ts): counts days of use, hands over a found item when one is
 * due (the lead pet puts it on and says a line), and serves the Den's two wardrobe calls: the honour-system supporter
 * tick and the Ko-fi link (behind the grown-up check in kid-safe mode).
 *
 * Local only: no network, no account, no verification. One unref'd timer, every 20 minutes (a day boundary is noticed
 * within that), plus a check at start.
 */
import { shell, type IpcMain, type IpcMainInvokeEvent } from 'electron';
import { effectiveWear, equip, giftLine, markFound, recordActiveDay, type Accessory, type WardrobeState } from '../shared/wardrobe.js';
import { nextGift } from '../shared/album.js';
import { activeEvents, resolveHemisphere, type EventId } from '../shared/seasons/events.js';
import type { PetsAction, PetsResult } from '../shared/household/pets-actions.js';
import type { SettingsStore } from './settings-store.js';

export const KOFI_URL = 'https://ko-fi.com/laxsociety';
const CHECK_MS = 20 * 60_000;
/** a gift that could not be handed over (quiet, shy, paused) is tried again after this long */
const RETRY_MS = 15 * 60_000;

export interface WardrobeDeps {
  store: SettingsStore;
  /**
   * DND, quiet hours, shy, a meeting, full screen, paused: the moment waits. Speech bubbles off does not: the item
   * arrives with its sparkle and no line.
   */
  holdGifts: () => boolean;
  /** the reveal: the lead pet sparkles and shows the find off (calmer under reduced motion), and says the line */
  reveal: (item: Accessory, line: string) => void;
  /** the time zone for the hemisphere (seasonal pages); default the system's */
  timeZone?: () => string | undefined;
  rng?: () => number;
  /** the validated pets:* path (household.petsAction) */
  petsAction: (a: PetsAction) => PetsResult;
  now?: () => number;
}

export class WardrobeKeeper {
  private timer: NodeJS.Timeout | null = null;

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

  /** Count today, then hand over at most one due gift. Returns the id handed over, if any (tests, the debug path). */
  check(): string | null {
    const now = this.deps.now?.() ?? Date.now();
    const s = this.deps.store.get();
    let w: WardrobeState = recordActiveDay(s.wardrobe, now);
    if (w !== s.wardrobe) this.deps.store.update({ wardrobe: w });
    const events = this.events(now);
    const rng = this.deps.rng ?? Math.random;
    const due = nextGift(w, { events }, rng);
    if (!due) {
      this.schedule(CHECK_MS);
      return null;
    }
    if (this.deps.holdGifts()) {
      this.schedule(RETRY_MS);
      return null;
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

