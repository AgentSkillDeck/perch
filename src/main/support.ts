/**
 * Supporting Perch, main side (src/shared/support.ts has the rules): the lifetime tap tally, the milestone card's
 * state, and opening the fixed support links. No network: nothing here checks who gave or how much.
 */
import { clipboard, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SettingsStore } from './settings-store.js';
import {
  HINT_TAP_WINDOW_MS,
  SHARE_URL,
  SUPPORT_HINT_TAP,
  SUPPORT_HINT_TEXT,
  SUPPORT_PAGE_URL,
  supportHintDue,
  type SupportHintContext,
  TALLY_CAP,
  answerSupportCard,
  parseTapTally,
  stepSupportCard,
  supportCardCopy,
  supportLinkUrl,
  visibleSupportCard,
  type CardAnswer,
  type SupportCardView,
  type SupportContext,
  type SupportLink,
} from '../shared/support.js';

export interface SupportDeps {
  store: SettingsStore;
  /** where the lifetime tap tally is kept (undefined: memory only, e.g. demo mode) */
  tallyFile?: string;
  /** quiet hours, Quiet mode or shy right now */
  quiet(now: number): boolean;
  /** a meeting: shy, or the mic or camera on */
  meeting(): boolean;
  /** the lead pet's name, for the card */
  petName(): string;
  /**
   * The pet can't talk right now (shy, a meeting or recording, full screen, paused, speech bubbles off, asleep, still
   * introducing itself). Absent:
   * never (no hint at all, e.g. in tests of the card alone).
   */
  hintBusy?(now: number): boolean;
  /** the lead pet says the one-time hint; `tap` marks the bubble so a tap on it comes back through tapHint() */
  sayHint?(text: string, tap: string): void;
  /** PERCH_SUPPORT_CARD=1 in a dev build: show the card regardless (screenshots) */
  forceCard?: boolean;
}

export interface SupportHandle {
  /** a tap or a petting session */
  bump(): void;
  /** the card to draw now; starts a due card (call only when a panel is about to show it) */
  card(now?: number): SupportCardView | undefined;
  answer(a: CardAnswer): void;
  openLink(link: SupportLink): Promise<void>;
  /** "Support Perch ☕" (tray menu, panel footer, Den › About): the support page in the default browser */
  openSupportPage(): void;
  /** the hint's bubble was tapped: opens the support page if the hint was said a moment ago; true if it did */
  tapHint(now?: number): boolean;
  copyShareLink(): void;
  /** taps so far (tests, debugging) */
  taps(): number;
  flush(): void;
}

export function installSupport(d: SupportDeps): SupportHandle {
  // a first launch is recorded once; "30 days together" and the 7-day hush count from here
  if (d.store.get().firstRunAt === null) d.store.update({ firstRunAt: Date.now() });

  let taps = 0;
  if (d.tallyFile && existsSync(d.tallyFile)) {
    try {
      taps = parseTapTally(JSON.parse(readFileSync(d.tallyFile, 'utf8')));
    } catch {
      /* a bad file starts from zero */
    }
  }
  let saveTimer: NodeJS.Timeout | null = null;
  const write = () => {
    if (!d.tallyFile) return;
    try {
      mkdirSync(path.dirname(d.tallyFile), { recursive: true });
      const tmp = `${d.tallyFile}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ taps }), 'utf8');
      renameSync(tmp, d.tallyFile);
    } catch {
      /* best effort */
    }
  };
  const save = () => {
    if (!d.tallyFile || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      write();
    }, 5000);
  };

  // the one-time hint: looked at a few seconds after a tap (so the tap's own line has had its moment), never on a timer
  const HINT_AFTER_TAP_MS = 4000;
  let hintTimer: NodeJS.Timeout | null = null;
  let hintSaidAt: number | null = null;
  const hintCtx = (now: number, gates: boolean): SupportHintContext => {
    const s = d.store.get();
    return {
      now,
      firstRunAt: s.firstRunAt,
      taps,
      hintsOn: s.supportHints,
      shown: s.supportHintShown,
      dismissed: s.supportCard.dismissed,
      streamerMode: s.streamerMode,
      quiet: gates ? d.quiet(now) : false,
      busy: gates ? (d.hintBusy?.(now) ?? true) : false,
    };
  };
  const tryHint = () => {
    hintTimer = null;
    const now = Date.now();
    if (!d.sayHint || !supportHintDue(hintCtx(now, true))) return;
    // once, ever: written straight away, so a quit right after can't bring it back
    d.store.update({ supportHintShown: true });
    d.store.flushSync();
    hintSaidAt = now;
    d.sayHint(SUPPORT_HINT_TEXT, SUPPORT_HINT_TAP);
  };
  const openSupportPage = () => void shell.openExternal(SUPPORT_PAGE_URL);

  const ctx = (now: number): SupportContext => {
    const s = d.store.get();
    return { now, firstRunAt: s.firstRunAt, taps, promptsOn: s.supportPrompts, kidMode: s.kidMode, quiet: d.quiet(now), meeting: d.meeting() };
  };

  return {
    bump() {
      if (taps >= TALLY_CAP) return;
      taps += 1;
      save();
      // the cheap rules first (no gates): almost every tap stops here
      if (d.sayHint && !hintTimer && supportHintDue(hintCtx(Date.now(), false))) {
        hintTimer = setTimeout(tryHint, HINT_AFTER_TAP_MS);
        hintTimer.unref?.();
      }
    },
    card(now = Date.now()) {
      if (d.forceCard) {
        const c = supportCardCopy('days30', d.petName());
        return { milestone: 'days30', ...c };
      }
      const c = ctx(now);
      const cur = d.store.get().supportCard;
      const next = stepSupportCard(cur, c);
      if (next !== cur) d.store.update({ supportCard: next });
      const m = visibleSupportCard(next, c);
      return m ? { milestone: m, ...supportCardCopy(m, d.petName()) } : undefined;
    },
    answer(a) {
      d.store.update({ supportCard: answerSupportCard(d.store.get().supportCard, a) });
    },
    async openLink(link) {
      const url = supportLinkUrl(link);
      if (!url) return;
      void shell.openExternal(url);
    },
    openSupportPage,
    tapHint(now = Date.now()) {
      if (hintSaidAt === null || now - hintSaidAt > HINT_TAP_WINDOW_MS) return false;
      hintSaidAt = null;
      openSupportPage();
      return true;
    },
    copyShareLink() {
      clipboard.writeText(SHARE_URL);
    },
    taps: () => taps,
    flush() {
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = null;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      write();
    },
  };
}
