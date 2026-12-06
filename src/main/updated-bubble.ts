/**
 * The one "Updated to vX! Tap me to see what's new." bubble after an update. The version waits in
 * `updatedBubblePendingFor` (so a relaunch keeps it) until updatedBubbleDecision says the moment is right: Quiet and
 * quiet hours over, not shy, the pet may talk, and the user at the computer (input within the last few seconds, so
 * after an overnight restart it shows at the first touch in the morning). It is shown once and then cleared; it is
 * dropped only when a newer version has installed since. No try limit.
 *
 * No Electron imports: src/main/index.ts supplies everything, and tests/updated-bubble.test.ts drives it with fake
 * timers.
 */
import { UPDATED_BUBBLE_DELAY_MS, UPDATED_BUBBLE_POLL_MS, updatedBubbleDecision, updatedLine } from '../shared/updates.js';

export interface UpdatedBubbleDeps {
  /** The running version. */
  current: string;
  pending(): string | null;
  setPending(v: string | null): void;
  quiet(): { dnd: boolean; quietHours: boolean; shy: boolean };
  /** The pet may talk (bubbles on, not paused, not introducing itself, not asleep). */
  canTalk(): boolean;
  idleSeconds(): number;
  /** Say the line (with its tap id). */
  say(text: string): void;
  log(text: string): void;
}

export class UpdatedBubble {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastReason = '';
  private announced = false;
  /** ms epoch the bubble was said, for the tap's 10 min window; 0 = not said in this run. */
  shownAt = 0;

  constructor(private readonly d: UpdatedBubbleDeps) {}

  /** Start looking (after the launch lines) when a bubble is pending. The first line is logged then, once the updater's log file is open. */
  start(): void {
    if (this.d.pending() === null) return;
    this.later(UPDATED_BUBBLE_DELAY_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private later(ms: number): void {
    this.stop();
    this.timer = setTimeout(() => this.tick(), ms);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** One look. Public for tests. */
  tick(): void {
    this.timer = null;
    let canTalk = false;
    let idleSec = Infinity;
    let quiet = { dnd: false, quietHours: false, shy: false };
    try {
      canTalk = this.d.canTalk();
      idleSec = this.d.idleSeconds();
      quiet = this.d.quiet();
    } catch {
      /* a failed read waits for the next look */
    }
    const d = updatedBubbleDecision({ pending: this.d.pending(), current: this.d.current, ...quiet, canTalk, idleSec });
    if (d.action === 'none') return;
    if (!this.announced && d.action !== 'drop') {
      this.announced = true;
      this.d.log(`"Updated" bubble for ${this.d.current} pending; shown once Quiet is over and you are at the computer`);
    }
    if (d.action === 'drop') {
      this.d.log(`"Updated" bubble for ${this.d.pending()} dropped: ${this.d.current} is running now`);
      this.d.setPending(null);
      return;
    }
    if (d.action === 'wait') {
      if (d.reason !== this.lastReason) {
        this.lastReason = d.reason;
        this.d.log(`"Updated" bubble waiting (${d.reason})`);
      }
      this.later(UPDATED_BUBBLE_POLL_MS);
      return;
    }
    // cleared before it is said, so a crash in say() never shows it twice
    this.d.setPending(null);
    this.shownAt = Date.now();
    this.d.log(`"Updated" bubble for ${this.d.current} shown`);
    this.d.say(updatedLine(this.d.current));
  }
}
