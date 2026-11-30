import { describe, it, expect, vi } from 'vitest';
import { Brain, ClaudeProvider, CodexProvider, GeminiProvider, OllamaProvider, LocalProvider, LineCache } from '../src/main/brain/index.js';
import type { BrainProvider } from '../src/main/brain/index.js';
import { ollamaChatBody } from '../src/main/brain/providers/ollama.js';
import type { BrainContext, BrainSettings, ProviderId, ProviderStatus } from '../src/shared/brain-types.js';

const prompt = { system: 'SYS', user: 'USER' };
const schema = { type: 'object', properties: { say: { type: 'string' } }, required: ['say'] };

describe('buildArgs snapshots', () => {
  it('claude', () => {
    const p = new ClaudeProvider(async () => '/opt/homebrew/bin/claude');
    expect(p.buildArgs(prompt, undefined, schema)).toEqual({
      cmd: 'claude',
      args: [
        '-p',
        'USER',
        '--output-format',
        'json',
        '--model',
        'haiku',
        '--tools',
        '',
        '--setting-sources',
        '',
        '--disable-slash-commands',
        '--strict-mcp-config',
        '--json-schema',
        JSON.stringify(schema),
        '--system-prompt',
        'SYS',
        '--no-session-persistence',
      ],
    });
    expect(p.buildArgs(prompt, 'sonnet').args).toEqual([
      '-p',
      'USER',
      '--output-format',
      'json',
      '--model',
      'sonnet',
      '--tools',
      '',
      '--setting-sources',
      '',
      '--disable-slash-commands',
      '--strict-mcp-config',
      '--system-prompt',
      'SYS',
      '--no-session-persistence',
    ]);
    expect(p.buildArgs(prompt).args).not.toContain('--bare');
  });

  it('codex', () => {
    const p = new CodexProvider(async () => '/opt/homebrew/bin/codex');
    expect(p.buildArgs(prompt, 'gpt-5-mini', schema)).toEqual({
      cmd: 'codex',
      args: [
        'exec',
        '--output-schema',
        'reply-schema.json',
        '-s',
        'read-only',
        '--ephemeral',
        '--ignore-user-config',
        '--skip-git-repo-check',
        '-c',
        'model_reasoning_effort="low"',
        '-o',
        'last-message.txt',
        '-m',
        'gpt-5-mini',
        'SYS\n\nUSER',
      ],
    });
    const noModel = p.buildArgs(prompt).args;
    expect(noModel).not.toContain('-m');
    expect(noModel).not.toContain('--output-schema');
    expect(noModel).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('codex strict schema: every property required, optional ones nullable, arrays recursed', async () => {
    const { toStrictSchema } = await import('../src/main/brain/providers/codex.js');
    const strict = toStrictSchema({
      type: 'object',
      properties: {
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: { say: { type: 'string' }, sound: { type: 'string', enum: ['purr'] } },
            required: ['say'],
          },
        },
      },
      required: ['lines'],
    });
    const item = (strict.properties as { lines: { items: Record<string, unknown> } }).lines.items;
    expect(item.required).toEqual(['say', 'sound']);
    expect(item.additionalProperties).toBe(false);
    expect((item.properties as Record<string, { type: unknown }>).sound.type).toEqual(['string', 'null']);
    expect((item.properties as Record<string, { type: unknown }>).say.type).toBe('string');
    expect(strict.required).toEqual(['lines']);
  });

  it('gemini', () => {
    const p = new GeminiProvider(async () => '/usr/local/bin/gemini');
    expect(p.buildArgs(prompt, 'flash')).toEqual({
      cmd: 'gemini',
      args: ['-p', 'SYS\n\nUSER', '-m', 'flash', '-o', 'json', '--approval-mode', 'plan'],
    });
    expect(p.buildArgs(prompt).args).toContain('flash-lite');
  });

  it('ollama body', () => {
    expect(ollamaChatBody(prompt, 'llama3.2')).toEqual({
      model: 'llama3.2',
      messages: [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'USER' },
      ],
      format: 'json',
      stream: false,
      options: { num_predict: 120 },
    });
  });

  it('ollama detect lists models and ask posts to /api/chat', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }, { name: 'qwen2.5:3b' }] }));
      return new Response(JSON.stringify({ message: { role: 'assistant', content: '{"say":"hi","action":"none","mood":"happy"}' } }));
    }) as typeof fetch;
    const p = new OllamaProvider(fetchFn);
    const s = await p.detect();
    expect(s.available).toBe(true);
    expect(s.models).toEqual(['llama3.2', 'qwen2.5:3b']);
    const raw = await p.ask(prompt, { timeoutMs: 1000 });
    expect(raw).toContain('"say":"hi"');
    expect(calls[1].url).toBe('http://127.0.0.1:11434/api/chat');
    expect(JSON.parse(String(calls[1].init?.body)).model).toBe('llama3.2');
  });

  it('ollama detect is unavailable when the server is down', async () => {
    const p = new OllamaProvider((async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch);
    expect(await p.detect()).toMatchObject({ id: 'ollama', available: false, detail: 'not running' });
  });

  it('local is always available and ask throws', async () => {
    const p = new LocalProvider();
    expect((await p.detect()).available).toBe(true);
    await expect(p.ask()).rejects.toThrow();
  });
});

// ---- Brain ----

function fakeProvider(id: ProviderId, available: boolean, ask?: () => Promise<string>): BrainProvider & { askCalls: number } {
  const p = {
    id,
    name: id,
    askCalls: 0,
    async detect(): Promise<ProviderStatus> {
      return { id, name: id, available, detail: available ? 'ok' : 'not found' };
    },
    async ask(): Promise<string> {
      p.askCalls++;
      if (ask) return ask();
      return '{"say":"hello from ' + id + '","action":"wave","mood":"happy"}';
    },
  };
  return p;
}

function settings(over: Partial<BrainSettings> = {}): BrainSettings {
  return { smartReplies: true, brainProvider: 'auto', brainModels: {}, brainMaxPerHour: 30, ...over };
}

const ctx: BrainContext = {
  petName: 'Mochi',
  species: 'cat',
  personality: 'playful',
  allowedActions: ['wave', 'none'],
  allowedSounds: [],
  event: 'tap',
  timeOfDay: 'morning',
  history: [],
};

function makeBrain(providers: BrainProvider[], over: Partial<BrainSettings> = {}, extra: Partial<ConstructorParameters<typeof Brain>[0]> = {}) {
  let t = 0;
  const brain = new Brain({
    getSettings: () => settings(over),
    providers,
    now: () => t,
    sleep: async () => undefined,
    warn: () => undefined,
    minGapMs: 0,
    lineCache: new LineCache(),
    ...extra,
  });
  return { brain, tick: (ms: number) => (t += ms) };
}

describe('Brain.pickProvider', () => {
  it('auto picks the first available in order claude, codex, gemini, ollama, local', async () => {
    const { brain } = makeBrain([
      fakeProvider('local', true),
      fakeProvider('ollama', true),
      fakeProvider('gemini', false),
      fakeProvider('codex', true),
      fakeProvider('claude', false),
    ]);
    expect(brain.pickProvider()).toBeNull(); // nothing scanned yet
    await brain.rescan();
    expect(brain.pickProvider()?.id).toBe('codex');
  });

  it('auto falls back to local when nothing else is available', async () => {
    const { brain } = makeBrain([fakeProvider('claude', false), fakeProvider('codex', false), fakeProvider('local', true)]);
    await brain.rescan();
    expect(brain.pickProvider()?.id).toBe('local');
    expect(await brain.ask(ctx)).toBeNull();
  });

  it('explicit choice only if available', async () => {
    const { brain } = makeBrain([fakeProvider('claude', true), fakeProvider('codex', false), fakeProvider('local', true)], { brainProvider: 'codex' });
    await brain.rescan();
    expect(brain.pickProvider()).toBeNull();
    const { brain: b2 } = makeBrain([fakeProvider('claude', true), fakeProvider('codex', true)], { brainProvider: 'codex' });
    await b2.rescan();
    expect(b2.pickProvider()?.id).toBe('codex');
  });

  it('statuses() returns the last scan', async () => {
    const { brain } = makeBrain([fakeProvider('claude', true)]);
    expect(brain.statuses()).toEqual([]);
    await brain.rescan();
    expect(brain.statuses()).toEqual([{ id: 'claude', name: 'claude', available: true, detail: 'ok' }]);
  });
});

describe('Brain.ask', () => {
  it('returns a parsed reply with provider and latency', async () => {
    const { brain, tick } = makeBrain([fakeProvider('claude', true, async () => (tick(123), '{"say":"yo","action":"wave","mood":"proud"}'))]);
    await brain.rescan();
    expect(await brain.ask(ctx)).toEqual({ say: 'yo', action: 'wave', mood: 'proud', provider: 'claude', latencyMs: 123 });
  });

  it('passes the model override for the picked provider', async () => {
    let seenModel: string | undefined;
    const p = fakeProvider('claude', true);
    p.ask = async (_prompt, opts) => {
      seenModel = opts.model;
      return '{"say":"m","action":"none","mood":"calm"}';
    };
    const { brain } = makeBrain([p], { brainModels: { claude: 'sonnet' } });
    await brain.rescan();
    await brain.ask(ctx);
    expect(seenModel).toBe('sonnet');
  });

  it('returns null when the provider throws (fallback chain)', async () => {
    const warn = vi.fn();
    const { brain } = makeBrain([fakeProvider('claude', true, async () => Promise.reject(new Error('boom')))], {}, { warn });
    await brain.rescan();
    expect(await brain.ask(ctx)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('boom');
  });

  it('returns null for unparseable output', async () => {
    const { brain } = makeBrain([fakeProvider('claude', true, async () => 'I refuse to speak JSON')]);
    await brain.rescan();
    expect(await brain.ask(ctx)).toBeNull();
  });

  it('returns null when smartReplies is off and does not call the provider', async () => {
    const p = fakeProvider('claude', true);
    const { brain } = makeBrain([p], { smartReplies: false });
    await brain.rescan();
    expect(await brain.ask(ctx)).toBeNull();
    expect(p.askCalls).toBe(0);
  });

  it('busy guard: a second concurrent ask returns null', async () => {
    let release!: (v: string) => void;
    const p = fakeProvider('claude', true, () => new Promise<string>((r) => (release = r)));
    const { brain } = makeBrain([p]);
    await brain.rescan();
    const first = brain.ask(ctx);
    expect(brain.busy).toBe(true);
    expect(await brain.ask(ctx)).toBeNull();
    release('{"say":"done","action":"none","mood":"happy"}');
    expect((await first)?.say).toBe('done');
    expect(brain.busy).toBe(false);
    expect(p.askCalls).toBe(1);
  });

  it('honours min gap and hourly cap', async () => {
    const p = fakeProvider('claude', true);
    const { brain, tick } = makeBrain([p], { brainMaxPerHour: 2 }, { minGapMs: 5000 });
    await brain.rescan();
    expect(await brain.ask(ctx)).not.toBeNull();
    expect(await brain.ask(ctx)).toBeNull(); // min gap
    tick(5000);
    expect(await brain.ask(ctx)).not.toBeNull();
    tick(5000);
    expect(await brain.ask(ctx)).toBeNull(); // hourly cap
    expect(p.askCalls).toBe(2);
  });

  it('fake mode returns a canned reply without calling any provider', async () => {
    const p = fakeProvider('claude', true, async () => Promise.reject(new Error('must not be called')));
    const { brain } = makeBrain([p], { smartReplies: false }, { fake: true });
    const r = await brain.ask({ ...ctx, event: 'bonk' });
    expect(r).toMatchObject({ provider: 'fake', action: 'wave', mood: 'silly' });
    expect(r?.say).toContain('Ow');
    expect(p.askCalls).toBe(0);
  });
});

describe('Brain.quickLine / refill', () => {
  it('quickLine serves seeds synchronously before any refill', () => {
    const { brain } = makeBrain([]);
    const line = brain.quickLine('cat', 'tap');
    expect(line).not.toBeNull();
    expect(typeof line?.say).toBe('string');
    expect(brain.needsRefill('cat', 'tap')).toBe(true);
  });

  it('refill asks the provider for a batch and fills the bucket', async () => {
    const batch = JSON.stringify({ lines: Array.from({ length: 10 }, (_, i) => ({ say: `line ${i}`, action: 'wave', mood: 'happy' })) });
    let seen: { user: string; schema?: Record<string, unknown> } | undefined;
    const p = fakeProvider('claude', true);
    p.ask = async (pr, opts) => {
      seen = { user: pr.user, schema: opts.schema };
      return batch;
    };
    const { brain } = makeBrain([p]);
    await brain.rescan();
    expect(await brain.refill(ctx, 'cat')).toBe(10);
    expect(seen?.user).toContain('Write 10 different replies');
    expect(seen?.schema).toHaveProperty('properties.lines');
    expect(brain.needsRefill('cat', 'tap')).toBe(false);
    expect(brain.quickLine('cat', 'tap')?.say).toMatch(/^line \d$/);
    expect(brain.cache.count('cat', 'tap')).toBe(9);
  });

  it('refill unwraps a Claude envelope and returns 0 on failure', async () => {
    const env = JSON.stringify({ result: JSON.stringify({ lines: [{ say: 'a', action: 'wave', mood: 'happy' }] }) });
    const { brain } = makeBrain([fakeProvider('codex', true, async () => env)]);
    await brain.rescan();
    expect(await brain.refill(ctx, 'cat')).toBe(1);
    const { brain: b2 } = makeBrain([fakeProvider('codex', true, async () => Promise.reject(new Error('nope')))]);
    await b2.rescan();
    expect(await b2.refill(ctx, 'cat')).toBe(0);
  });

  it('fake refill fills the bucket without a provider', async () => {
    const p = fakeProvider('claude', true, async () => Promise.reject(new Error('must not be called')));
    const { brain } = makeBrain([p], {}, { fake: true });
    expect(await brain.refill(ctx, 'cat', 5)).toBe(5);
    expect(p.askCalls).toBe(0);
  });
});
