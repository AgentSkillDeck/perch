/**
 * Linux privacy provider. Mic: `pactl list source-outputs` (PipeWire-Pulse or
 * PulseAudio). Camera: /proc/<pid>/fd symlinks pointing at /dev/video*, for
 * the user's own processes only; EACCES / ENOENT are expected and skipped.
 */
import { readdir, readlink, readFile, stat } from 'node:fs/promises';
import { friendlyName } from '../../../shared/watch/app-names.js';
import { cameraUsersFromProc, micUsersFromPactl, PACTL_ARGS, type ProcFdEntry } from '../../../shared/watch/parsers/linux.js';
import type { Exec } from '../../../shared/watch/types.js';
import { DEFAULT_TIMEOUT_MS } from '../exec.js';
import type { PrivacyProvider, PrivacySample } from './types.js';

export interface LinuxProviderOptions {
  exec: Exec;
  /** Injectable /proc walker for tests. */
  scanProc?: () => Promise<ProcFdEntry[]>;
  procRoot?: string;
  uid?: number;
}

export class LinuxPrivacyProvider implements PrivacyProvider {
  readonly name = 'pactl+proc';
  private readonly exec: Exec;
  private readonly scan: () => Promise<ProcFdEntry[]>;
  private pactlMissing = false;

  constructor(opts: LinuxProviderOptions) {
    this.exec = opts.exec;
    const root = opts.procRoot ?? '/proc';
    const uid = opts.uid ?? (typeof process.getuid === 'function' ? process.getuid() : -1);
    this.scan = opts.scanProc ?? (() => scanProcForVideo(root, uid));
  }

  async probe(now: number): Promise<PrivacySample> {
    const [pactl, procEntries] = await Promise.all([this.exec('pactl', [...PACTL_ARGS], { timeoutMs: DEFAULT_TIMEOUT_MS }), this.scan().catch(() => [] as ProcFdEntry[])]);
    const micOk = pactl.code === 0;
    this.pactlMissing = pactl.code === null;
    const micUsers = micOk ? micUsersFromPactl(pactl.stdout) : [];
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

/** Walk /proc for processes owned by `uid` whose fds point at /dev/video*. Permission errors are skipped. */
export async function scanProcForVideo(root: string, uid: number): Promise<ProcFdEntry[]> {
  const out: ProcFdEntry[] = [];
  let pids: string[];
  try {
    pids = (await readdir(root)).filter((n) => /^\d+$/.test(n));
  } catch {
    return out;
  }
  for (const pid of pids) {
    const dir = `${root}/${pid}`;
    try {
      const st = await stat(dir);
      if (uid >= 0 && st.uid !== uid) continue;
      const fds = await readdir(`${dir}/fd`);
      const links: string[] = [];
      for (const fd of fds) {
        try {
          const target = await readlink(`${dir}/fd/${fd}`);
          if (target.startsWith('/dev/video')) links.push(target);
        } catch {
          /* fd closed meanwhile or not readable */
        }
      }
      if (links.length === 0) continue;
      let comm = '';
      try {
        comm = (await readFile(`${dir}/comm`, 'utf8')).trim();
      } catch {
        /* keep empty */
      }
      out.push({ pid: Number(pid), comm, links });
    } catch {
      /* EACCES, ENOENT (process exited): skip */
    }
  }
  return out;
}
