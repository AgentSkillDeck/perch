/** Review M20 / M21 / M22: watch providers on Windows and Linux. */
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { micUsersFromPactl, parseShortSources } from '../../src/shared/watch/parsers/linux.js';
import { FULL_SCAN_INTERVAL_MS, LinuxPrivacyProvider, scanProcForVideo } from '../../src/main/watch/providers/linux.js';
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
  function fakeProc(): { proc: string; dev: string } {
    const root = mkdtempSync(join(tmpdir(), 'perch-proc-'));
    const proc = join(root, 'proc');
    const dev = join(root, 'dev');
    mkdirSync(dev);
    for (const [pid, comm, video] of [
      [100, 'zoom', true],
      [200, 'bash', false],
      [300, 'obs', true],
    ] as const) {
      mkdirSync(join(proc, String(pid), 'fd'), { recursive: true });
      writeFileSync(join(proc, String(pid), 'comm'), comm + '\n');
      symlinkSync('/dev/null', join(proc, String(pid), 'fd', '0'));
      if (video) symlinkSync('/dev/video0', join(proc, String(pid), 'fd', '7'));
    }
    return { proc, dev };
  }
  it('finds holders in a full walk and in a pid-restricted re-check', async () => {
    const { proc } = fakeProc();
    const all = await scanProcForVideo(proc, -1);
    expect(all.map((e) => [e.pid, e.comm])).toEqual([
      [100, 'zoom'],
      [300, 'obs'],
    ]);
    const some = await scanProcForVideo(proc, -1, [300, 999]);
    expect(some.map((e) => e.pid)).toEqual([300]);
  });
  it('no /dev/video* → no walk at all; otherwise one full walk per 30 s, holders-only in between', async () => {
    const { proc, dev } = fakeProc();
    let t = 0;
    const exec: Exec = async () => ok('');
    const noCam = new LinuxPrivacyProvider({ exec, procRoot: proc, devRoot: dev, uid: -1, now: () => t });
    expect((await noCam.probe(t)).state?.cameraUsers).toEqual([]);
    writeFileSync(join(dev, 'video0'), '');
    const p = new LinuxPrivacyProvider({ exec, procRoot: proc, devRoot: dev, uid: -1, now: () => t });
    expect((await p.probe(t)).state?.cameraUsers.map((u) => u.name)).toEqual(['Zoom', 'OBS']);
    // a new holder appears: not seen until the next full walk
    mkdirSync(join(proc, '400', 'fd'), { recursive: true });
    writeFileSync(join(proc, '400', 'comm'), 'cheese\n');
    symlinkSync('/dev/video0', join(proc, '400', 'fd', '3'));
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
