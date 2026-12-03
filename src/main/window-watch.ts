/**
 * "Perch on windows": where the other apps' windows are (opt-in, off by default).
 *
 * Electron cannot see other apps' windows, so one small helper process does it and answers one request at a time:
 * Perch writes a newline to its stdin, the helper writes back one JSON line of window rectangles (front to back), and it
 * exits on its own when its stdin closes (Perch quit or crashed). No compiled helper, no npm module:
 * - macOS: `osascript -l JavaScript` calling CGWindowListCopyWindowInfo. It reads only the window number, owner pid,
 *   layer, alpha and bounds columns (never kCGWindowName or kCGWindowOwnerName), so it needs no Screen Recording
 *   permission: Apple gates only window titles behind it. About 2 ms per snapshot.
 * - Windows: PowerShell with a few lines of C# (EnumWindows + the DWM frame bounds), physical pixels converted to DIP
 *   here. If PowerShell cannot compile them (Constrained Language Mode, no .NET), the mode reports "not available".
 * - Linux: not supported.
 *
 * Perch reads window rectangles only: never titles, app names or contents. One watcher serves every pet; it polls only
 * while a pet asks (the mode on, the pet awake and visible), at POLL_MS, briefly at RIDE_POLL_MS while the window
 * under a pet is moving, and stops the helper after IDLE_STOP_MS without a request.
 */
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { screen } from 'electron';
import { parseMacWindows, parseWinWindows, type WinRect } from '../shared/perch-windows.js';
import type { Rect } from '../shared/state-machine.js';

/** Normal polling: about 2 Hz. */
export const POLL_MS = 500;
/** While the window under a pet is moving (being dragged), for RIDE_FAST_MS after the last move: smooth ride-along. */
export const RIDE_POLL_MS = 125;
export const RIDE_FAST_MS = 1500;
/** A snapshot older than this is stale: a perched pet holds still and no new hop starts. */
export const STALE_MS = 3000;
/** No answer within this long: the helper is stuck; kill it. The first answer may take a while (PowerShell compiles). */
export const REQUEST_TIMEOUT_MS = 3000;
export const FIRST_ANSWER_TIMEOUT_MS = 15_000;
/** Stop the helper when nobody asked for this long. */
export const IDLE_STOP_MS = 10_000;
/** After this many failures in a row the mode reports "not available on this system" until the next launch. */
export const MAX_FAILURES = 3;
const BACKOFF_MS = 5000;

/** The macOS helper (JXA). Bounds columns only; the loop ends when stdin closes. */
export const MAC_HELPER = `ObjC.import('CoreGraphics');
ObjC.import('Foundation');
var input = $.NSFileHandle.fileHandleWithStandardInput;
var out = $.NSFileHandle.fileHandleWithStandardOutput;
var nl = $('\\n').dataUsingEncoding($.NSUTF8StringEncoding);
var keys = ['kCGWindowNumber', 'kCGWindowOwnerPID', 'kCGWindowLayer', 'kCGWindowAlpha', 'kCGWindowBounds'];
while (true) {
  var req = input.availableData;
  if (Number(req.length) === 0) break;
  var list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID));
  var cols = $.NSMutableArray.array;
  for (var i = 0; i < keys.length; i++) cols.addObject(list.valueForKey(keys[i]));
  out.writeData($.NSJSONSerialization.dataWithJSONObjectOptionsError(cols, 0, null));
  out.writeData(nl);
}`;

/**
 * The Windows helper. Top-level windows front to back that are visible, not minimised, not cloaked (other virtual
 * desktops, suspended UWP), not tool / no-activate / always-on-top windows, not the desktop or the taskbar.
 */
export const WIN_HELPER = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PerchWindows {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static void Init() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } }
  public static string Snap() {
    var sb = new StringBuilder("[");
    bool first = true;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 || (ex & 0x8000000) != 0 || (ex & 0x8) != 0) return true;
      int cloaked;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var cls = new StringBuilder(64);
      GetClassName(h, cls, 64);
      string c = cls.ToString();
      if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;
      RECT r;
      if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) return true;
      if (r.R - r.L <= 0 || r.B - r.T <= 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (!first) sb.Append(',');
      first = false;
      sb.Append('[').Append(h.ToInt64()).Append(',').Append(pid).Append(',').Append(r.L).Append(',').Append(r.T).Append(',').Append(r.R - r.L).Append(',').Append(r.B - r.T).Append(']');
      return true;
    }, IntPtr.Zero);
    return sb.Append(']').ToString();
  }
}
"@
[PerchWindows]::Init()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  [Console]::Out.WriteLine([PerchWindows]::Snap())
  [Console]::Out.Flush()
}`;

export type SpawnFn = (cmd: string, args: string[]) => ChildProcessWithoutNullStreams;

export interface WindowWatchOptions {
  platform?: NodeJS.Platform;
  spawn?: SpawnFn;
  ownPid?: number;
  /** Windows: physical pixels → DIP */
  toDip?: (r: Rect) => Rect;
}

export interface WindowSnapshot {
  windows: WinRect[];
  at: number;
}

export function windowPerchSupported(platform: NodeJS.Platform): boolean {
  return platform === 'darwin' || platform === 'win32';
}

const defaultSpawn: SpawnFn = (cmd, args) => nodeSpawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

const defaultToDip = (r: Rect): Rect => {
  try {
    return screen.screenToDipRect(null, r);
  } catch {
    return r;
  }
};

export class WindowWatch {
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: SpawnFn;
  private readonly ownPid: number;
  private readonly toDip: (r: Rect) => Rect;
  private child: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private inFlightAt: number | null = null;
  private answered = false;
  private lastRequestAt = 0;
  private lastWantedAt = 0;
  private failures = 0;
  private retryAt = 0;
  private dead = false;
  private snap: WindowSnapshot | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  /** availability changed (the Den shows "not available on this system") */
  onStatus: (() => void) | null = null;

  constructor(opts: WindowWatchOptions = {}) {
    this.platform = opts.platform ?? process.platform;
    this.spawnFn = opts.spawn ?? defaultSpawn;
    this.ownPid = opts.ownPid ?? process.pid;
    this.toDip = opts.toDip ?? defaultToDip;
  }

  /** false on Linux, or after MAX_FAILURES helper failures in a row (until the next launch) */
  available(): boolean {
    return windowPerchSupported(this.platform) && !this.dead;
  }

  /** The helper is running, starting, or will be retried: a missing snapshot is a gap, not a closed window. */
  alive(): boolean {
    return this.available() && (this.child !== null || this.failures > 0);
  }

  /** A pet wants windows now: ask the helper when the last answer is older than `intervalMs`. */
  want(now: number, intervalMs = POLL_MS): void {
    if (!this.available()) return;
    this.lastWantedAt = now;
    if (this.inFlightAt !== null) {
      const limit = this.answered ? REQUEST_TIMEOUT_MS : FIRST_ANSWER_TIMEOUT_MS;
      if (now - this.inFlightAt > limit) this.fail(now);
      return;
    }
    if (now - this.lastRequestAt < intervalMs) return;
    if (!this.child) {
      if (now < this.retryAt) return;
      if (!this.start()) {
        this.fail(now);
        return;
      }
    }
    this.lastRequestAt = now;
    this.inFlightAt = now;
    try {
      this.child!.stdin.write('\n');
    } catch {
      this.fail(now);
    }
  }

  /** The newest snapshot, or null when there is none or it is older than STALE_MS. */
  latest(now: number): WindowSnapshot | null {
    if (!this.snap || now - this.snap.at > STALE_MS) return null;
    return this.snap;
  }

  stop(): void {
    this.kill();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private start(): boolean {
    let cmd: string;
    let args: string[];
    if (this.platform === 'darwin') {
      cmd = '/usr/bin/osascript';
      args = ['-l', 'JavaScript', '-e', MAC_HELPER];
    } else if (this.platform === 'win32') {
      cmd = 'powershell.exe';
      args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WIN_HELPER, 'utf16le').toString('base64')];
    } else return false;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.spawnFn(cmd, args);
    } catch {
      return false;
    }
    this.child = child;
    this.buf = '';
    this.answered = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => this.onData(child, d));
    child.stderr.on('data', () => {
      /* drained; the helper never prints anything we need */
    });
    child.stdin.on('error', () => {
      /* EPIPE after the helper died: handled by 'exit' */
    });
    child.on('error', () => {
      if (this.child === child) this.fail(Date.now());
    });
    child.on('exit', () => {
      // we did not stop it (kill() forgets the child first): count it, back off, retry; a good answer resets the count
      if (this.child === child) this.fail(Date.now());
    });
    this.armIdleStop();
    return true;
  }

  private onData(child: ChildProcessWithoutNullStreams, d: string): void {
    if (this.child !== child) return;
    this.buf += d;
    if (this.buf.length > 1_000_000) {
      this.fail(Date.now());
      return;
    }
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      this.onLine(line);
    }
  }

  private onLine(line: string): void {
    const now = Date.now();
    const raw = this.platform === 'win32' ? parseWinWindows(line, this.ownPid) : parseMacWindows(line, this.ownPid);
    this.inFlightAt = null;
    if (!raw) {
      this.fail(now);
      return;
    }
    const windows = this.platform === 'win32' ? raw.map((w) => ({ id: w.id, ...this.toDip({ x: w.x, y: w.y, width: w.width, height: w.height }) })) : raw;
    this.snap = { windows, at: now };
    this.answered = true;
    if (this.failures > 0) this.failures = 0;
  }

  private fail(now: number): void {
    this.kill();
    this.failures++;
    this.retryAt = now + BACKOFF_MS * this.failures;
    if (this.failures >= MAX_FAILURES && !this.dead) {
      this.dead = true;
      this.snap = null;
      console.warn('[perch] window positions are not available here; "Perch on windows" is off');
      this.onStatus?.();
    }
  }

  private kill(): void {
    const c = this.child;
    this.child = null;
    this.inFlightAt = null;
    this.buf = '';
    if (!c) return;
    try {
      c.stdin.end();
      c.kill();
    } catch {
      /* already gone */
    }
  }

  /** Stop the helper once nobody has asked for IDLE_STOP_MS (one timer, re-armed only when it fires). */
  private armIdleStop(): void {
    if (this.idleTimer) return;
    const check = (): void => {
      this.idleTimer = null;
      if (!this.child) return;
      const idle = Date.now() - this.lastWantedAt;
      if (idle >= IDLE_STOP_MS) {
        this.kill();
        return;
      }
      this.idleTimer = setTimeout(check, IDLE_STOP_MS - idle);
      this.idleTimer.unref?.();
    };
    this.idleTimer = setTimeout(check, IDLE_STOP_MS);
    this.idleTimer.unref?.();
  }
}

/** The one watcher shared by every pet. */
export const windowWatch = new WindowWatch();
