/**
 * Pure rate limiter: a minimum gap between requests and a rolling hourly cap.
 * Clock is injectable for tests.
 */
export interface RateLimiterOptions {
  minGapMs: number;
  maxPerHour: number;
  now?: () => number;
}

export const HOUR_MS = 60 * 60 * 1000;

export class RateLimiter {
  private readonly now: () => number;
  private minGapMs: number;
  private maxPerHour: number;
  private stamps: number[] = [];

  constructor(opts: RateLimiterOptions) {
    this.minGapMs = opts.minGapMs;
    this.maxPerHour = opts.maxPerHour;
    this.now = opts.now ?? (() => Date.now());
  }

  configure(opts: Partial<Pick<RateLimiterOptions, 'minGapMs' | 'maxPerHour'>>): void {
    if (opts.minGapMs !== undefined) this.minGapMs = opts.minGapMs;
    if (opts.maxPerHour !== undefined) this.maxPerHour = opts.maxPerHour;
  }

  private prune(t: number): void {
    const cutoff = t - HOUR_MS;
    while (this.stamps.length && this.stamps[0] <= cutoff) this.stamps.shift();
  }

  /** Would a request be allowed right now? Does not record anything. */
  allowed(): boolean {
    const t = this.now();
    this.prune(t);
    if (this.stamps.length && t - this.stamps[this.stamps.length - 1] < this.minGapMs) return false;
    if (this.maxPerHour <= 0) return false;
    return this.stamps.length < this.maxPerHour;
  }

  /** Record a request if allowed; returns whether it was. */
  take(): boolean {
    if (!this.allowed()) return false;
    this.stamps.push(this.now());
    return true;
  }

  /** Number of requests recorded in the rolling hour. */
  usedThisHour(): number {
    this.prune(this.now());
    return this.stamps.length;
  }

  reset(): void {
    this.stamps = [];
  }
}
