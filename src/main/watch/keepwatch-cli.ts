/**
 * The Keepwatch CLI (macOS). Located through the login shell, then well-known
 * dirs, following src/main/brain/detect.ts. All calls are execFile with args
 * arrays and a timeout. Output parsing lives in shared/watch/parsers/keepwatch.ts.
 */
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parseKeepwatchAgents, parseKeepwatchPrivacy, parseKeepwatchSecurity, parseKeepwatchStatus, type KeepwatchStatus } from '../../shared/watch/parsers/keepwatch.js';
import type { AgentSession, Exec, PrivacyState, SecurityCheck } from '../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from './exec.js';
import { KEEPWATCH_STATUS_TTL_MS, TtlCache } from './status-cache.js';

export interface KeepwatchCliOptions {
  exec: Exec;
  env?: Record<string, string | undefined>;
  home?: string;
  exists?: (path: string) => Promise<boolean>;
  now?: () => number;
  /** TTL of the shared `status --json` result (default KEEPWATCH_STATUS_TTL_MS) */
  statusTtlMs?: number;
}

export const KEEPWATCH_DIRS = (home: string) => ['/opt/homebrew/bin', '/usr/local/bin', `${home}/.local/bin`, `${home}/bin`];

async function fsExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export class KeepwatchCli {
  private located: Promise<string | null> | null = null;
  private readonly exec: Exec;
  private readonly env: Record<string, string | undefined>;
  private readonly home: string;
  private readonly exists: (p: string) => Promise<boolean>;
  private readonly now: () => number;
  /**
   * ONE `keepwatch status --json` result shared by every reader (privacy poll, battery, the agents poller's
   * hint, the power profile): perf REPORT fix 2. Readers that must not spawn use `statusCache.peek()`.
   */
  readonly statusCache: TtlCache<KeepwatchStatus>;

  constructor(opts: KeepwatchCliOptions) {
    this.exec = opts.exec;
    this.env = opts.env ?? process.env;
    this.home = opts.home ?? homedir();
    this.exists = opts.exists ?? fsExists;
    this.now = opts.now ?? Date.now;
    this.statusCache = new TtlCache(() => this.fetchStatus(), { ttlMs: opts.statusTtlMs ?? KEEPWATCH_STATUS_TTL_MS, now: this.now });
  }

  rescan(): void {
    this.located = null;
    this.statusCache.invalidate();
  }

  /** Absolute path or null. Cached until rescan(). */
  path(): Promise<string | null> {
    if (!this.located) this.located = this.locate();
    return this.located;
  }

  private async locate(): Promise<string | null> {
    // 1. Login shell: GUI apps do not inherit the user's PATH.
    const shell = this.env.SHELL || '/bin/zsh';
    try {
      const r = await this.exec(shell, ['-lc', 'command -v keepwatch'], { timeoutMs: DEFAULT_TIMEOUT_MS });
      if (r.code === 0) {
        const line = r.stdout.split(/\r?\n/).map((s) => s.trim()).find((s) => s.startsWith('/'));
        if (line && (await this.exists(line))) return line;
      }
    } catch {
      /* fall through */
    }
    // 2. Well-known dirs.
    for (const dir of KEEPWATCH_DIRS(this.home)) {
      const p = `${dir}/keepwatch`;
      if (await this.exists(p)) return p;
    }
    return null;
  }

  private async run(args: string[]): Promise<string | null> {
    const bin = await this.path();
    if (!bin) return null;
    const r = await this.exec(bin, args, { timeoutMs: DEFAULT_TIMEOUT_MS });
    if (r.code !== 0 || !r.stdout.trim()) return null;
    return r.stdout;
  }

  /** `keepwatch status --json` through the shared cache: a result younger than `maxAgeMs` (default: the TTL) is reused. */
  status(_now?: number, maxAgeMs?: number): Promise<KeepwatchStatus | null> {
    return this.statusCache.get(maxAgeMs);
  }

  private async fetchStatus(): Promise<KeepwatchStatus | null> {
    const out = await this.run(['status', '--json']);
    return out ? parseKeepwatchStatus(out, this.now()) : null;
  }

  async privacy(now: number): Promise<PrivacyState | null> {
    const out = await this.run(['privacy', '--json']);
    return out ? parseKeepwatchPrivacy(out, now) : null;
  }

  async security(): Promise<SecurityCheck[] | null> {
    const out = await this.run(['security', '--json']);
    return out ? parseKeepwatchSecurity(out) : null;
  }

  async agents(): Promise<AgentSession[] | null> {
    const out = await this.run(['agents', '--json']);
    return out ? parseKeepwatchAgents(out) : null;
  }
}
