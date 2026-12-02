/**
 * Event-driven fullscreen watch (src/shared/fullscreen.ts): no timer, no spawn. Re-checks on display metric changes
 * (macOS fires them when the menu bar hides for a fullscreen Space) and reports changes only.
 */
import { screen } from 'electron';
import { fullscreenLikely, learnInsets } from '../shared/fullscreen.js';

export class FullscreenWatch {
  private seen: Record<number, number> = {};
  private on = false;
  private readonly check = (): void => this.update();

  constructor(private readonly onChange: (fullscreen: boolean) => void) {
    this.update();
    screen.on('display-metrics-changed', this.check);
    screen.on('display-added', this.check);
    screen.on('display-removed', this.check);
  }

  /** Re-check now (the household calls this every 5 s on the lead's tick). */
  poll(): void {
    this.update();
  }

  private update(): void {
    let displays: Electron.Display[];
    try {
      displays = screen.getAllDisplays();
    } catch {
      return;
    }
    const next = fullscreenLikely(this.seen, displays, process.platform);
    this.seen = learnInsets(this.seen, displays);
    if (next === this.on) return;
    this.on = next;
    this.onChange(next);
  }

  stop(): void {
    screen.off('display-metrics-changed', this.check);
    screen.off('display-added', this.check);
    screen.off('display-removed', this.check);
  }
}
