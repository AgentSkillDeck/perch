/**
 * The "Updated to vX! Tap me to see what's new." bubble after an overnight restart (quiet hours, Quiet or shy): it no
 * longer gives up after 30 min. It waits until Quiet and quiet hours are over and the user touches the keyboard or
 * mouse, shows once, survives a relaunch while pending, and is dropped only when a newer version has installed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdatedBubble } from '../src/main/updated-bubble.js';
import { defaultSettings, IPC_READONLY_KEYS, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';
import {
  UPDATED_BUBBLE_ACTIVE_SEC,
  UPDATED_BUBBLE_DELAY_MS,
  UPDATED_BUBBLE_POLL_MS,
  updatedBubbleDecision,
  updatedBubblePendingAtLaunch,
  updatedLine,
  type UpdatedBubbleInput,
} from '../src/shared/updates.js';

const H = 60 * 60_000;
const base: UpdatedBubbleInput = { pending: '0.1.17', current: '0.1.17', dnd: false, quietHours: false, shy: false, canTalk: true, idleSec: 0 };
const decide = (p: Partial<UpdatedBubbleInput>) => updatedBubbleDecision({ ...base, ...p });

describe('updatedBubblePendingAtLaunch', () => {
  it('pending after an update; never on a fresh install', () => {
    expect(updatedBubblePendingAtLaunch(null, '0.1.16', '0.1.17', true)).toBe('0.1.17');
    expect(updatedBubblePendingAtLaunch(null, null, '0.1.17', false)).toBeNull();
  });
  it('kept across a relaunch while still unshown', () => {
    expect(updatedBubblePendingAtLaunch('0.1.17', '0.1.17', '0.1.17', true)).toBe('0.1.17');
  });
  it('a newer install replaces it (its own bubble); a downgrade drops it', () => {
    expect(updatedBubblePendingAtLaunch('0.1.17', '0.1.17', '0.1.18', true)).toBe('0.1.18');
    expect(updatedBubblePendingAtLaunch('0.1.18', '0.1.18', '0.1.17', true)).toBeNull();
    expect(updatedBubblePendingAtLaunch(null, '0.1.17', '0.1.17', true)).toBeNull();
  });
});

describe('updatedBubbleDecision', () => {
  it('shows when nothing is quiet, the pet may talk and the user is at the computer', () => {
    expect(decide({})).toEqual({ action: 'show' });
    expect(decide({ idleSec: UPDATED_BUBBLE_ACTIVE_SEC })).toEqual({ action: 'show' });
  });
  it('waits for Quiet, quiet hours, shy, a pet that cannot talk, and an away user', () => {
    expect(decide({ dnd: true })).toEqual({ action: 'wait', reason: 'quiet' });
    expect(decide({ quietHours: true })).toEqual({ action: 'wait', reason: 'quiet-hours' });
    expect(decide({ shy: true })).toEqual({ action: 'wait', reason: 'shy' });
    expect(decide({ canTalk: false })).toEqual({ action: 'wait', reason: 'cannot-talk' });
    expect(decide({ idleSec: UPDATED_BUBBLE_ACTIVE_SEC + 1 })).toEqual({ action: 'wait', reason: 'away' });
    expect(decide({ idleSec: NaN })).toEqual({ action: 'wait', reason: 'away' });
  });
  it('drops a bubble for another version; nothing pending is nothing to do', () => {
    expect(decide({ pending: '0.1.16' })).toEqual({ action: 'drop' });
    expect(decide({ pending: null })).toEqual({ action: 'none' });
  });
});

/** A night: Perch restarts at 02:00 into quiet hours (until 07:00), the user is away until 08:15 and then moves the mouse. */
function harness(start: { pending: string | null; current?: string }) {
  const env = { pending: start.pending, dnd: false, quietHours: true, shy: false, canTalk: true, idle: 4 * H / 1000 };
  const said: string[] = [];
  const logs: string[] = [];
  const b = new UpdatedBubble({
    current: start.current ?? '0.1.17',
    pending: () => env.pending,
    setPending: (v) => {
      env.pending = v;
    },
    quiet: () => ({ dnd: env.dnd, quietHours: env.quietHours, shy: env.shy }),
    canTalk: () => env.canTalk && !env.dnd && !env.quietHours && !env.shy,
    idleSeconds: () => env.idle,
    say: (t) => said.push(t),
    log: (t) => logs.push(t),
  });
  return { b, env, said, logs };
}

describe('UpdatedBubble: an overnight restart', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits through the night (far past the old 30 min limit) and shows at the first touch in the morning', async () => {
    const h = harness({ pending: '0.1.17' });
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS + 5 * H); // 02:00 → 07:00, quiet hours
    expect(h.said).toEqual([]);
    h.env.quietHours = false; // 07:00: quiet hours over, but nobody at the computer
    await vi.advanceTimersByTimeAsync(H + 15 * 60_000);
    expect(h.said).toEqual([]);
    h.env.idle = 1; // 08:15: the mouse moves
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_POLL_MS);
    expect(h.said).toEqual([updatedLine('0.1.17')]);
    expect(h.env.pending).toBeNull();
    expect(h.b.shownAt).toBeGreaterThan(0);
    expect(h.logs).toEqual([
      '"Updated" bubble for 0.1.17 pending; shown once Quiet is over and you are at the computer',
      '"Updated" bubble waiting (quiet-hours)',
      '"Updated" bubble waiting (away)',
      '"Updated" bubble for 0.1.17 shown',
    ]);
  });

  it('shows only once: no repeat later in the day, and none after a relaunch', async () => {
    const h = harness({ pending: '0.1.17' });
    h.env.quietHours = false;
    h.env.idle = 0;
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS);
    await vi.advanceTimersByTimeAsync(10 * H);
    expect(h.said).toHaveLength(1);
    // relaunch: the cleared pending version means no bubble
    expect(updatedBubblePendingAtLaunch(h.env.pending, '0.1.17', '0.1.17', true)).toBeNull();
    const again = harness({ pending: null });
    again.b.start();
    await vi.advanceTimersByTimeAsync(10 * H);
    expect(again.said).toEqual([]);
  });

  it('manual Quiet held over the night: shows once Quiet ends and the user is active', async () => {
    const h = harness({ pending: '0.1.17' });
    h.env.quietHours = false;
    h.env.dnd = true;
    h.env.idle = 0;
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS + 9 * H);
    expect(h.said).toEqual([]);
    h.env.dnd = false;
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_POLL_MS);
    expect(h.said).toHaveLength(1);
  });

  it('a relaunch in the night keeps it pending; it still shows in the morning', async () => {
    const pending = updatedBubblePendingAtLaunch('0.1.17', '0.1.17', '0.1.17', true);
    const h = harness({ pending });
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS + 3 * H);
    h.env.quietHours = false;
    h.env.idle = 0;
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_POLL_MS);
    expect(h.said).toEqual([updatedLine('0.1.17')]);
  });

  it('dropped, never shown, when a newer version installed before the morning', async () => {
    const h = harness({ pending: '0.1.17', current: '0.1.18' });
    h.env.quietHours = false;
    h.env.idle = 0;
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS + H);
    expect(h.said).toEqual([]);
    expect(h.env.pending).toBeNull();
    expect(h.logs).toEqual(['"Updated" bubble for 0.1.17 dropped: 0.1.18 is running now']);
  });

  it('stops polling once shown or dropped (no timer left behind)', async () => {
    const h = harness({ pending: '0.1.17' });
    h.env.quietHours = false;
    h.env.idle = 0;
    h.b.start();
    await vi.advanceTimersByTimeAsync(UPDATED_BUBBLE_DELAY_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('updatedBubblePendingFor setting', () => {
  it('none by default, main-owned, a version or nothing', () => {
    expect(defaultSettings().updatedBubblePendingFor).toBeNull();
    expect(IPC_READONLY_KEYS).toContain('updatedBubblePendingFor');
    expect(pickIpcWritable({ updatedBubblePendingFor: '9.9.9' })).toEqual({});
    expect(sanitizeSettings({ updatedBubblePendingFor: '0.1.17' }).updatedBubblePendingFor).toBe('0.1.17');
    expect(sanitizeSettings({ updatedBubblePendingFor: '../x' }).updatedBubblePendingFor).toBeNull();
  });
});
