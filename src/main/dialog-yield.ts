/**
 * Native dialogs vs the overlay (pure, unit-tested). The overlay floats at the 'screen-saver' level and, while the
 * chat compose is open, takes mouse input; an app-modal NSAlert sits below it, so it was visible through the
 * transparency but every click landed on the overlay. While a dialog is open every overlay window is click-through
 * (no forwarding) and lowered to 'floating' (below modal panels), and the app takes focus so Return / Esc work.
 * Afterwards the level comes back and the window is click-through-with-forwarding again: the renderer re-runs its
 * hit test and asks for clicks only if the pointer is really over the pet.
 */
export interface YieldWindow {
  isDestroyed(): boolean;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setAlwaysOnTop(flag: boolean, level?: 'normal' | 'floating' | 'torn-off-menu' | 'modal-panel' | 'main-menu' | 'status' | 'pop-up-menu' | 'screen-saver'): void;
}

export interface YieldHooks {
  /** close the chat compose / mic note so nothing grabs focus back (renderer side) */
  before?(): void;
  /** macOS: app.focus({ steal: true }) so the alert is key */
  focusApp?(): void;
  /** after the windows are restored: re-run the renderer's hit test */
  after?(): void;
}

export const OVERLAY_LEVEL = 'screen-saver' as const;
export const DIALOG_OVERLAY_LEVEL = 'floating' as const;

/**
 * A dialog must never be left open where nobody can see it (on another desktop / Space, behind another app): while it
 * is up the pets can't be clicked. So every yield carries an AbortSignal (pass it to showMessageBox) that fires when
 * the user moves to another app (cancelOpenDialogs, after a short grace) or after DIALOG_TIMEOUT_MS; the dialog then
 * closes as "Cancel". A dialog that can't be aborted (file pickers) still gives the pets back ABORT_GRACE_MS later.
 */
export const DIALOG_TIMEOUT_MS = 120_000;
export const RESIGN_GRACE_MS = 1_500;
export const ABORT_GRACE_MS = 1_500;

interface Session {
  ctrl: AbortController;
  openedAt: number;
  pending: number;
  restored: boolean;
  timers: ReturnType<typeof setTimeout>[];
  restore(): void;
}

let session: Session | null = null;

/** A native dialog is up: overlays must stay click-through (a late 'set-interactive' from a renderer is refused). */
export function dialogActive(): boolean {
  return !!session && !session.restored;
}

function later(s: Session, ms: number, fn: () => void): void {
  const t = setTimeout(fn, ms);
  (t as { unref?: () => void }).unref?.();
  s.timers.push(t);
}

function abort(s: Session): void {
  if (s.restored || s.ctrl.signal.aborted) return;
  s.ctrl.abort();
  later(s, ABORT_GRACE_MS, () => s.restore());
}

/** The user went to another app or desktop: close any open Perch dialog (answered as Cancel) and free the pets. */
export function cancelOpenDialogs(now = Date.now()): void {
  const s = session;
  if (s && !s.restored && now - s.openedAt >= RESIGN_GRACE_MS) abort(s);
}

export async function yieldForDialog<T>(windows: () => YieldWindow[], fn: (signal: AbortSignal) => Promise<T> | T, hooks: YieldHooks = {}): Promise<T> {
  let s = session && !session.restored ? session : null;
  if (!s) {
    const fresh: Session = {
      ctrl: new AbortController(),
      openedAt: Date.now(),
      pending: 0,
      restored: false,
      timers: [],
      restore() {
        if (fresh.restored) return;
        fresh.restored = true;
        for (const t of fresh.timers) clearTimeout(t);
        if (session === fresh) session = null;
        for (const w of windows()) {
          if (w.isDestroyed()) continue;
          w.setAlwaysOnTop(true, OVERLAY_LEVEL);
          if (process.platform !== 'linux') w.setIgnoreMouseEvents(true, { forward: true });
        }
        hooks.after?.();
      },
    };
    session = s = fresh;
    hooks.before?.();
    for (const w of windows()) {
      if (w.isDestroyed()) continue;
      w.setIgnoreMouseEvents(true);
      w.setAlwaysOnTop(true, DIALOG_OVERLAY_LEVEL);
    }
    hooks.focusApp?.();
    later(fresh, DIALOG_TIMEOUT_MS, () => abort(fresh));
  }
  const mine = s;
  mine.pending++;
  try {
    return await fn(mine.ctrl.signal);
  } finally {
    mine.pending--;
    if (mine.pending === 0) mine.restore();
  }
}
