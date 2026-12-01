import { describe, expect, it } from 'vitest';
import { DIALOG_OVERLAY_LEVEL, OVERLAY_LEVEL, yieldForDialog, type YieldWindow } from '../src/main/dialog-yield.js';

function fakeWin() {
  const w = {
    level: OVERLAY_LEVEL as string,
    ignore: false,
    forward: false,
    destroyed: false,
    isDestroyed: () => w.destroyed,
    setIgnoreMouseEvents(ignore: boolean, o?: { forward?: boolean }) {
      w.ignore = ignore;
      w.forward = !!o?.forward;
    },
    setAlwaysOnTop(_f: boolean, level?: string) {
      w.level = level ?? 'floating';
    },
  };
  return w;
}

describe('overlay yields to native dialogs', () => {
  it('is click-through (no forwarding) and below modal panels while the dialog runs, then restored', async () => {
    const w = fakeWin(); // interactive: the chat compose is open
    const calls: string[] = [];
    const seen = await yieldForDialog(() => [w as YieldWindow], async () => ({ level: w.level, ignore: w.ignore, forward: w.forward }), {
      before: () => calls.push('before'),
      focusApp: () => calls.push('focus'),
      after: () => calls.push('after'),
    });
    expect(seen).toEqual({ level: DIALOG_OVERLAY_LEVEL, ignore: true, forward: false });
    expect(w.level).toBe(OVERLAY_LEVEL);
    if (process.platform !== 'linux') expect([w.ignore, w.forward]).toEqual([true, true]); // hit test decides again
    expect(calls).toEqual(['before', 'focus', 'after']);
  });

  it('restores even when the dialog throws', async () => {
    const w = fakeWin();
    await expect(yieldForDialog(() => [w], () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(w.level).toBe(OVERLAY_LEVEL);
  });

  it('nested dialogs restore once, after the outer one', async () => {
    const w = fakeWin();
    await yieldForDialog(() => [w], async () => {
      await yieldForDialog(() => [w], async () => undefined);
      expect(w.level).toBe(DIALOG_OVERLAY_LEVEL);
    });
    expect(w.level).toBe(OVERLAY_LEVEL);
  });

  it('skips destroyed windows and works for sync dialogs (showErrorBox)', async () => {
    const w = fakeWin();
    w.destroyed = true;
    expect(await yieldForDialog(() => [w], () => 42)).toBe(42);
    expect(w.level).toBe(OVERLAY_LEVEL);
  });

  it('every interactive-time dialog in main goes through it', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const idx = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8');
    const ipc = readFileSync(join(process.cwd(), 'src/main/ipc.ts'), 'utf8');
    // startup failures (no overlay yet) are the only bare ones
    expect(idx.match(/(?<!=> )dialog\.show(MessageBox|ErrorBox)\(/g)?.length ?? 0).toBeLessThanOrEqual(2);
    expect(ipc.match(/(?<!=> )dialog\.show(MessageBox|ErrorBox)\(/g)?.length ?? 0).toBe(0);
  });
});
