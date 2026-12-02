/** Throw and landing sounds were late: the first play of a clip waited for a fetch and decode. preload() does it early. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipPlayer } from '../src/renderer/voice/clips';

const manifest = {
  duck: { quack: { files: ['duck/quack.m4a'], durationMs: 300, loop: false } },
  land: { thump: { files: ['land/thump.m4a'], durationMs: 200, loop: false } },
  cat: { meow2: { files: ['cat/meow2.m4a'], durationMs: 900, loop: false } },
};

afterEach(() => vi.unstubAllGlobals());

describe('ClipPlayer.preload', () => {
  it('decodes each clip of the named groups once, and nothing else', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      fetched.push(String(u));
      if (String(u).endsWith('manifest.json')) return { ok: true, json: async () => manifest };
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    }));
    vi.stubGlobal('document', { createElement: () => ({ canPlayType: () => 'probably' }) });
    const decode = vi.fn(async () => ({ duration: 0.3 }));
    const p = new ClipPlayer(() => ({ decodeAudioData: decode }) as unknown as AudioContext);
    await p.load();
    p.preload(['duck', 'land', 'nope']);
    p.preload(['duck', 'land']);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(decode).toHaveBeenCalledTimes(2);
    expect(fetched.some((u) => u.includes('cat/'))).toBe(false);
  });
});
