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

let depth = 0;

/** A native dialog is up: overlays must stay click-through (a late 'set-interactive' from a renderer is refused). */
export function dialogActive(): boolean {
  return depth > 0;
}

export async function yieldForDialog<T>(windows: () => YieldWindow[], fn: () => Promise<T> | T, hooks: YieldHooks = {}): Promise<T> {
  depth++;
  if (depth === 1) {
    hooks.before?.();
    for (const w of windows()) {
      if (w.isDestroyed()) continue;
      w.setIgnoreMouseEvents(true);
      w.setAlwaysOnTop(true, DIALOG_OVERLAY_LEVEL);
    }
    hooks.focusApp?.();
  }
  try {
    return await fn();
  } finally {
    depth--;
    if (depth === 0) {
      for (const w of windows()) {
        if (w.isDestroyed()) continue;
        w.setAlwaysOnTop(true, OVERLAY_LEVEL);
        if (process.platform !== 'linux') w.setIgnoreMouseEvents(true, { forward: true });
      }
      hooks.after?.();
    }
  }
}
