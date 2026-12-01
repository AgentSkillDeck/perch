/**
 * A tiny TTL cache over one async fetcher, shared by every reader of `keepwatch status --json` (the privacy
 * poll, the agents poller's "any agents?" hint, the battery btw and the power profile). One spawn serves all
 * of them: `get()` reuses a value younger than `maxAgeMs` and coalesces concurrent calls into one fetch;
 * `peek()` never fetches. Failures (null) are cached for the TTL too, so a broken CLI is not hit twice.
 */
export const KEEPWATCH_STATUS_TTL_MS = 3000;

export interface TtlCacheOptions {
  ttlMs?: number;
  now?: () => number;
}

export class TtlCache<T> {
  private value: T | null = null;
  private at: number | null = null;
  private inFlight: Promise<T | null> | null = null;
  private readonly listeners = new Set<(v: T | null) => void>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly fetcher: () => Promise<T | null>,
    opts: TtlCacheOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? KEEPWATCH_STATUS_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  /** The cached value when younger than `maxAgeMs` (default: the TTL), else one shared fetch. Never rejects. */
  get(maxAgeMs = this.ttlMs): Promise<T | null> {
    if (this.at !== null && this.now() - this.at < maxAgeMs) return Promise.resolve(this.value);
    if (this.inFlight) return this.inFlight;
    const p = this.fetcher()
      .catch(() => null)
      .then((v) => {
        this.value = v;
        this.at = this.now();
        this.inFlight = null;
        for (const cb of this.listeners) {
          try {
            cb(v);
          } catch {
            /* a listener must not break the readers */
          }
        }
        return v;
      });
    this.inFlight = p;
    return p;
  }

  /** The cached value if younger than `maxAgeMs`, else undefined. Never fetches. */
  peek(maxAgeMs = this.ttlMs): T | null | undefined {
    if (this.at === null || this.now() - this.at >= maxAgeMs) return undefined;
    return this.value;
  }

  /** Age of the cached value in ms, or null when nothing was fetched yet. */
  age(): number | null {
    return this.at === null ? null : this.now() - this.at;
  }

  invalidate(): void {
    this.at = null;
    this.value = null;
  }

  /** Called after every completed fetch (value or null). Returns an unsubscribe function. */
  onUpdate(cb: (v: T | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
