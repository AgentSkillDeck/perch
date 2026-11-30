/** perf REPORT fix 8: the shared AudioContext is closed 30 s after the last sound, never under a playing clip. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeAudioSources, AUDIO_IDLE_CLOSE_MS, Sfx, trackSource } from '../src/renderer/voice/sfx.js';
import { ClipPlayer } from '../src/renderer/voice/clips.js';

class FakeSource extends EventTarget {
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  detune = { value: 0 };
  connect<T>(n: T): T {
    return n;
  }
  start(): void {}
  stop(): void {
    this.end();
  }
  end(): void {
    this.dispatchEvent(new Event('ended'));
    this.onended?.();
  }
}
class FakeParam {
  value = 1;
  setValueAtTime(): void {}
  exponentialRampToValueAtTime(): void {}
}
class FakeGain {
  gain = new FakeParam();
  connect<T>(n: T): T {
    return n;
  }
  disconnect(): void {}
}
const created: FakeCtx[] = [];
class FakeCtx {
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 0;
  sampleRate = 48000;
  destination = {};
  sources: FakeSource[] = [];
  constructor() {
    created.push(this);
  }
  async close(): Promise<void> {
    this.state = 'closed';
  }
  async resume(): Promise<void> {}
  createGain(): FakeGain {
    return new FakeGain();
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  async decodeAudioData(): Promise<{ duration: number }> {
    return { duration: 1 };
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  created.length = 0;
  vi.stubGlobal('AudioContext', FakeCtx);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('shared AudioContext idle close', () => {
  it('closes 30 s after the last use and is recreated on the next sound', () => {
    const sfx = new Sfx();
    const a = sfx.context as unknown as FakeCtx;
    expect(a).toBeInstanceOf(FakeCtx);
    vi.advanceTimersByTime(AUDIO_IDLE_CLOSE_MS - 1);
    expect(a.state).toBe('running');
    sfx.context; // another use pushes the close back
    vi.advanceTimersByTime(AUDIO_IDLE_CLOSE_MS - 1);
    expect(a.state).toBe('running');
    vi.advanceTimersByTime(1);
    expect(a.state).toBe('closed');
    const b = sfx.context as unknown as FakeCtx;
    expect(b).not.toBe(a);
    expect(b.state).toBe('running');
    expect(created).toHaveLength(2);
    sfx.dispose();
  });

  it('never closes while a tracked source (a purr loop) is playing; closes 30 s after it ends', () => {
    const sfx = new Sfx();
    const ctx = sfx.context as unknown as FakeCtx;
    const loop = ctx.createBufferSource();
    trackSource(loop as unknown as AudioScheduledSourceNode);
    expect(activeAudioSources()).toBe(1);
    vi.advanceTimersByTime(5 * 60_000);
    expect(ctx.state).toBe('running');
    loop.stop();
    loop.end(); // a second 'ended' must not double-count
    expect(activeAudioSources()).toBe(0);
    vi.advanceTimersByTime(AUDIO_IDLE_CLOSE_MS);
    expect(ctx.state).toBe('closed');
    sfx.dispose();
  });

  it('ClipPlayer tracks every clip it starts and reuses decoded buffers across a context close', async () => {
    const sfx = new Sfx();
    const fetches: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetches.push(url);
      if (url.endsWith('manifest.json')) return { ok: true, json: async () => ({ cat: { purr: { files: ['cat/purr.ogg'], durationMs: 3400, loop: true } } }) };
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    });
    vi.stubGlobal('document', { createElement: () => ({ canPlayType: () => 'probably' }) });
    const clips = new ClipPlayer(() => sfx.context!);
    await clips.load();
    expect(clips.play('cat/purr', { loop: true })).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(activeAudioSources()).toBe(1);
    const first = created[0];
    vi.advanceTimersByTime(2 * 60_000);
    expect(first.state).toBe('running'); // the loop holds it open
    clips.stop('cat/purr');
    expect(activeAudioSources()).toBe(0);
    vi.advanceTimersByTime(AUDIO_IDLE_CLOSE_MS);
    expect(first.state).toBe('closed');
    clips.play('cat/purr', { loop: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(created).toHaveLength(2);
    expect(created[1].sources).toHaveLength(1);
    expect(fetches.filter((u) => u.endsWith('.ogg'))).toHaveLength(1); // decoded once, played in both contexts
    created[1].sources[0].end();
    sfx.dispose();
  });
});
