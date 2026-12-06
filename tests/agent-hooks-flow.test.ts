import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentHookServer, writeHookScript, type PendingAsk } from '../src/main/agents/hook-server';
import { AgentHooks, consentDetail, type AgentHooksPet } from '../src/main/agents/hooks-feature';
import { hookCommand } from '../src/main/agents/hooks-install';
import { HOOK_CONFIG_NAME, HOOK_SCRIPT_NAME } from '../src/main/agents/hook-script';
import { SettingsStore } from '../src/main/settings-store';
import type { AskView } from '../src/shared/agent-hooks';

const tmp = (name = 'perch-flow-') => mkdtempSync(join(tmpdir(), name));

interface Run {
  stdout: string;
  code: number | null;
  kill(): void;
  done: Promise<void>;
}

/**
 * Writes the event to a hook's stdin the way Claude Code does. A hook may exit without reading it (the "no Node.js"
 * path is `exit 0`), so the write can fail with EPIPE when the child is gone first; the caller ignores that, as Claude
 * Code does. Without this listener the race showed up as an unhandled error that failed the run now and then.
 * Perch itself never writes to a hook's stdin, and the hook script handles its own stdin errors.
 */
function feed(child: ChildProcess, text: string): void {
  child.stdin!.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EPIPE') throw err;
  });
  child.stdin!.end(text);
}

/** Runs a hook the way Claude Code does: a shell command, the event JSON on stdin. */
function runHook(command: string, event: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): Run {
  const child = spawn('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'pipe'], env });
  const run: Run = { stdout: '', code: null, kill: () => child.kill('SIGTERM'), done: Promise.resolve() };
  child.stdout.on('data', (d) => (run.stdout += d));
  run.done = new Promise((resolve) => child.on('close', (code) => ((run.code = code), resolve())));
  feed(child, JSON.stringify(event));
  return run;
}

const permission = (over: Record<string, unknown> = {}) => ({
  session_id: 's-1',
  transcript_path: '/secret/transcript.jsonl',
  cwd: '/Users/me/Project/x',
  permission_mode: 'default',
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command: 'npm test', description: 'Run the tests', secret_extra: 'x'.repeat(50) },
  permission_suggestions: [],
  ...over,
});

const next = <T>(em: AgentHookServer, ev: string) => new Promise<T>((resolve) => em.once(ev, resolve));

const servers: AgentHookServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.stop();
});

async function startServer(dir = tmp(), waitMs?: number): Promise<{ server: AgentHookServer; dir: string; cmd: string }> {
  const server = new AgentHookServer({ dir, waitMs });
  servers.push(server);
  await server.start();
  // the test runner's node is "the user's Node.js"
  return { server, dir, cmd: hookCommand(process.execPath, join(dir, HOOK_SCRIPT_NAME)) };
}

const ALLOW = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
const DENY = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied from Perch.' } } };

// Claude Code runs hook commands through a POSIX shell; on Windows CI only the direct-script test below runs.
const posix = process.platform !== 'win32';

describe('hook script, run directly (every platform, incl. the Windows named pipe)', () => {
  it('Allow and no-decision round trips', async () => {
    const dir = tmp();
    const server = new AgentHookServer({ dir });
    servers.push(server);
    await server.start();
    const direct = (event: Record<string, unknown>) => {
      const child = spawn(process.execPath, [join(dir, HOOK_SCRIPT_NAME)], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      const done = new Promise<string>((resolve) => child.on('close', () => resolve(out)));
      feed(child, JSON.stringify(event));
      return done;
    };
    let asked = next<PendingAsk>(server, 'ask');
    let out = direct(permission());
    server.answer((await asked).id, 'allow');
    expect(JSON.parse(await out)).toEqual(ALLOW);
    asked = next<PendingAsk>(server, 'ask');
    out = direct(permission());
    server.release((await asked).id);
    expect(await out).toBe('');
  });
});

describe.skipIf(!posix)('hook script + local socket', () => {
  it('Allow on the bubble becomes the documented allow output', async () => {
    // a path with a space and an apostrophe, like "Application Support"
    const { server, cmd } = await startServer(tmp("perch flow it's-"));
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    const ask = await asked;
    expect(ask).toMatchObject({ agent: 'Claude Code', toolName: 'Bash', cwd: '/Users/me/Project/x', sessionId: 's-1' });
    // only the few fields the bubble shows reach Perch
    expect(ask.toolInput).toEqual({ command: 'npm test', description: 'Run the tests' });
    expect(server.sessions()[0]).toMatchObject({ id: 's-1', state: 'waiting' });
    expect(server.answer(ask.id, 'allow')).toBe(true);
    await run.done;
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(ALLOW);
    expect(server.sessions()[0].state).toBe('working');
    expect(server.answer(ask.id, 'deny')).toBe(false); // answered once only
  });

  it('Deny becomes the deny output with a message', async () => {
    const { server, cmd } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    server.answer((await asked).id, 'deny');
    await run.done;
    expect(JSON.parse(run.stdout)).toEqual(DENY);
  });

  it('no decision from Perch: empty output, exit 0 (the terminal prompt decides)', async () => {
    const { server, cmd } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    server.release((await asked).id);
    await run.done;
    expect(run.stdout).toBe('');
    expect(run.code).toBe(0);
  });

  it('times out quietly when nobody answers, and the bubble is withdrawn', async () => {
    const { server, cmd } = await startServer(tmp(), 1200);
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    const ask = await asked;
    const gone = next<string>(server, 'withdraw');
    await run.done;
    expect(run.stdout).toBe('');
    expect(run.code).toBe(0);
    expect(await gone).toBe(ask.id);
    expect(server.pending()).toEqual([]);
  }, 10_000);

  it('the hook going away (answered "No" in the terminal) withdraws the bubble', async () => {
    const { server, cmd } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    const ask = await asked;
    const gone = next<string>(server, 'withdraw');
    run.kill();
    expect(await gone).toBe(ask.id);
    expect(server.answer(ask.id, 'allow')).toBe(false);
  });

  it('a later event from the same session settles its open request (answered "Yes" in the terminal)', async () => {
    const { server, cmd } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    await asked;
    const gone = next<string>(server, 'withdraw');
    await runHook(cmd, { session_id: 's-1', cwd: '/Users/me/Project/x', hook_event_name: 'Stop' }).done;
    await gone;
    await run.done;
    expect(run.stdout).toBe('');
    expect(server.sessions()[0].state).toBe('done');
  });

  it('fails open when Perch is not listening: empty output, exit 0, fast', async () => {
    const dir = tmp();
    await writeHookScript(dir); // script there, no config, no socket
    const t0 = Date.now();
    const run = runHook(hookCommand(process.execPath, join(dir, HOOK_SCRIPT_NAME)), permission());
    await run.done;
    expect(run.stdout).toBe('');
    expect(run.code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('no Node.js at all is a quiet no-op, not an error in every Claude Code session', async () => {
    const run = runHook(hookCommand('/nowhere/node', '/nowhere/perch-agent-hook.cjs'), permission(), { PATH: '/nonexistent' });
    await run.done;
    expect(run).toMatchObject({ stdout: '', code: 0 });
  });

  it('a hook that exits before reading its event (no Node.js) never fails the caller with EPIPE', async () => {
    // 1 MB is far past the pipe buffer, so the write is still pending when `exit 0` closes the pipe: EPIPE every time
    const big = permission({ tool_input: { command: 'x'.repeat(1 << 20) } });
    const run = runHook(hookCommand('/nowhere/node', '/nowhere/perch-agent-hook.cjs'), big, { PATH: '/nonexistent' });
    await run.done;
    expect(run).toMatchObject({ stdout: '', code: 0 });
  });

  it('falls back to the node on PATH when the one found at install has moved', async () => {
    const { server, dir } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(hookCommand('/old/nvm/node', join(dir, HOOK_SCRIPT_NAME)), permission(), { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` });
    server.answer((await asked).id, 'allow');
    await run.done;
    expect(JSON.parse(run.stdout)).toEqual(ALLOW);
  });

  it("skips Perch's own smart-reply calls to claude -p (PERCH_BRAIN)", async () => {
    const { server, cmd } = await startServer();
    let seen = 0;
    server.on('status', () => seen++);
    server.on('ask', () => seen++);
    await runHook(cmd, { session_id: 'brain', cwd: '/tmp/x', hook_event_name: 'Stop' }, { ...process.env, PERCH_BRAIN: '1' }).done;
    const run = runHook(cmd, permission(), { ...process.env, PERCH_BRAIN: '1' });
    await run.done;
    expect(run.stdout).toBe('');
    expect(seen).toBe(0);
    expect(server.sessions()).toEqual([]);
  });

  it("a Notification about the same prompt (sent ~6 s in) doesn't withdraw the bubble", async () => {
    const { server, cmd } = await startServer();
    const asked = next<PendingAsk>(server, 'ask');
    const run = runHook(cmd, permission());
    const ask = await asked;
    await runHook(cmd, { session_id: 's-1', cwd: '/Users/me/Project/x', hook_event_name: 'Notification', notification_type: 'permission_prompt' }).done;
    expect(server.pending().map((a) => a.id)).toEqual([ask.id]);
    expect(server.answer(ask.id, 'allow')).toBe(true);
    await run.done;
    expect(JSON.parse(run.stdout)).toEqual(ALLOW);
  });

  it('status events: waiting, done, gone; a Stop is announced once', async () => {
    const { server, cmd } = await startServer();
    const ev = (e: Record<string, unknown>) => runHook(cmd, { session_id: 's-2', cwd: '/w', ...e }).done;
    let status = next(server, 'status');
    await ev({ hook_event_name: 'UserPromptSubmit', prompt: 'never sent to Perch' });
    await status;
    expect(server.sessions()[0]).toMatchObject({ id: 's-2', state: 'working', cwd: '/w' });
    status = next(server, 'status');
    await ev({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'x' });
    await status;
    expect(server.sessions()[0].state).toBe('waiting');
    const stopped = next<{ id: string }>(server, 'stop');
    await ev({ hook_event_name: 'Stop', last_assistant_message: 'private' });
    expect((await stopped).id).toBe('s-2');
    status = next(server, 'status');
    await ev({ hook_event_name: 'SessionEnd', reason: 'other' });
    await status;
    expect(server.sessions()).toEqual([]);
  });

  it('rejects a line without the right token', async () => {
    const { server } = await startServer();
    const net = await import('node:net');
    let asked = false;
    server.on('ask', () => (asked = true));
    await new Promise<void>((resolve) => {
      const c = net.createConnection(server.socket, () => c.write(JSON.stringify({ v: 1, token: 'f'.repeat(48), event: permission() }) + '\n'));
      c.on('close', () => resolve());
      c.on('error', () => resolve());
    });
    expect(asked).toBe(false);
  });

  it('keeps its socket and config private, and cleans up on stop', async () => {
    if (process.platform === 'win32') return;
    const { server, dir } = await startServer();
    const cfg = join(dir, HOOK_CONFIG_NAME);
    expect(statSync(cfg).mode & 0o777).toBe(0o600);
    expect(statSync(server.socket).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(cfg, 'utf8')).token).toMatch(/^[0-9a-f]{48}$/);
    await server.stop();
    expect(existsSync(cfg)).toBe(false);
    expect(existsSync(server.socket)).toBe(false);
  });
});

class FakePet implements AgentHooksPet {
  hookCwds: ReadonlySet<string> = new Set();
  ok = true;
  shown: (AskView | null)[] = [];
  stops: string[] = [];
  canAsk() {
    return this.ok;
  }
  showAsk(v: AskView | null) {
    this.shown.push(v);
  }
  onHookStop(agent: string) {
    this.stops.push(agent);
  }
}

async function feature(opts: { consent?: boolean; node?: string | null; platform?: NodeJS.Platform } = {}) {
  const dir = tmp();
  const store = new SettingsStore(join(dir, 'perch-settings.json'));
  const pet = new FakePet();
  const settingsPath = join(dir, 'claude', 'settings.json');
  let asked = 0;
  const hooks = new AgentHooks({
    store,
    userDataDir: dir,
    findNode: async () => (opts.node === undefined ? process.execPath : opts.node),
    pet: () => pet,
    confirm: async () => (asked++, opts.consent ?? true),
    settingsPath,
    home: '/Users/me',
    platform: opts.platform ?? 'darwin',
  });
  return { dir, store, pet, settingsPath, hooks, asked: () => asked, cmd: hookCommand(process.execPath, join(dir, 'agent-hooks', HOOK_SCRIPT_NAME)) };
}

describe.skipIf(!posix)('the bubble flow (AgentHooks)', () => {
  const live: AgentHooks[] = [];
  afterEach(async () => {
    while (live.length) await live.pop()!.stop();
  });

  it('is off by default: no socket, nothing written', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.sync();
    expect(f.hooks.listening).toBe(false);
    expect(existsSync(f.settingsPath)).toBe(false);
    expect(existsSync(join(f.dir, 'agent-hooks'))).toBe(false);
    expect((await f.hooks.view()).state).toBe('absent');
  });

  it('turning on without consent changes nothing', async () => {
    const f = await feature({ consent: false });
    live.push(f.hooks);
    const v = await f.hooks.enable();
    expect(v.on).toBe(false);
    expect(existsSync(f.settingsPath)).toBe(false);
    expect(f.hooks.listening).toBe(false);
  });

  it("without Node.js it says so and changes nothing (no dialog either)", async () => {
    const f = await feature({ node: null });
    live.push(f.hooks);
    const v = await f.hooks.enable();
    expect(v.on).toBe(false);
    expect(v.message).toMatch(/needs Node\.js/);
    expect(f.asked()).toBe(0);
    expect(existsSync(f.settingsPath)).toBe(false);
  });

  it('stays off on Windows for now: no dialog, nothing written', async () => {
    const f = await feature({ platform: 'win32' });
    live.push(f.hooks);
    const v = await f.hooks.enable();
    expect(v).toMatchObject({ supported: false, on: false });
    expect(f.asked()).toBe(0);
    expect(existsSync(f.settingsPath)).toBe(false);
  });

  it('request -> bubble -> Allow -> allow output -> bubble cleared', async () => {
    const f = await feature();
    live.push(f.hooks);
    const v = await f.hooks.enable();
    expect(v).toMatchObject({ on: true, state: 'installed' });
    expect(f.hooks.listening).toBe(true);
    const run = runHook(f.cmd, permission());
    await waitFor(() => f.pet.shown.some((x) => x));
    const view = f.pet.shown.at(-1)!;
    expect(view).toEqual({ id: view.id, title: 'Claude Code wants to run a command', detail: 'npm test', where: '~/Project/x', more: 0 });
    expect(f.hooks.answer(view.id, 'allow')).toBe(true);
    await run.done;
    expect(JSON.parse(run.stdout)).toEqual(ALLOW);
    expect(f.pet.shown.at(-1)).toBeNull();
  });

  it('two requests: the oldest shows with "1 more"; answering it shows the next', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    const a = runHook(f.cmd, permission());
    await waitFor(() => f.pet.shown.some((x) => x));
    const b = runHook(f.cmd, permission({ session_id: 's-9', tool_name: 'Write', tool_input: { file_path: '/Users/me/notes.md' } }));
    await waitFor(() => (f.pet.shown.at(-1)?.more ?? 0) === 1);
    const first = f.pet.shown.at(-1)!;
    expect(first.title).toBe('Claude Code wants to run a command');
    f.hooks.answer(first.id, 'deny');
    await waitFor(() => f.pet.shown.at(-1)?.title === 'Claude Code wants to write a file');
    expect(f.pet.shown.at(-1)).toMatchObject({ detail: '~/notes.md', more: 0 });
    f.hooks.answer(f.pet.shown.at(-1)!.id, 'allow');
    await Promise.all([a.done, b.done]);
    expect(JSON.parse(a.stdout)).toEqual(DENY);
    expect(JSON.parse(b.stdout)).toEqual(ALLOW);
  });

  it("a pet that can't show it (paused, Quiet, bubbles off) hands it straight back to the terminal", async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    f.pet.ok = false;
    const run = runHook(f.cmd, permission());
    await run.done;
    expect(run.stdout).toBe('');
    expect(f.pet.shown.filter(Boolean)).toEqual([]);
  });

  it('pausing while a request is up releases it', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    const run = runHook(f.cmd, permission());
    await waitFor(() => f.pet.shown.some((x) => x));
    f.pet.ok = false;
    f.hooks.recheck();
    await run.done;
    expect(run.stdout).toBe('');
    expect(f.pet.shown.at(-1)).toBeNull();
  });

  it('streamer mode: no command and no folder on the bubble', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    f.store.update({ streamerMode: true });
    const run = runHook(f.cmd, permission());
    await waitFor(() => f.pet.shown.some((x) => x));
    expect(f.pet.shown.at(-1)).toMatchObject({ title: 'Claude Code needs your OK', detail: '', where: '' });
    f.hooks.answer(f.pet.shown.at(-1)!.id, 'deny');
    await run.done;
  });

  it('a Stop reaches the pet', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    await runHook(f.cmd, { session_id: 's-3', cwd: '/w', hook_event_name: 'Stop' }).done;
    await waitFor(() => f.pet.stops.length === 1);
    expect(f.pet.stops).toEqual(['Claude Code']);
    expect(f.hooks.sessions()[0]).toMatchObject({ state: 'done' });
    // the process-list guess stays quiet for this folder only
    expect([...f.pet.hookCwds]).toEqual(['/w']);
  });

  it('turning off removes the hooks cleanly and stops listening; a waiting hook falls back', async () => {
    const f = await feature();
    live.push(f.hooks);
    await f.hooks.enable();
    const run = runHook(f.cmd, permission());
    await waitFor(() => f.pet.shown.some((x) => x));
    const v = await f.hooks.disable();
    expect(v).toMatchObject({ on: false, state: 'absent' });
    expect(v.message).toMatch(/removed/);
    await run.done;
    expect(run.stdout).toBe('');
    expect(f.hooks.listening).toBe(false);
    expect(f.pet.hookCwds.size).toBe(0);
    expect(JSON.parse(readFileSync(f.settingsPath, 'utf8'))).toEqual({});
    expect(existsSync(join(f.dir, 'agent-hooks', HOOK_SCRIPT_NAME))).toBe(false);
    expect(f.store.get().agentHooks).toBe(false);
  });

  it('the consent text says what is added, what Perch sees, and that it never says yes on its own', () => {
    const t = consentDetail('~/.claude/settings.json');
    expect(t).toContain('~/.claude/settings.json');
    expect(t).toMatch(/backed up first/);
    expect(t).toMatch(/Not your prompts/);
    expect(t).toMatch(/never says yes on its own/);
    expect(t).toMatch(/stays on this computer/);
  });
});

async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}
