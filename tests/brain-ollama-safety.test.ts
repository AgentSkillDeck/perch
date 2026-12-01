/**
 * beta.2: "when the user has Ollama installed, the whole system hangs". Perch warmed Ollama on every provider scan
 * (keep_alive 30m, any model, even with Smart replies off) and fell back to the first pulled model, which could be a
 * 30-70B one. These tests pin the fix with a fake fetch: nothing but GET /api/tags while Smart replies is off, no
 * warm-up, no auto pick over the size cap, one request at a time, and a deadline on every request.
 */
import { describe, it, expect } from 'vitest';
import { Brain, LineCache, OLLAMA_BATCH_MIN_GAP_MS, OllamaProvider } from '../src/main/brain/index.js';
import type { BatchEnv, BrainProvider } from '../src/main/brain/index.js';
import { OLLAMA_KEEP_ALIVE, OLLAMA_MAX_AUTO_BYTES, pickOllamaModel } from '../src/main/brain/providers/ollama.js';
import { formatModelSize, providerUsable, type BrainSettings, type ProviderStatus } from '../src/shared/brain-types.js';

const GB = 1_000_000_000;
const REPLY = JSON.stringify({ say: 'hello there', action: 'wave', mood: 'happy', sound: null, crisis: false, emoji: [] });
const BATCH = JSON.stringify({
  lines: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet'].map((w, i) => ({ say: `${w} is my word number ${i + 1} today.`, action: 'wave', mood: 'silly' })),
});

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

/** A fake Ollama server. `models` is what /api/tags returns; `chat` answers POST /api/chat. */
function fakeOllama(models: { name: string; size?: number }[], chat: (body: Record<string, unknown>, signal?: AbortSignal) => Promise<string> = async () => REPLY) {
  const calls: Call[] = [];
  let active = 0;
  let maxActive = 0;
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url: u, method, body });
    if (u.endsWith('/api/tags')) return new Response(JSON.stringify({ models }));
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      const content = await chat(body ?? {}, init?.signal ?? undefined);
      return new Response(JSON.stringify({ message: { role: 'assistant', content } }));
    } finally {
      active--;
    }
  }) as typeof fetch;
  return {
    fetchFn,
    calls,
    posts: () => calls.filter((c) => c.method !== 'GET' || !c.url.endsWith('/api/tags')),
    get maxActive() {
      return maxActive;
    },
  };
}

/** A promise that never settles unless the signal aborts (like a model that is still loading). */
function hang(signal?: AbortSignal): Promise<string> {
  return new Promise<string>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
  });
}

function settings(over: Partial<BrainSettings> = {}): BrainSettings {
  return { smartReplies: true, brainProvider: 'auto', brainModels: {}, brainMaxPerHour: 30, kidMode: true, ...over };
}

function makeBrain(providers: BrainProvider[], over: Partial<BrainSettings> = {}) {
  let t = 1_700_000_000_000;
  const s = { current: settings(over) };
  const brain = new Brain({
    getSettings: () => s.current,
    providers,
    now: () => t,
    sleep: async () => undefined,
    warn: () => undefined,
    minGapMs: 0,
    lineCache: new LineCache({ rng: () => 0.3 }),
    rng: () => 0.3,
  });
  return { brain, s, tick: (ms: number) => (t += ms), now: () => t };
}

function claudeLike(): BrainProvider & { asks: number; detectOpts: unknown[] } {
  const p = {
    id: 'claude' as const,
    name: 'Claude',
    asks: 0,
    detectOpts: [] as unknown[],
    async detect(opts?: unknown): Promise<ProviderStatus> {
      p.detectOpts.push(opts);
      return { id: 'claude', name: 'Claude', available: true, detail: 'ok' };
    },
    async ask(_pr: unknown, opts: { kind?: string }): Promise<string> {
      p.asks++;
      return opts.kind === 'batch' ? BATCH : REPLY;
    },
  };
  return p;
}

function env(now: number, over: Partial<BatchEnv> = {}): BatchEnv {
  return { smartReplies: true, uptimeMs: 60 * 60_000, activity: 'away', systemIdleMs: 10 * 60_000, onBattery: false, powerProfile: 'normal', quietHours: false, dnd: false, species: 'cat', bodyMood: 'content', now, ...over };
}

const live = { species: 'cat', text: 'hello pet', event: 'message' as const };

describe('Smart replies off: Ollama only ever sees GET /api/tags', () => {
  it('rescan, chat and batch send nothing but /api/tags', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }, { name: 'llama3:70b', size: 40 * GB }]);
    const { brain, now } = makeBrain([new OllamaProvider(o.fetchFn)], { smartReplies: false });
    await brain.rescan();
    await brain.rescan();
    expect(await brain.askLive(live)).toBeNull();
    expect(await brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' })).toMatchObject({ skipped: 'off' });
    expect(await brain.maybeRunBatch(env(now(), { smartReplies: false }))).toMatchObject({ ran: false, reason: 'smart replies off' });
    expect(o.calls.length).toBe(2);
    expect(o.calls.every((c) => c.method === 'GET' && c.url.endsWith('/api/tags'))).toBe(true);
  });

  it('AI CLIs are only located, never started, by a scan while Smart replies is off', async () => {
    const c = claudeLike();
    const { brain, s } = makeBrain([c], { smartReplies: false });
    await brain.rescan();
    expect(c.detectOpts[0]).toEqual({ spawn: false });
    s.current = settings({ smartReplies: true });
    await brain.rescan();
    expect(c.detectOpts[1]).toEqual({ spawn: true });
    expect(c.asks).toBe(0);
  });

  it('concurrent rescans share one scan', async () => {
    const c = claudeLike();
    const { brain } = makeBrain([c]);
    await Promise.all([brain.rescan(), brain.rescan(), brain.ensureScanned()]);
    expect(c.detectOpts.length).toBe(1);
    await brain.ensureScanned();
    expect(c.detectOpts.length).toBe(1);
  });
});

describe('no warm-up', () => {
  it('detect with Smart replies on sends no /api/generate and no /api/chat', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }]);
    const p = new OllamaProvider(o.fetchFn);
    const { brain } = makeBrain([p], { brainProvider: 'ollama' });
    await brain.rescan();
    await new Promise((r) => setTimeout(r, 10)); // a fire-and-forget warm would have gone out by now
    expect(o.posts()).toEqual([]);
    expect('warm' in p).toBe(false);
  });

  it('the first chat is the first request, with keep_alive at most 5m', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }]);
    const { brain } = makeBrain([new OllamaProvider(o.fetchFn)], { brainProvider: 'ollama' });
    await brain.rescan();
    const r = await brain.askLive(live);
    expect(r?.provider).toBe('ollama');
    expect(o.posts().map((c) => c.url)).toEqual(['http://127.0.0.1:11434/api/chat']);
    expect(o.posts()[0].body?.keep_alive).toBe('5m');
    expect(OLLAMA_KEEP_ALIVE).toBe('5m');
  });
});

describe('only huge models pulled', () => {
  const huge = [
    { name: 'llama3:70b', size: 40 * GB },
    { name: 'qwen2.5:32b', size: 20 * GB },
  ];

  it('Ollama is available but needs a choice: no auto pick, never called', async () => {
    const o = fakeOllama(huge);
    const p = new OllamaProvider(o.fetchFn);
    const status = await p.detect();
    expect(status).toMatchObject({ available: true, autoModel: null, modelSizes: { 'llama3:70b': 40 * GB } });
    expect(providerUsable(status)).toBe(false);
    for (const brainProvider of ['auto', 'ollama']) {
      const { brain } = makeBrain([p], { brainProvider });
      await brain.rescan();
      expect(brain.pickProvider()).toBeNull();
      expect(brain.pickBatchProvider()).toBeNull();
      expect(await brain.askLive(live)).toMatchObject({ provider: 'fallback', fallback: true });
      expect(await brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' })).toMatchObject({ added: 0, unavailable: true });
    }
    expect(o.posts()).toEqual([]);
    await expect(p.ask({ system: 's', user: 'u' }, { timeoutMs: 100 })).rejects.toThrow(/no small ollama model/);
    expect(o.posts()).toEqual([]);
  });

  it('auto skips Ollama and uses the next provider', async () => {
    const o = fakeOllama(huge);
    const c = claudeLike();
    const { brain } = makeBrain([c, new OllamaProvider(o.fetchFn)]);
    await brain.rescan();
    expect(brain.pickProvider()?.id).toBe('claude');
  });

  it('an explicit choice of a big model is honoured (the Den warns)', async () => {
    const o = fakeOllama(huge);
    const p = new OllamaProvider(o.fetchFn);
    const { brain } = makeBrain([p], { brainProvider: 'ollama', brainModels: { ollama: 'qwen2.5:32b' } });
    const [status] = await brain.rescan();
    expect(providerUsable(status, 'qwen2.5:32b')).toBe(true);
    await brain.askLive(live);
    expect(o.posts().map((c) => c.body?.model)).toEqual(['qwen2.5:32b']);
  });

  it('an explicit model that is not pulled is not called', async () => {
    const o = fakeOllama(huge);
    const { brain } = makeBrain([new OllamaProvider(o.fetchFn)], { brainProvider: 'ollama', brainModels: { ollama: 'mistral' } });
    await brain.rescan();
    expect(brain.pickProvider()).toBeNull();
    await brain.askLive(live);
    expect(o.posts()).toEqual([]);
  });
});

describe('model size filter (pickOllamaModel)', () => {
  it('prefers the known-good list in order, at most 4 GB', () => {
    expect(pickOllamaModel([{ name: 'llama3:70b', size: 40 * GB }, { name: 'gemma2:2b', size: 1.6 * GB }, { name: 'qwen2.5:3b', size: 1.9 * GB }])).toBe('qwen2.5:3b');
    expect(pickOllamaModel([{ name: 'llama3.2:latest', size: 2 * GB }, { name: 'phi3:latest', size: 2.2 * GB }])).toBe('llama3.2:latest');
    expect(pickOllamaModel([{ name: 'phi3:latest', size: 2.2 * GB }])).toBe('phi3:latest');
  });

  it('never picks over the cap, even a known-good base name in a big variant', () => {
    expect(pickOllamaModel([{ name: 'qwen2.5:3b-instruct-fp16', size: 6.2 * GB }])).toBeNull();
    expect(pickOllamaModel([{ name: 'qwen2.5:latest', size: 4.7 * GB }])).toBeNull(); // qwen2.5 latest is the 7b
    expect(pickOllamaModel([{ name: 'gemma2:latest', size: 5.4 * GB }])).toBeNull();
    expect(pickOllamaModel([{ name: 'big', size: OLLAMA_MAX_AUTO_BYTES + 1 }])).toBeNull();
    expect(pickOllamaModel([{ name: 'edge', size: OLLAMA_MAX_AUTO_BYTES }])).toBe('edge');
  });

  it('other small chat models qualify by reported size (largest under the cap); embedding models never', () => {
    expect(pickOllamaModel([{ name: 'mistral:7b', size: 4.1 * GB }, { name: 'tinyllama', size: 0.6 * GB }, { name: 'granite3.1-dense:2b', size: 1.6 * GB }])).toBe('granite3.1-dense:2b');
    expect(pickOllamaModel([{ name: 'nomic-embed-text', size: 0.3 * GB }, { name: 'mxbai-embed-large', size: 0.7 * GB }])).toBeNull();
  });

  it('the Den copy says "under 4 GB"', () => {
    expect(formatModelSize(OLLAMA_MAX_AUTO_BYTES)).toBe('4 GB');
    expect(formatModelSize(1.94 * GB)).toBe('1.9 GB');
  });

  it('a missing size is accepted only for an exact known-good name', () => {
    expect(pickOllamaModel([{ name: 'qwen2.5:3b' }])).toBe('qwen2.5:3b');
    expect(pickOllamaModel([{ name: 'mystery-model' }])).toBeNull();
    expect(pickOllamaModel([])).toBeNull();
  });
});

describe('one Ollama request at a time', () => {
  it('concurrent asks are serialised', async () => {
    const releases: (() => void)[] = [];
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }], () => new Promise<string>((r) => releases.push(() => r(REPLY))));
    const p = new OllamaProvider(o.fetchFn);
    await p.detect();
    const a = p.ask({ system: 's', user: 'a' }, { timeoutMs: 5000 });
    const b = p.ask({ system: 's', user: 'b' }, { timeoutMs: 5000 });
    await new Promise((r) => setTimeout(r, 5));
    expect(o.posts().length).toBe(1);
    releases[0]();
    await a;
    await new Promise((r) => setTimeout(r, 5));
    expect(o.posts().length).toBe(2);
    releases[1]();
    await b;
    expect(o.maxActive).toBe(1);
  });

  it('a queued request whose deadline passes is never sent', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }], (_b, signal) => hang(signal));
    const p = new OllamaProvider(o.fetchFn);
    await p.detect();
    const first = p.ask({ system: 's', user: 'a' }, { timeoutMs: 120 });
    const second = p.ask({ system: 's', user: 'b' }, { timeoutMs: 40 });
    await expect(second).rejects.toThrow(/timed out/);
    await expect(first).rejects.toThrow(/timed out/);
    expect(o.posts().length).toBe(1);
    expect(p.pendingRequests).toBe(0);
  });

  it('a chat and a batch never hit Ollama at the same time: the chat stops the batch', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }], (body, signal) => ((body.options as { num_predict: number }).num_predict > 200 ? hang(signal) : Promise.resolve(REPLY)));
    const { brain } = makeBrain([new OllamaProvider(o.fetchFn)], { brainProvider: 'ollama' });
    await brain.rescan();
    const batch = brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' });
    await new Promise((r) => setTimeout(r, 5));
    const reply = await brain.askLive(live);
    expect(reply?.provider).toBe('ollama');
    expect(await batch).toMatchObject({ skipped: 'interrupted by chat' });
    expect(o.maxActive).toBe(1);
  });
});

describe('timeouts', () => {
  it('a request that never answers is aborted at its deadline', async () => {
    let aborted = false;
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }], (_b, signal) => {
      signal?.addEventListener('abort', () => (aborted = true));
      return hang(signal);
    });
    const p = new OllamaProvider(o.fetchFn);
    await p.detect();
    const t0 = Date.now();
    await expect(p.ask({ system: 's', user: 'u' }, { timeoutMs: 50 })).rejects.toThrow(/timed out after 50 ms/);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(aborted).toBe(true);
  });

  it('detect gives up when /api/tags hangs', async () => {
    const p = new OllamaProvider(((_u: unknown, init?: RequestInit) => hang(init?.signal ?? undefined)) as unknown as typeof fetch);
    const s = await p.detect();
    expect(s).toMatchObject({ available: false, detail: 'not running' });
  }, 5000);
});

describe('Claude chosen, Ollama installed', () => {
  it('neither lane ever POSTs to Ollama', async () => {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }]);
    const c = claudeLike();
    const { brain, now } = makeBrain([c, new OllamaProvider(o.fetchFn)], { brainProvider: 'claude' });
    await brain.rescan();
    expect((await brain.askLive(live))?.provider).toBe('claude');
    expect(await brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' })).toMatchObject({ provider: 'claude' });
    const res = await brain.maybeRunBatch(env(now() + 60 * 60_000));
    expect(res.ran).toBe(true);
    expect(o.posts()).toEqual([]);
    expect(c.asks).toBe(3);
  });
});

describe('Ollama batch refill gating', () => {
  async function ollamaBrain() {
    const o = fakeOllama([{ name: 'qwen2.5:3b', size: 1.9 * GB }], async (body) => ((body.options as { num_predict: number }).num_predict > 200 ? BATCH : REPLY));
    const b = makeBrain([new OllamaProvider(o.fetchFn)], { brainProvider: 'ollama' });
    await b.brain.rescan();
    return { ...b, o };
  }

  it('skips on battery, unknown power, Low Power Mode, and while the user is active', async () => {
    const { brain, now, o } = await ollamaBrain();
    expect(brain.batchBlocker(env(now(), { onBattery: true }))).toBe('on battery');
    expect(brain.batchBlocker(env(now(), { onBattery: null }))).toBe('ollama: not on AC power');
    expect(brain.batchBlocker(env(now(), { powerProfile: 'low' }))).toBe('low power');
    expect(brain.batchBlocker(env(now(), { powerProfile: 'battery' }))).toBe('on battery');
    expect(brain.batchBlocker(env(now(), { activity: 'active' }))).toBe('user active');
    expect(brain.batchBlocker(env(now()))).toBeNull();
    expect(o.posts()).toEqual([]);
  });

  it('runs at most once per OLLAMA_BATCH_MIN_GAP_MS', async () => {
    const { brain, now, tick, o } = await ollamaBrain();
    expect((await brain.maybeRunBatch(env(now()))).ran).toBe(true);
    expect(o.posts().length).toBe(1);
    tick(60 * 60_000);
    expect(await brain.maybeRunBatch(env(now()))).toMatchObject({ ran: false, reason: 'ollama: min gap' });
    tick(OLLAMA_BATCH_MIN_GAP_MS);
    expect((await brain.maybeRunBatch(env(now()))).ran).toBe(true);
    expect(o.posts().length).toBe(2);
    expect(o.maxActive).toBe(1);
  });
});
