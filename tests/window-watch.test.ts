import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAC_HELPER, MAX_FAILURES, POLL_MS, REQUEST_TIMEOUT_MS, STALE_MS, WIN_HELPER, WindowWatch } from '../src/main/window-watch.js';

// hoisted above the imports by vitest
vi.mock('electron', () => ({ screen: { screenToDipRect: (_w: unknown, r: unknown) => r } }));

interface Fake {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  requests: number;
  killed: boolean;
  cmd: string;
  args: string[];
}

function fakeSpawn() {
  const kids: Fake[] = [];
  const spawn = (cmd: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & Fake & { kill: () => void };
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.requests = 0;
    child.killed = false;
    child.cmd = cmd;
    child.args = args;
    child.stdin.on('data', (d: Buffer) => (child.requests += String(d).split('\n').length - 1));
    child.kill = () => {
      child.killed = true;
      child.emit('exit', null);
    };
    kids.push(child);
    return child as never;
  };
  return { spawn, kids };
}

const tick = () => new Promise((r) => setImmediate(r));
const macLine = (pid: number) =>
  JSON.stringify([[5, 6], [pid, 99], [0, 0], [1, 1], [{ X: 10, Y: 300, Width: 600, Height: 400 }, { X: 0, Y: 0, Width: 300, Height: 300 }]]) + '\n';

afterEach(() => vi.useRealTimers());

describe('WindowWatch (the window-position helper)', () => {
  it('is not available on Linux and never spawns there', () => {
    const f = fakeSpawn();
    const w = new WindowWatch({ platform: 'linux', spawn: f.spawn });
    expect(w.available()).toBe(false);
    w.want(0);
    expect(f.kids).toHaveLength(0);
  });

  it('macOS: one osascript helper, one request per poll, bounds of other apps only', async () => {
    const f = fakeSpawn();
    const w = new WindowWatch({ platform: 'darwin', spawn: f.spawn, ownPid: 99 });
    const t0 = Date.now();
    w.want(t0);
    expect(f.kids).toHaveLength(1);
    expect(f.kids[0].cmd).toBe('/usr/bin/osascript');
    await tick();
    expect(f.kids[0].requests).toBe(1);
    // a second ask while one is in flight, or within POLL_MS, does not write again
    w.want(t0 + 10);
    f.kids[0].stdout.write(macLine(42));
    await tick();
    expect(w.latest(Date.now())?.windows).toEqual([{ id: 5, x: 10, y: 300, width: 600, height: 400 }]);
    w.want(Date.now() + 10);
    await tick();
    expect(f.kids[0].requests).toBe(1);
    w.want(Date.now() + POLL_MS + 1);
    await tick();
    expect(f.kids[0].requests).toBe(2);
    expect(f.kids).toHaveLength(1);
    // stale snapshots are not used
    expect(w.latest(Date.now() + STALE_MS + 1)).toBeNull();
    w.stop();
    expect(f.kids[0].killed).toBe(true);
  });

  it('the helpers never ask for window titles or app names', () => {
    expect(MAC_HELPER).not.toMatch(/kCGWindowName|kCGWindowOwnerName/);
    expect(WIN_HELPER).not.toMatch(/GetWindowText|MainWindowTitle|ProcessName/);
  });

  it('Windows: converts physical pixels to DIP', async () => {
    const f = fakeSpawn();
    const w = new WindowWatch({ platform: 'win32', spawn: f.spawn, ownPid: 1, toDip: (r) => ({ x: r.x / 2, y: r.y / 2, width: r.width / 2, height: r.height / 2 }) });
    w.want(Date.now());
    expect(f.kids[0].cmd).toBe('powershell.exe');
    f.kids[0].stdout.write('[[77,5,200,400,1200,800],[78,1,0,0,10,10]]\n');
    await tick();
    expect(w.latest(Date.now())?.windows).toEqual([{ id: 77, x: 100, y: 200, width: 600, height: 400 }]);
    w.stop();
  });

  it('a stuck or broken helper is killed, retried with back-off, then reported not available', async () => {
    const f = fakeSpawn();
    const w = new WindowWatch({ platform: 'darwin', spawn: f.spawn, ownPid: 1 });
    const onStatus = vi.fn();
    w.onStatus = onStatus;
    let now = Date.now();
    w.want(now);
    f.kids[0].stdout.write(macLine(3));
    await tick();
    expect(w.available()).toBe(true);
    // stuck: no answer within the timeout
    now += POLL_MS + 1;
    w.want(now);
    now += REQUEST_TIMEOUT_MS + 1;
    w.want(now);
    expect(f.kids[0].killed).toBe(true);
    expect(w.alive()).toBe(true); // a retry is pending: a perched pet holds still meanwhile
    // no respawn before the back-off
    w.want(now + 100);
    expect(f.kids).toHaveLength(1);
    // garbage answers count as failures too
    for (let i = 1; i < MAX_FAILURES; i++) {
      now += 60_000;
      w.want(now);
      f.kids[f.kids.length - 1].stdout.write('not json\n');
      await tick();
    }
    expect(w.available()).toBe(false);
    expect(w.alive()).toBe(false);
    expect(onStatus).toHaveBeenCalledTimes(1);
    const spawned = f.kids.length;
    w.want(now + 600_000);
    expect(f.kids).toHaveLength(spawned);
  });

  it('a helper that cannot start counts as a failure', () => {
    const w = new WindowWatch({
      platform: 'darwin',
      spawn: () => {
        throw new Error('ENOENT');
      },
    });
    let now = Date.now();
    for (let i = 0; i < MAX_FAILURES; i++) {
      w.want(now);
      now += 60_000;
    }
    expect(w.available()).toBe(false);
  });
});
