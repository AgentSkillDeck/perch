/** Review M20 / M21 / M22: watch providers on Windows and Linux. */
import { describe, expect, it } from 'vitest';
import { micUsersFromPactl, parseShortSources } from '../../src/shared/watch/parsers/linux.js';
import { FULL_SCAN_INTERVAL_MS, LinuxPrivacyProvider, scanProcForVideo, type ProcFs } from '../../src/main/watch/providers/linux.js';
import { WindowsPrivacyProvider } from '../../src/main/watch/providers/win.js';
import type { Exec, ExecResult } from '../../src/shared/watch/types.js';

const ok = (stdout: string): ExecResult => ({ stdout, stderr: '', code: 0 });

const OUTPUTS = `Source Output #7
\tDriver: protocol-native.c
\tCorked: no
\tSource: 1
\tProperties:
\t\tapplication.name = "OBS"
\t\tmedia.name = "recStream"
Source Output #8
\tCorked: no
\tSource: 0
\tProperties:
\t\tapplication.name = "Zoom"
\t\tmedia.name = "Zoom audio"
Source Output #9
\tCorked: no
\tSource: 0
\tProperties:
\t\tapplication.name = "pavucontrol"
\t\tmedia.name = "Peak detect"
`;
const SHORT = `0\talsa_input.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts16le 2ch 48000Hz\tRUNNING
1\talsa_output.pci-0000_00_1f.3.analog-stereo.monitor\tPipeWire\ts16le 2ch 48000Hz\tRUNNING
`;

describe('M21: pactl is read in C locale with source indexes resolved', () => {
  it('parses `pactl list short sources` into index → name', () => {
    expect([...parseShortSources(SHORT)]).toEqual([
      [0, 'alsa_input.pci-0000_00_1f.3.analog-stereo'],
      [1, 'alsa_output.pci-0000_00_1f.3.analog-stereo.monitor'],
    ]);
  });
  it('a numeric Source that maps to a monitor is not mic use; a level meter is not mic use', () => {
    const users = micUsersFromPactl(OUTPUTS, parseShortSources(SHORT)).map((u) => u.name);
    expect(users).toEqual(['Zoom']);
    // without the map the OBS monitor stream cannot be told apart (old behaviour), the meter is still ignored
    expect(micUsersFromPactl(OUTPUTS).map((u) => u.name)).toEqual(['OBS', 'Zoom']);
  });
  it('the provider runs both pactl calls with LC_ALL=C', async () => {
    const calls: { args: string[]; env?: Record<string, string | undefined> }[] = [];
    const exec: Exec = async (_cmd, args, opts) => {
      calls.push({ args, env: opts.env });
      return ok(args[1] === 'short' ? SHORT : OUTPUTS);
    };
    const p = new LinuxPrivacyProvider({ exec, scanProc: async () => [] });
    const s = await p.probe(1000);
    expect(s.state?.micUsers.map((u) => u.name)).toEqual(['Zoom']);
    expect(calls.map((c) => c.args.join(' ')).sort()).toEqual(['list short sources', 'list source-outputs']);
    for (const c of calls) expect(c.env?.LC_ALL).toBe('C');
  });
});

describe('M22: the /proc camera scan is bounded', () => {
  /** An in-memory posix /proc + /dev: the real walk only ever runs on Linux, the test runs everywhere. */
  function fakeFs(): { fs: ProcFs; addHolder(pid: number, comm: string): void; addVideo(): void } {
    const procs = new Map<number, { comm: string; video: boolean }>([
      [100, { comm: 'zoom', video: true }],
      [200, { comm: 'bash', video: false }],
      [300, { comm: 'obs', video: true }],
    ]);
    let hasVideo = false;
    const noent = () => Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    const fs: ProcFs = {
      async readdir(p) {
        if (p === '/proc') return [...procs.keys()].map(String).concat(['self', 'cpuinfo']);
        if (p === '/dev') return hasVideo ? ['null', 'video0'] : ['null'];
        const m = /^\/proc\/(\d+)\/fd$/.exec(p);
        if (m && procs.has(Number(m[1]))) return procs.get(Number(m[1]))!.video ? ['0', '7'] : ['0'];
        return noent();
      },
      async readlink(p) {
        const m = /^\/proc\/(\d+)\/fd\/(\d+)$/.exec(p);
        if (!m || !procs.has(Number(m[1]))) return noent();
        return m[2] === '7' ? '/dev/video0' : '/dev/null';
      },
      async readFile(p) {
        const m = /^\/proc\/(\d+)\/comm$/.exec(p);
        if (!m || !procs.has(Number(m[1]))) return noent();
        return procs.get(Number(m[1]))!.comm + '\n';
      },
      async stat(p) {
        const m = /^\/proc\/(\d+)$/.exec(p);
        if (!m || !procs.has(Number(m[1]))) return noent();
        return { uid: 1000 };
      },
    };
    return { fs, addHolder: (pid, comm) => procs.set(pid, { comm, video: true }), addVideo: () => (hasVideo = true) };
  }
  it('finds holders in a full walk and in a pid-restricted re-check', async () => {
    const { fs } = fakeFs();
    const all = await scanProcForVideo('/proc', 1000, undefined, fs);
    expect(all.map((e) => [e.pid, e.comm])).toEqual([
      [100, 'zoom'],
      [300, 'obs'],
    ]);
    expect((await scanProcForVideo('/proc', 2000, undefined, fs)).length).toBe(0); // other users' processes are skipped
    const some = await scanProcForVideo('/proc', 1000, [300, 999], fs);
    expect(some.map((e) => e.pid)).toEqual([300]);
  });
  it('no /dev/video* → no walk at all; otherwise one full walk per 30 s, holders-only in between', async () => {
    const { fs, addHolder, addVideo } = fakeFs();
    let t = 0;
    const exec: Exec = async () => ok('');
    const p = new LinuxPrivacyProvider({ exec, procRoot: '/proc', devRoot: '/dev', uid: 1000, now: () => t, fs });
    expect((await p.probe(t)).state?.cameraUsers).toEqual([]);
    addVideo();
    expect((await p.probe(t)).state?.cameraUsers.map((u) => u.name)).toEqual(['Zoom', 'OBS']);
    // a new holder appears: not seen until the next full walk
    addHolder(400, 'cheese');
    t += 4000;
    expect((await p.probe(t)).state?.cameraUsers.map((u) => u.id)).toEqual(['zoom', 'obs']);
    t += FULL_SCAN_INTERVAL_MS;
    expect((await p.probe(t)).state?.cameraUsers.map((u) => u.id)).toEqual(['zoom', 'obs', 'cheese']);
  });
});

describe('M20: Windows stale registry entries and timeouts', () => {
  const REG = (stop: string) => `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam\\NonPackaged\\C:#Program Files#Zoom#Zoom.exe
    LastUsedTimeStart    REG_QWORD    0x1d9f0a1b2c3d4e5
    LastUsedTimeStop     REG_QWORD    ${stop}
`;
  const exec = (tasklist: string | null, timedOut = false): Exec => async (cmd, args) => {
    if (cmd === 'tasklist') return tasklist === null ? { stdout: '', stderr: '', code: 1 } : ok(tasklist);
    if (timedOut) return { stdout: '', stderr: '', code: null, timedOut: true };
    return ok(args[1].toLowerCase().includes('webcam') ? REG('0x0') : '');
  };
  it('a NonPackaged entry with LastUsedTimeStop 0 counts only while the exe runs', async () => {
    const running = new WindowsPrivacyProvider(exec('"Zoom.exe","1234","Console","1","100,000 K"\n'));
    expect((await running.probe(1)).state?.cameraInUse).toBe(true);
    const crashed = new WindowsPrivacyProvider(exec('"explorer.exe","1","Console","1","1 K"\n'));
    expect((await crashed.probe(1)).state?.cameraInUse).toBe(false);
    const noTasklist = new WindowsPrivacyProvider(exec(null));
    expect((await noTasklist.probe(1)).state?.cameraInUse).toBe(true); // keep the registry's word
  });
  it('a timed-out reg query is reported as an error, not as a missing tool', async () => {
    const p = new WindowsPrivacyProvider(exec('', true));
    const s = await p.probe(1);
    expect(s.state).toBeNull();
    expect(s.availability).toEqual({ kind: 'unavailable', reason: 'error', detail: 'reg timed out' });
  });
});
