import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_HOOKS_CH, agentRows, applyHookEvent, askView, describeTool, hooksStatusLine, markWorking, parseHookMessage, shortDuration, type HookMessage, type HookSession } from '../src/shared/agent-hooks';
import { defaultSettings, IPC_READONLY_KEYS, pickIpcWritable, sanitizeSettings } from '../src/shared/settings';
import { stepAgents, type ProcSample } from '../src/shared/agents';

const TOKEN = 'a'.repeat(48);
const line = (event: Record<string, unknown>, token = TOKEN, v = 1) => JSON.stringify({ v, token, event });
const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('parseHookMessage', () => {
  it('reads a permission request and keeps only the short fields', () => {
    const m = parseHookMessage(line({ hook_event_name: 'PermissionRequest', session_id: 's', cwd: '/w', tool_name: 'Bash', tool_input: { command: 'ls', other: 'dropped', file_path: 7 } }), TOKEN);
    expect(m).toEqual({ event: 'PermissionRequest', sessionId: 's', cwd: '/w', toolName: 'Bash', toolInput: { command: 'ls' } });
  });

  it('ignores lines that are not ours', () => {
    const ok = { hook_event_name: 'Stop', session_id: 's', cwd: '/w' };
    expect(parseHookMessage(line(ok), TOKEN)).not.toBeNull();
    expect(parseHookMessage(line(ok, 'b'.repeat(48)), TOKEN)).toBeNull();
    expect(parseHookMessage(line(ok, TOKEN, 2), TOKEN)).toBeNull();
    expect(parseHookMessage(line(ok, ''), '')).toBeNull();
    expect(parseHookMessage(line({ ...ok, hook_event_name: 'PreToolUse' }), TOKEN)).toBeNull();
    expect(parseHookMessage(line({ ...ok, session_id: '' }), TOKEN)).toBeNull();
    expect(parseHookMessage('{nope', TOKEN)).toBeNull();
  });
});

describe('what the bubble says', () => {
  it('names the action and a short detail for common tools', () => {
    const home = '/Users/me';
    expect(describeTool('Bash', { command: 'npm   test\n --watch' })).toEqual({ action: 'run a command', detail: 'npm test --watch' });
    expect(describeTool('Edit', { file_path: '/Users/me/p/a.ts' }, home)).toEqual({ action: 'edit a file', detail: '~/p/a.ts' });
    expect(describeTool('Write', { file_path: '/tmp/x' }, home).action).toBe('write a file');
    expect(describeTool('WebFetch', { url: 'https://example.com/docs?q=1' })).toEqual({ action: 'open a web page', detail: 'example.com/docs' });
    expect(describeTool('WebSearch', { query: 'perch pets' }).detail).toBe('perch pets');
    expect(describeTool('mcp__github__create_issue', {})).toEqual({ action: 'use create issue', detail: 'from github' });
    expect(describeTool('Weird', {}).action).toBe('use Weird');
    expect(describeTool('Bash', { command: 'x'.repeat(500) }).detail).toHaveLength(120);
  });

  it('builds the view; streamer mode leaves out the command and folder', () => {
    const ask = { id: 'ab12', agent: 'Claude Code', toolName: 'Bash', toolInput: { command: 'rm -rf build' }, cwd: '/Users/me/site' };
    expect(askView(ask, 2, { home: '/Users/me' })).toEqual({ id: 'ab12', title: 'Claude Code wants to run a command', detail: 'rm -rf build', where: '~/site', more: 2 });
    expect(askView(ask, 0, { home: '/Users/me', streamer: true })).toEqual({ id: 'ab12', title: 'Claude Code needs your OK', detail: '', where: '', more: 0 });
  });
});

describe('per-session status', () => {
  const msg = (event: HookMessage['event'], extra: Partial<HookMessage> = {}): HookMessage => ({ event, sessionId: 's1', cwd: '/w', ...extra });

  it('working -> waiting -> working -> done -> gone', () => {
    let l: HookSession[] = [];
    l = applyHookEvent(l, msg('UserPromptSubmit'), 1000);
    expect(l[0]).toMatchObject({ state: 'working', since: 1000 });
    l = applyHookEvent(l, msg('PermissionRequest'), 2000);
    expect(l[0]).toMatchObject({ state: 'waiting', since: 2000 });
    l = markWorking(l, 's1', 3000);
    expect(l[0]).toMatchObject({ state: 'working', since: 3000 });
    l = applyHookEvent(l, msg('Notification', { notificationType: 'auth_success' }), 3500);
    expect(l[0].state).toBe('working');
    l = applyHookEvent(l, msg('Notification', { notificationType: 'idle_prompt' }), 4000);
    expect(l[0].state).toBe('waiting');
    l = applyHookEvent(l, msg('Stop'), 5000);
    expect(l[0]).toMatchObject({ state: 'done', since: 5000 });
    l = applyHookEvent(l, msg('SessionEnd'), 6000);
    expect(l).toEqual([]);
  });

  it('keeps the time a state began while it lasts, and drops stale sessions', () => {
    let l = applyHookEvent([], msg('UserPromptSubmit'), 1000);
    l = applyHookEvent(l, msg('UserPromptSubmit'), 9000);
    expect(l[0].since).toBe(1000);
    l = applyHookEvent(l, msg('Stop', { sessionId: 's2' }), 7 * 3600_000);
    expect(l.map((s) => s.id)).toEqual(['s2']);
  });
});

describe('menu-bar rows', () => {
  it('hook sessions first; a Claude Code process in the same folder shows once; others keep their time', () => {
    const hooks: HookSession[] = [{ id: 's', agent: 'Claude Code', cwd: '/Users/me/a', state: 'waiting', since: 100, lastAt: 100 }];
    const procs = [
      { agent: 'Claude Code', state: 'working' as const, cwd: '/Users/me/a', stateSince: 50 },
      { agent: 'Codex', state: 'quiet' as const, cwd: '/Users/me/b', stateSince: 70 },
      { agent: 'Aider', state: 'started' as const },
    ];
    expect(agentRows(procs, hooks, '/Users/me')).toEqual([
      { agent: 'Claude Code', state: 'waiting', where: '~/a', since: 100 },
      { agent: 'Codex', state: 'waiting', where: '~/b', since: 70 },
      { agent: 'Aider', state: 'starting', where: '', since: null },
    ]);
  });

  it('short durations', () => {
    expect(shortDuration(20_000)).toBe('just now');
    expect(shortDuration(4 * 60_000)).toBe('4 min');
    expect(shortDuration(125 * 60_000)).toBe('2 h 5 min');
    expect(shortDuration(12 * 3600_000 + 60_000)).toBe('12 h');
  });

  it('process sessions record when their state began', () => {
    const opts = { excludePids: new Set<number>(), selfPid: 99999 };
    const s = (cpu: number): ProcSample[] => [{ pid: 10, ppid: 1, cpu, comm: 'claude', args: [] }];
    let r = stepAgents([], s(20), 1000, opts);
    expect(r.sessions[0].stateSince).toBe(1000);
    r = stepAgents(r.sessions, s(20), 6000, opts);
    expect(r.sessions[0]).toMatchObject({ state: 'working', stateSince: 6000 });
  });
});

describe('the Den status line', () => {
  it('says what is going on in plain words', () => {
    const v = { on: false, state: 'absent' as const, file: '~/.claude/settings.json', backup: null, message: null };
    expect(hooksStatusLine(v)).toBe('Off. Perch only reads the list of running apps.');
    expect(hooksStatusLine({ ...v, on: true, state: 'installed' })).toMatch(/^On\./);
    expect(hooksStatusLine({ ...v, state: 'installed' })).toMatch(/still in/);
    expect(hooksStatusLine({ ...v, state: 'unreadable' })).toMatch(/left it alone/);
  });
});

describe('opt-in and privacy wiring', () => {
  it('is off by default, survives sanitising, and a page cannot switch it on', () => {
    expect(defaultSettings().agentHooks).toBe(false);
    expect(sanitizeSettings({ ...defaultSettings(), agentHooks: 'yes' } as never).agentHooks).toBe(false);
    expect(IPC_READONLY_KEYS).toContain('agentHooks');
    expect(pickIpcWritable({ agentHooks: true })).toEqual({});
  });

  it('the settings preload uses the same channels as main', () => {
    const preload = src('src/preload/settings.ts');
    for (const ch of Object.values(AGENT_HOOKS_CH)) expect(preload).toContain(`'${ch}'`);
  });

  it('only a click on Allow or Deny answers; a tap on the bubble does nothing', () => {
    const main = src('src/renderer/overlay/main.ts');
    expect(main.match(/perch\.askAnswer\(/g)).toHaveLength(1);
    const handler = main.slice(main.indexOf("window.addEventListener('pointerdown'"));
    expect(handler.indexOf('askButtonAt(x, y)')).toBeLessThan(handler.indexOf('choiceAt(x, y)'));
    expect(main).toMatch(/if \(threadHover \|\| askId\) return;/);
  });

  it('the bubble never reaches the stream mirror, and main checks the answer', () => {
    const ov = src('src/main/overlay-manager.ts');
    const sendAsk = ov.slice(ov.indexOf('  sendAsk('), ov.indexOf('/** Send any message to the overlay'));
    expect(sendAsk).not.toContain('mirror');
    const ipc = src('src/main/ipc.ts');
    expect(ipc).toMatch(/'overlay:ask-answer'[\s\S]{0,300}decision !== 'allow' && decision !== 'deny'/);
  });

  it('starts nothing while off: the server is created only when the setting is on', () => {
    const f = src('src/main/agents/hooks-feature.ts');
    expect(f).toMatch(/if \(on && !this\.server\) \{\s+const server = new AgentHookServer/);
  });
});
