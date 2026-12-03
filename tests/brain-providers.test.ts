import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { Brain, ClaudeProvider, CodexProvider, GeminiProvider, OllamaProvider, LocalProvider, LineCache, BATCH_PER_DAY, BATCH_MIN_GAP_MS } from '../src/main/brain/index.js';
import type { BrainProvider, BatchEnv } from '../src/main/brain/index.js';
import { claudeArgs } from '../src/main/brain/providers/claude.js';
import { codexArgs, pickCodexModel } from '../src/main/brain/providers/codex.js';
import { geminiArgs } from '../src/main/brain/providers/gemini.js';
import { ollamaChatBody } from '../src/main/brain/providers/ollama.js';
import { runCli, CLI_STDIO } from '../src/main/brain/cli.js';
import type { BrainSettings, ProviderId, ProviderStatus } from '../src/shared/brain-types.js';
import { replySchema, schemaForCli } from '../src/shared/brain-schema.js';
import { requireSpecies } from '../src/shared/species/index.js';
import { selectHelplines } from '../src/main/brain/helplines.js';

const prompt = { system: 'SYS', user: 'USER' };
const cat = requireSpecies('cat');
const schema = replySchema(cat);

// ---- §7.1 claude ----
describe('claudeArgs', () => {
  it('matches BRAIN_CALLS §1 exactly, strips $schema, never --bare', () => {
    const args = claudeArgs(prompt, undefined, schema);
    expect(args).toEqual([
      '-p',
      'USER',
      '--model',
      'haiku',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(schemaForCli(schema)),
      '--system-prompt',
      'SYS',
      '--tools',
      '',
      '--setting-sources',
      '',
      '--disable-slash-commands',
      '--strict-mcp-config',
      '--no-session-persistence',
    ]);
    const parsed = JSON.parse(args[args.indexOf('--json-schema') + 1]);
    expect(parsed).not.toHaveProperty('$schema');
    expect(parsed).not.toHaveProperty('$id');
    expect(args).not.toContain('--bare');
    expect(args).not.toContain('--max-turns');
    expect(claudeArgs(prompt, 'sonnet', schema)).toContain('sonnet');
    const p = new ClaudeProvider(async () => '/opt/homebrew/bin/claude');
    expect(p.buildArgs(prompt, undefined, schema).cmd).toBe('claude');
  });
});

// ---- §7.2 codex ----
describe('codexArgs', () => {
  it('matches BRAIN_CALLS §2 exactly with effort low', () => {
    const args = codexArgs(prompt, '/tmp/x', 'gpt-6-luna', 'low');
    expect(args).toEqual([
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '-s',
      'read-only',
      '--color',
      'never',
      '-C',
      '/tmp/x',
      '-c',
      'model_reasoning_effort="low"',
      '--output-schema',
      join('/tmp/x', 'schema.json'),
      '-o',
      join('/tmp/x', 'last-message.json'),
      '-m',
      'gpt-6-luna',
      'SYS\n\nUSER\n\nDo not run any commands. Reply with the JSON object only.',
    ]);
    const noModel = codexArgs(prompt, '/tmp/x', undefined, undefined);
    expect(noModel).not.toContain('-m');
    expect(noModel).not.toContain('-c');
    expect(noModel).toContain('--output-schema');
    expect(noModel).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(new CodexProvider(async () => '/x/codex').buildArgs(prompt, 'm').args).toContain('model_reasoning_effort="low"');
  });
});

// ---- §7.3 pickCodexModel ----
describe('pickCodexModel', () => {
  const slugs = ['gpt-6-astra', 'gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.5-mini', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3'];
  const fixture = JSON.stringify({ models: slugs.map((slug) => ({ slug, supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max'] })) });

  it('returns gpt-6-luna / low with the 8-slug fixture', async () => {
    const readFile = vi.fn(async () => fixture);
    expect(await pickCodexModel({ codexHome: '/home/.codex', readFile })).toEqual({ model: 'gpt-6-luna', effort: 'low' });
    expect(readFile).toHaveBeenCalledWith(join('/home/.codex', 'models_cache.json'));
  });

  it('returns { model: undefined, effort: low } when the file is missing', async () => {
    expect(await pickCodexModel({ codexHome: '/nope', readFile: async () => Promise.reject(new Error('ENOENT')) })).toEqual({ model: undefined, effort: 'low' });
  });

  it('honours the settings model, falls back to mini/luna, and picks minimal only when supported', async () => {
    expect((await pickCodexModel({ settingsModel: 'gpt-5.5', readFile: async () => fixture })).model).toBe('gpt-5.5');
    const noLuna = JSON.stringify({ models: [{ slug: 'gpt-6-astra', supported_reasoning_levels: ['low'] }, { slug: 'gpt-5.5-mini', supported_reasoning_levels: [{ effort: 'minimal' }, { effort: 'low' }] }] });
    expect(await pickCodexModel({ readFile: async () => noLuna })).toEqual({ model: 'gpt-5.5-mini', effort: 'minimal' });
    const none = JSON.stringify({ models: [{ slug: 'gpt-6-astra', supported_reasoning_levels: ['low'] }] });
    expect(await pickCodexModel({ readFile: async () => none })).toEqual({ model: undefined, effort: 'low' });
  });
});

// ---- gemini / ollama bodies ----
describe('gemini and ollama', () => {
  it('gemini args per §3', () => {
    expect(geminiArgs(prompt, 'flash')).toEqual(['-p', 'SYS\n\nUSER\n\nReturn only the JSON object, no code fences.', '-m', 'flash', '-o', 'json', '--approval-mode', 'plan']);
    expect(new GeminiProvider(async () => '/x/gemini').buildArgs(prompt).args).toContain('flash-lite');
  });

  it('ollama body per §4: schema as format, think false, keep_alive, options, few-shots as turns', () => {
    const body = ollamaChatBody(prompt, 'qwen2.5:3b', { schema, kind: 'live', fewShot: { system: 'SYS-NO-EX', messages: [{ role: 'user', content: 'ex-u' }, { role: 'assistant', content: '{}' }] } });
    expect(body).toMatchObject({ model: 'qwen2.5:3b', stream: false, think: false, keep_alive: '5m', options: { temperature: 0.9, top_p: 0.95, repeat_penalty: 1.15, num_predict: 120, num_ctx: 2048 } });
    expect(body.format).toEqual(schemaForCli(schema));
    expect(body.messages).toEqual([
      { role: 'system', content: 'SYS-NO-EX' },
      { role: 'user', content: 'ex-u' },
      { role: 'assistant', content: '{}' },
      { role: 'user', content: 'USER' },
    ]);
    const batch = ollamaChatBody(prompt, 'm', { schema, kind: 'batch' });
    expect(batch.options).toEqual({ temperature: 1.0, top_p: 0.95, repeat_penalty: 1.15, num_predict: 1400, num_ctx: 4096 });
    expect(batch.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'USER' },
    ]);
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
    const raw = await p.ask(prompt, { timeoutMs: 1000, schema });
    expect(raw).toContain('"say":"hi"');
    expect(calls[1].url).toBe('http://127.0.0.1:11434/api/chat');
    expect(JSON.parse(String(calls[1].init?.body)).model).toBe('qwen2.5:3b'); // default model preferred when pulled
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

// ---- §7.7 runCli stdin ----
describe('runCli', () => {
  it('spawns with stdio[0] === "ignore", no shell, and an empty temp cwd', async () => {
    const spawnFn = vi.fn((_cmd: string, _args: string[], _opts: Record<string, unknown>) => {
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => void };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => undefined;
      setTimeout(() => {
        child.stdout.emit('data', Buffer.from('ok'));
        child.emit('close', 0);
      }, 0);
      return child;
    });
    const r = await runCli('/bin/echo', ['x'], { timeoutMs: 1000, spawn: spawnFn as unknown as typeof import('node:child_process').spawn });
    expect(r.stdout).toBe('ok');
    const opts = spawnFn.mock.calls[0][2] as { stdio: string[]; shell: boolean; cwd: string };
    expect(opts.stdio[0]).toBe('ignore');
    expect(opts.shell).toBe(false);
    expect(opts.cwd).toContain('perch-brain-');
    expect(CLI_STDIO[0]).toBe('ignore');
  });
});

// ---- helplines ----
describe('selectHelplines', () => {
  it('renders only verified entries plus the default', () => {
    const data = {
      reviewedBy: null,
      reviewedAt: null,
      default: { name: 'Find A Helpline', url: 'https://findahelpline.com/', verified: true },
      regions: { US: [{ name: '988', call: '988', verified: true }, { name: 'nope', call: '1', verified: false }] },
    };
    expect(selectHelplines(data, 'us')).toEqual({ region: 'US', lines: [{ name: '988', call: '988', verified: true }], fallback: data.default, reviewed: false });
    expect(selectHelplines(data, 'GB').lines).toEqual([]);
    expect(selectHelplines(null, 'US')).toMatchObject({ lines: [], fallback: null });
  });
});

// ---- Brain ----

type FakeProvider = BrainProvider & { askCalls: number; batchCalls: number; liveCalls: number };

function fakeProvider(id: ProviderId, available: boolean, ask?: (user: string, kind?: string) => Promise<string>): FakeProvider {
  const p: FakeProvider = {
    id,
    name: id,
    askCalls: 0,
    batchCalls: 0,
    liveCalls: 0,
    async detect(): Promise<ProviderStatus> {
      return { id, name: id, available, detail: available ? 'ok' : 'not found' };
    },
    async ask(pr, opts): Promise<string> {
      p.askCalls++;
      if (opts.kind === 'batch') p.batchCalls++;
      else p.liveCalls++;
      if (ask) return ask(pr.user, opts.kind);
      return JSON.stringify({ say: 'hello from ' + id, action: 'wave', mood: 'happy', sound: null, crisis: false });
    },
  };
  return p;
}

const BATCH_OK = JSON.stringify({
  lines: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet'].map((w, i) => ({ say: `${w} is my word number ${i + 1} today.`, action: 'wave', mood: 'silly' })),
});

function settings(over: Partial<BrainSettings> = {}): BrainSettings {
  return { smartReplies: true, brainProvider: 'auto', brainModels: {}, brainMaxPerHour: 30, kidMode: true, ...over };
}

function makeBrain(providers: BrainProvider[], over: Partial<BrainSettings> = {}, extra: Partial<ConstructorParameters<typeof Brain>[0]> = {}) {
  let t = 1_700_000_000_000;
  const files = new Map<string, string>();
  const brain = new Brain({
    getSettings: () => settings(over),
    providers,
    now: () => t,
    sleep: async () => undefined,
    warn: () => undefined,
    minGapMs: 0,
    lineCache: new LineCache({ rng: () => 0.3 }),
    rng: () => 0.3,
    readFile: async (f) => {
      const v = files.get(f);
      if (v === undefined) throw new Error('ENOENT');
      return v;
    },
    writeFile: async (f, text) => void files.set(f, text),
    ...extra,
  });
  return { brain, tick: (ms: number) => (t += ms), now: () => t, files };
}

const live = { species: 'cat', text: 'finally fixed the bug!!', event: 'message' as const };

describe('Brain.pickProvider', () => {
  it('auto picks the first available in order claude, codex, gemini, ollama, local', async () => {
    const { brain } = makeBrain([fakeProvider('local', true), fakeProvider('ollama', true), fakeProvider('gemini', false), fakeProvider('codex', true), fakeProvider('claude', false)]);
    expect(brain.pickProvider()).toBeNull();
    await brain.rescan();
    expect(brain.pickProvider()?.id).toBe('codex');
    expect(brain.pickBatchProvider()?.id).toBe('codex'); // batch uses the chat provider, never ollama just because it is reachable
  });

  it('explicit choice only if available; local yields a fallback line, never a model call', async () => {
    const { brain } = makeBrain([fakeProvider('claude', true), fakeProvider('codex', false), fakeProvider('local', true)], { brainProvider: 'codex' });
    await brain.rescan();
    expect(brain.pickProvider()).toBeNull();
    const { brain: b2 } = makeBrain([fakeProvider('claude', false), fakeProvider('local', true)]);
    await b2.rescan();
    const r = await b2.askLive(live);
    expect(r).toMatchObject({ provider: 'fallback', fallback: true, crisis: false });
  });

  it('statuses() returns the last scan with p50 latency after calls', async () => {
    const { brain, tick } = makeBrain([fakeProvider('claude', true, async () => (tick(123), JSON.stringify({ say: 'yo', action: 'wave', mood: 'proud', sound: null, crisis: false })))]);
    expect(brain.statuses()).toEqual([]);
    await brain.rescan();
    expect(brain.statuses()).toEqual([{ id: 'claude', name: 'claude', available: true, detail: 'ok' }]);
    await brain.askLive(live);
    expect(brain.statuses()[0].p50Ms).toBe(123);
  });
});

describe('Brain.askLive', () => {
  it('returns a validated, filtered reply with provider and latency', async () => {
    let seen = '';
    const { brain, tick } = makeBrain([fakeProvider('claude', true, async (u) => ((seen = u), tick(123), JSON.stringify({ say: '*purrs* yo', action: 'wave', mood: 'proud', sound: 'purr', crisis: false })))]);
    await brain.rescan();
    expect(await brain.askLive(live)).toEqual({ say: 'yo', action: 'wave', mood: 'proud', sound: 'purr', crisis: false, emoji: [], provider: 'claude', latencyMs: 123 });
    expect(seen).toContain('<user_message>\nfinally fixed the bug!!\n</user_message>');
    expect(seen).toContain('<event>message</event>');
  });

  it('passes the model override and the strict schema; ollama gets few-shots', async () => {
    let seenOpts: Parameters<BrainProvider['ask']>[1] | undefined;
    const p = fakeProvider('ollama', true);
    const inner = p.ask.bind(p);
    p.ask = async (pr, opts) => {
      seenOpts = opts;
      return inner(pr, opts);
    };
    const { brain } = makeBrain([p], { brainModels: { ollama: 'qwen2.5:3b' } });
    await brain.rescan();
    await brain.askLive(live);
    expect(seenOpts?.model).toBe('qwen2.5:3b');
    expect(seenOpts?.kind).toBe('live');
    expect((seenOpts?.schema as { required: string[] }).required).toEqual(['say', 'action', 'mood', 'sound', 'crisis', 'emoji']);
    expect(seenOpts?.fewShot?.messages).toHaveLength(8);
    expect(seenOpts?.fewShot?.system).not.toContain('<examples>');
  });

  it('falls back to a seed line when the provider throws, the reply is unparseable or blocked', async () => {
    const warn = vi.fn();
    const { brain } = makeBrain([fakeProvider('claude', true, async () => Promise.reject(new Error('boom')))], {}, { warn });
    await brain.rescan();
    expect(await brain.askLive(live)).toMatchObject({ provider: 'fallback', fallback: true });
    expect(warn.mock.calls[0][0]).toContain('boom');

    const { brain: b2 } = makeBrain([fakeProvider('claude', true, async () => 'I refuse to speak JSON')]);
    await b2.rescan();
    expect(await b2.askLive(live)).toMatchObject({ provider: 'fallback' });

    const { brain: b3 } = makeBrain([fakeProvider('claude', true, async () => JSON.stringify({ say: 'visit www.example.com', action: 'wave', mood: 'happy', sound: null, crisis: false }))]);
    await b3.rescan();
    expect(await b3.askLive(live)).toMatchObject({ provider: 'fallback' });
  });

  it('retries once with the JSON-only suffix when parsing fails within 6 s', async () => {
    const users: string[] = [];
    const p = fakeProvider('claude', true, async (u) => {
      users.push(u);
      return users.length === 1 ? 'nope' : JSON.stringify({ say: 'second try', action: 'sit', mood: 'calm', sound: null, crisis: false });
    });
    const { brain } = makeBrain([p]);
    await brain.rescan();
    expect((await brain.askLive(live))?.say).toBe('second try');
    expect(users).toHaveLength(2);
    expect(users[1].endsWith('\nReturn ONLY the JSON object.')).toBe(true);
  });

  it('returns null when smartReplies is off and does not call the provider', async () => {
    const p = fakeProvider('claude', true);
    const { brain } = makeBrain([p], { smartReplies: false });
    await brain.rescan();
    expect(await brain.askLive(live)).toBeNull();
    expect(p.askCalls).toBe(0);
  });

  it('queues only the latest chat while one is in flight', async () => {
    let release!: (v: string) => void;
    let calls = 0;
    const p = fakeProvider('claude', true, () => {
      calls++;
      if (calls === 1) return new Promise<string>((r) => (release = r));
      return Promise.resolve(JSON.stringify({ say: `reply ${calls}`, action: 'wave', mood: 'happy', sound: null, crisis: false }));
    });
    const { brain } = makeBrain([p]);
    await brain.rescan();
    const first = brain.askLive(live);
    expect(brain.liveBusy).toBe(true);
    const second = brain.askLive({ ...live, text: 'second' });
    const third = brain.askLive({ ...live, text: 'third' });
    expect(await second).toBeNull(); // dropped in favour of the latest
    release(JSON.stringify({ say: 'done', action: 'none', mood: 'happy', sound: null, crisis: false }));
    expect((await first)?.say).toBe('done');
    expect((await third)?.say).toBe('reply 2');
    expect(brain.liveBusy).toBe(false);
    expect(p.liveCalls).toBe(2);
  });

  it('honours min gap and hourly cap on the live lane', async () => {
    const p = fakeProvider('claude', true);
    const { brain, tick } = makeBrain([p], { brainMaxPerHour: 2 }, { minGapMs: 3000 });
    await brain.rescan();
    expect(await brain.askLive(live)).not.toBeNull();
    expect(await brain.askLive(live)).toBeNull(); // min gap
    tick(3000);
    expect(await brain.askLive(live)).not.toBeNull();
    tick(3000);
    expect(await brain.askLive(live)).toBeNull(); // hourly cap
    expect(p.askCalls).toBe(2);
  });

  it('fake mode returns a canned reply without calling any provider', async () => {
    const p = fakeProvider('claude', true, async () => Promise.reject(new Error('must not be called')));
    const { brain } = makeBrain([p], { smartReplies: false }, { fake: true });
    const r = await brain.askLive({ ...live, event: 'voice' });
    expect(r).toMatchObject({ provider: 'fake', action: 'wave', mood: 'silly', crisis: false });
    expect(r?.say).toContain('You talked');
    expect(p.askCalls).toBe(0);
  });

  it('maps the action under reduced motion and empty text goes straight to a fallback', async () => {
    const p = fakeProvider('claude', true, async () => JSON.stringify({ say: 'zoom', action: 'zoomies', mood: 'silly', sound: null, crisis: false }));
    const { brain } = makeBrain([p]);
    await brain.rescan();
    expect((await brain.askLive({ ...live, reducedMotion: true }))?.action).toBe('hearts');
    expect(await brain.askLive({ ...live, text: '   ' })).toMatchObject({ provider: 'fallback' });
    expect(p.askCalls).toBe(1);
  });
});

describe('Brain lanes (§7.5)', () => {
  it('a chat stops a batch in flight (one model call at a time) and still gets its reply', async () => {
    let releaseBatch!: (v: string) => void;
    const p = fakeProvider('claude', true, (_u, kind) => (kind === 'batch' ? new Promise<string>((r) => (releaseBatch = r)) : Promise.resolve(JSON.stringify({ say: 'live ok', action: 'wave', mood: 'happy', sound: null, crisis: false }))));
    const { brain } = makeBrain([p]);
    await brain.rescan();
    const batch = brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' });
    expect(brain.batchBusy).toBe(true);
    expect(brain.status().state).toBe('refilling');
    const reply = await brain.askLive(live);
    expect(reply?.say).toBe('live ok');
    expect(reply?.fallback).toBeUndefined();
    const res = await batch;
    expect(res).toMatchObject({ added: 0, failed: false, skipped: 'interrupted by chat' });
    releaseBatch(BATCH_OK); // too late: the aborted batch result is ignored
    expect(brain.cache.unusedCount('cat', 'tap')).toBe(0);
    expect(p.batchCalls).toBe(1);
    expect(p.liveCalls).toBe(1);
  });

  it('a second batch while one is in flight is skipped, not queued', async () => {
    let release!: (v: string) => void;
    const p = fakeProvider('claude', true, () => new Promise<string>((r) => (release = r)));
    const { brain } = makeBrain([p]);
    await brain.rescan();
    const first = brain.runBatch({ species: 'cat', trigger: 'tap', mood: 'silly' });
    expect(await brain.runBatch({ species: 'cat', trigger: 'idle', mood: 'calm' })).toMatchObject({ skipped: 'busy' });
    release(BATCH_OK);
    await first;
  });
});

describe('taps never spawn a process', () => {
  it('quickLine serves lines synchronously with a spy provider that is never asked', async () => {
    const p = fakeProvider('claude', true);
    const spy = vi.spyOn(p, 'ask');
    const { brain } = makeBrain([p]);
    await brain.rescan();
    for (const trigger of ['tap', 'doubleTap', 'squish', 'pet', 'bonk', 'throw', 'fetch', 'idle', 'morning', 'welcomeBack', 'fallback'] as const) {
      const line = brain.quickLine('cat', trigger, { bodyMood: 'playful', slots: { tap_count: 4 } });
      expect(line, trigger).not.toBeNull();
      expect(cat.actions).toContain(line!.action);
      expect(line!.say).not.toContain('{');
    }
    expect(brain.quickLine('cat', 'bonk', { level: 5 })?.level).toBe(5);
    expect(spy).not.toHaveBeenCalled();
    expect(p.askCalls).toBe(0);
  });

  it('with smart replies off only seed lines are served, even with generated lines cached', async () => {
    const { brain } = makeBrain([fakeProvider('claude', true)], { smartReplies: false });
    brain.cache.add('cat', 'tap', [{ id: 'g1', trigger: 'tap', mood: 'happy', action: 'wave', say: 'generated line', source: 'gen', usedCount: 0, lastUsedAt: 0 }]);
    for (let i = 0; i < 10; i++) expect(brain.quickLine('cat', 'tap')?.source).toBe('seed');
  });
});

it('quickLine keeps the agent and banter names it was given (agent lines named the agent)', async () => {
  const { brain } = makeBrain([fakeProvider('claude', true)]);
  const spy = vi.spyOn(brain.cache, 'quickLine');
  brain.quickLine('cat', 'agentWorking', { slots: { agent: 'Claude Code', other: 'Biscuit' } });
  const slots = spy.mock.calls[0][2].slots;
  expect(slots).toMatchObject({ agent: 'Claude Code', other: 'Biscuit', tap_count: 0 });
  expect(typeof slots?.name).toBe('string');
});

describe('batch scheduler (§7.6)', () => {
  function env(_brain: unknown, over: Partial<BatchEnv> = {}, now = 1_700_000_000_000): BatchEnv {
    return { smartReplies: true, uptimeMs: 10 * 60_000, activity: 'away', systemIdleMs: 0, onBattery: false, quietHours: false, dnd: false, species: 'cat', bodyMood: 'content', now, ...over };
  }

  it('does not schedule on battery, while active, during quiet+dnd, before 5 min uptime, or with smart replies off', async () => {
    const p = fakeProvider('claude', true, async () => BATCH_OK);
    const { brain, now } = makeBrain([p]);
    await brain.rescan();
    expect(await brain.maybeRunBatch(env(brain, { onBattery: true }, now()))).toEqual({ ran: false, reason: 'on battery' });
    expect(await brain.maybeRunBatch(env(brain, { activity: 'active' }, now()))).toEqual({ ran: false, reason: 'user active' });
    expect(await brain.maybeRunBatch(env(brain, { activity: 'present', systemIdleMs: 30_000 }, now()))).toEqual({ ran: false, reason: 'user active' });
    expect(await brain.maybeRunBatch(env(brain, { quietHours: true, dnd: true }, now()))).toEqual({ ran: false, reason: 'quiet hours + dnd' });
    expect(await brain.maybeRunBatch(env(brain, { uptimeMs: 60_000 }, now()))).toEqual({ ran: false, reason: 'uptime' });
    expect(await brain.maybeRunBatch(env(brain, { smartReplies: false }, now()))).toEqual({ ran: false, reason: 'smart replies off' });
    expect(p.askCalls).toBe(0);
    // quiet hours alone, or dnd alone, is fine; present + idle ≥ 60 s is fine
    expect((await brain.maybeRunBatch(env(brain, { quietHours: true }, now()))).ran).toBe(true);
    expect(p.batchCalls).toBe(1);
  });

  it('nothing is scheduled with 20 batches already today; usage persists to the usage file', async () => {
    const p = fakeProvider('claude', true, async () => BATCH_OK);
    const { brain, now, files } = makeBrain([p], {}, { usageFile: '/u/brain-usage.json' });
    const d = new Date(now());
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    files.set('/u/brain-usage.json', JSON.stringify({ day, count: BATCH_PER_DAY, lastAt: 0, gapMs: BATCH_MIN_GAP_MS, unavailableStreak: 0 }));
    await brain.loadCache();
    await brain.rescan();
    expect(await brain.maybeRunBatch(env(brain, {}, now()))).toEqual({ ran: false, reason: 'daily cap' });
    expect(brain.status().batchesToday).toBe(BATCH_PER_DAY);
    expect(p.askCalls).toBe(0);
  });

  it('enforces the 10 min gap and 4/h, picks buckets by priority, doubles the gap on failure and resets on success', async () => {
    let fail = false;
    let round = 0;
    // each successful batch must yield NEW lines, otherwise the dedupe makes it a failed batch
    const p = fakeProvider('claude', true, async () => {
      if (fail) return 'garbage';
      round++;
      return JSON.stringify({
        // a per-round first word (the opener cap is 2 per bucket) and few shared words (Jaccard ≤ 0.7)
        lines: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet'].map((w, i) => ({ say: `${w}${round} ${['cursor', 'window', 'taskbar', 'lamp'][round % 4]} ${i + 1}.`, action: 'wave', mood: 'silly' })),
      });
    });
    const { brain, tick, now, files } = makeBrain([p], {}, { usageFile: '/u/brain-usage.json' });
    await brain.rescan();
    // bucket priority: tap first, moods from MOOD_PREFERENCE for the body mood
    expect(brain.pickBucket('cat', 'playful')).toEqual({ trigger: 'tap', mood: 'silly' });
    expect(brain.pickBucket('cat', 'sleepy')).toEqual({ trigger: 'tap', mood: 'sleepy' });
    const r1 = await brain.maybeRunBatch(env(brain, {}, now()));
    expect(r1.ran).toBe(true);
    expect(r1.result).toMatchObject({ added: 10, failed: false });
    expect(JSON.parse(files.get('/u/brain-usage.json')!)).toMatchObject({ count: 1, gapMs: BATCH_MIN_GAP_MS });
    expect(await brain.maybeRunBatch(env(brain, {}, now()))).toEqual({ ran: false, reason: 'min gap' });
    tick(BATCH_MIN_GAP_MS);
    fail = true;
    const r2 = await brain.maybeRunBatch(env(brain, {}, now()));
    expect(r2.result?.failed).toBe(true);
    expect(JSON.parse(files.get('/u/brain-usage.json')!).gapMs).toBe(BATCH_MIN_GAP_MS * 2);
    tick(BATCH_MIN_GAP_MS);
    expect(await brain.maybeRunBatch(env(brain, {}, now()))).toEqual({ ran: false, reason: 'min gap' });
    tick(BATCH_MIN_GAP_MS);
    fail = false;
    expect((await brain.maybeRunBatch(env(brain, {}, now()))).ran).toBe(true);
    expect(JSON.parse(files.get('/u/brain-usage.json')!).gapMs).toBe(BATCH_MIN_GAP_MS);
    tick(BATCH_MIN_GAP_MS);
    expect((await brain.maybeRunBatch(env(brain, {}, now()))).ran).toBe(true);
    tick(BATCH_MIN_GAP_MS);
    expect(await brain.maybeRunBatch(env(brain, {}, now()))).toEqual({ ran: false, reason: 'hourly cap' });
    // tap/silly now has ≥ 10 unused lines, so the next bucket is the second preferred mood
    expect(brain.cache.unusedCount('cat', 'tap', 'silly')).toBeGreaterThanOrEqual(10);
    expect(brain.pickBucket('cat', 'playful')).toEqual({ trigger: 'tap', mood: 'happy' });
  });

  it('pauses the lane after 3 ProviderUnavailable errors until rescan', async () => {
    const { ProviderUnavailable } = await import('../src/main/brain/index.js');
    const p = fakeProvider('claude', true, async () => Promise.reject(new ProviderUnavailable('not logged in')));
    const { brain, tick, now } = makeBrain([p]);
    await brain.rescan();
    for (let i = 0; i < 3; i++) {
      expect((await brain.maybeRunBatch(env(brain, {}, now()))).result?.unavailable).toBe(true);
      tick(3 * 60 * 60_000);
    }
    expect(brain.status().paused).toBe(true);
    expect(await brain.maybeRunBatch(env(brain, {}, now()))).toEqual({ ran: false, reason: 'paused until rescan' });
    await brain.rescan();
    expect(brain.status().paused).toBe(false);
  });

  it('fake mode runs batches without any provider and fills the bucket', async () => {
    const p = fakeProvider('claude', true, async () => Promise.reject(new Error('must not be called')));
    const { brain, now } = makeBrain([p], { smartReplies: false }, { fake: true });
    const r = await brain.maybeRunBatch(env(brain, { smartReplies: false }, now()));
    expect(r.ran).toBe(true);
    expect(r.result?.added).toBeGreaterThanOrEqual(8);
    expect(p.askCalls).toBe(0);
    expect(brain.quickLine('cat', 'tap')).not.toBeNull();
  });
});

describe('review M6: every model call counts against the hourly cap', () => {
  const prose = async () => 'Sure! Here is a cheerful line for your cat.';
  it('no retry when the cap has no room left: the unparseable first reply falls back', async () => {
    let calls = 0;
    const { brain } = makeBrain([fakeProvider('claude', true, async () => (calls++, prose()))], { brainMaxPerHour: 1 });
    await brain.rescan();
    expect(await brain.askLive(live)).toMatchObject({ provider: 'fallback' });
    expect(calls).toBe(1);
  });
  it('the retry takes the second slot, so a second chat in the same hour is refused', async () => {
    let calls = 0;
    const { brain } = makeBrain([fakeProvider('claude', true, async () => (calls++, prose()))], { brainMaxPerHour: 2 });
    await brain.rescan();
    await brain.askLive(live);
    expect(calls).toBe(2);
    expect(await brain.askLive({ ...live, text: 'again' })).toBeNull();
    expect(calls).toBe(2);
  });
  it('a provider ladder step asks extraCall() first and stops when it says no', async () => {
    let seen: (() => boolean) | undefined;
    const p = fakeProvider('claude', true);
    const inner = p.ask.bind(p);
    p.ask = async (pr, opts) => ((seen = opts.extraCall), inner(pr, opts));
    const { brain } = makeBrain([p], { brainMaxPerHour: 1 });
    await brain.rescan();
    await brain.askLive(live);
    expect(typeof seen).toBe('function');
    expect(seen!()).toBe(false); // the one slot went to the first call
  });
});
