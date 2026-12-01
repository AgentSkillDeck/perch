/**
 * Linux privacy provider. Mic: `pactl list source-outputs` (PipeWire-Pulse or
 * PulseAudio). Camera: /proc/<pid>/fd symlinks pointing at /dev/video*, for
 * the user's own processes only; EACCES / ENOENT are expected and skipped.
 */
import { readdir, readlink, readFile, stat } from 'node:fs/promises';

/** The few fs calls the /proc walk needs (posix paths); injectable so the walk is testable on any platform. */
export interface ProcFs {
  readdir(path: string): Promise<string[]>;
  readlink(path: string): Promise<string>;
  readFile(path: string): Promise<string>;
  stat(path: string): Promise<{ uid: number }>;
}
export const realProcFs: ProcFs = {
  readdir: (p) => readdir(p),
  readlink: (p) => readlink(p),
  readFile: (p) => readFile(p, 'utf8'),
  stat: (p) => stat(p),
};
import { friendlyName } from '../../../shared/watch/app-names.js';
import { cameraUsersFromProc, micUsersFromPactl, PACTL_ARGS, PACTL_ENV, PACTL_SOURCES_ARGS, parseShortSources, type ProcFdEntry } from '../../../shared/watch/parsers/linux.js';
import type { Exec } from '../../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from '../exec.js';
import type { PrivacyProvider, PrivacySample } from './types.js';

export interface LinuxProviderOptions {
  exec: Exec;
  /** Injectable /proc walker for tests. */
  scanProc?: () => Promise<ProcFdEntry[]>;
  procRoot?: string;
  uid?: number;
  /** where /dev/video* lives (tests) */
  devRoot?: string;
  now?: () => number;
  /** fs calls for the /proc walk (tests use an in-memory one) */
  fs?: ProcFs;
}

/** A full /proc walk at most this often; in between only the known camera holders are re-checked (review M22). */
export const FULL_SCAN_INTERVAL_MS = 30_000;
/** pids whose fds are read at once */
const SCAN_CONCURRENCY = 8;

export class LinuxPrivacyProvider implements PrivacyProvider {
  readonly name = 'pactl+proc';
  private readonly exec: Exec;
  private readonly scan: () => Promise<ProcFdEntry[]>;
  private pactlMissing = false;
  private readonly now: () => number;
  private readonly fs: ProcFs;
  private lastFullScanAt = -Infinity;
  private holders: number[] = [];

  constructor(opts: LinuxProviderOptions) {
    this.exec = opts.exec;
    const root = opts.procRoot ?? '/proc';
    const dev = opts.devRoot ?? '/dev';
    const uid = opts.uid ?? (typeof process.getuid === 'function' ? process.getuid() : -1);
    this.now = opts.now ?? Date.now;
    this.fs = opts.fs ?? realProcFs;
    this.scan = opts.scanProc ?? (() => this.scheduledScan(root, dev, uid));
  }

  /** No /dev/video* → nothing to scan. Otherwise a full walk every 30 s, and only the last holders in between. */
  private async scheduledScan(root: string, dev: string, uid: number): Promise<ProcFdEntry[]> {
    if (!(await hasVideoDevice(dev, this.fs))) return [];
    const now = this.now();
    const full = now - this.lastFullScanAt >= FULL_SCAN_INTERVAL_MS;
    const entries = await scanProcForVideo(root, uid, full ? undefined : this.holders, this.fs);
    if (full) this.lastFullScanAt = now;
    this.holders = entries.map((e) => e.pid);
    return entries;
  }

  async probe(now: number): Promise<PrivacySample> {
    const [pactl, sources, procEntries] = await Promise.all([
      this.exec('pactl', [...PACTL_ARGS], { timeoutMs: DEFAULT_TIMEOUT_MS, env: { ...PACTL_ENV } }),
      this.exec('pactl', [...PACTL_SOURCES_ARGS], { timeoutMs: DEFAULT_TIMEOUT_MS, env: { ...PACTL_ENV } }),
      this.scan().catch(() => [] as ProcFdEntry[]),
    ]);
    const micOk = pactl.code === 0;
    this.pactlMissing = pactl.code === null && !pactl.timedOut;
    const micUsers = micOk ? micUsersFromPactl(pactl.stdout, sources.code === 0 ? parseShortSources(sources.stdout) : new Map()) : [];
    const cameraUsers = cameraUsersFromProc(procEntries);
    const state = { micInUse: micUsers.length > 0, cameraInUse: cameraUsers.length > 0, micUsers, cameraUsers, micMuted: null, at: now };
    if (!micOk && this.pactlMissing) return { state, availability: { kind: 'unavailable', reason: 'no-pactl', detail: 'camera only' } };
    return { state, availability: { kind: 'ok' } };
  }

  /** `ps -eo comm=` for the user's processes (names only). */
  async runningApps(): Promise<string[] | null> {
    const r = await this.exec('ps', ['-eo', 'comm='], { timeoutMs: DEFAULT_TIMEOUT_MS });
    if (r.code !== 0) return null;
    const names = new Set<string>();
    for (const raw of r.stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (line) names.add(friendlyName(line));
    }
    return [...names];
  }
}

export async function hasVideoDevice(dev: string, fs: ProcFs = realProcFs): Promise<boolean> {
  try {
    return (await fs.readdir(dev)).some((n) => /^video\d+$/.test(n));
  } catch {
    return false;
  }
}

/**
 * Walk /proc for processes owned by `uid` whose fds point at /dev/video*. Permission errors are skipped. With
 * `onlyPids` just those processes are checked (the cheap re-check between full walks).
 */
export async function scanProcForVideo(root: string, uid: number, onlyPids?: readonly number[], fs: ProcFs = realProcFs): Promise<ProcFdEntry[]> {
  const out: ProcFdEntry[] = [];
  let pids: string[];
  if (onlyPids) pids = onlyPids.map(String);
  else {
    try {
      pids = (await fs.readdir(root)).filter((n) => /^\d+$/.test(n));
    } catch {
      return out;
    }
  }
  for (let i = 0; i < pids.length; i += SCAN_CONCURRENCY) {
    const batch = await Promise.all(pids.slice(i, i + SCAN_CONCURRENCY).map((pid) => scanOne(root, uid, pid, fs)));
    for (const e of batch) if (e) out.push(e);
  }
  return out;
}

async function scanOne(root: string, uid: number, pid: string, fs: ProcFs): Promise<ProcFdEntry | null> {
  {
    const dir = `${root}/${pid}`;
    try {
      const st = await fs.stat(dir);
      if (uid >= 0 && st.uid !== uid) return null;
      const fds = await fs.readdir(`${dir}/fd`);
      const links: string[] = [];
      for (const fd of fds) {
        try {
          const target = await fs.readlink(`${dir}/fd/${fd}`);
          if (target.startsWith('/dev/video')) links.push(target);
        } catch {
          /* fd closed meanwhile or not readable */
        }
      }
      if (links.length === 0) return null;
      let comm = '';
      try {
        comm = (await fs.readFile(`${dir}/comm`)).trim();
      } catch {
        /* keep empty */
      }
      return { pid: Number(pid), comm, links };
    } catch {
      /* EACCES, ENOENT (process exited): skip */
      return null;
    }
  }
}
