import { describe, it, expect } from 'vitest';
import {
  AGENT_NAMES,
  allQuiet,
  cpuPercentFromCumulative,
  exeBasename,
  findAgentRoots,
  matchAgent,
  parsePsOutput,
  parseWindowsOutput,
  splitCommandLine,
  stepAgents,
  summarizeAgents,
  type AgentEvent,
  type AgentSession,
  type ProcSample,
} from '../src/shared/agents.js';
import { AgentPoller, parseLsofCwd } from '../src/main/agents/poller.js';
import { EXTRA_LINES, AGENT_TRIGGERS } from '../src/shared/species/extra-lines.js';
import { SPECIES_IDS, getBible, getSeedLines, getSpecies } from '../src/shared/species/index.js';
import { fillSlots } from '../src/shared/lines.js';
import { filterOutput } from '../src/shared/safety.js';
import { emojiAllowlist } from '../src/shared/emoji.js';
import { TRIGGERS } from '../src/shared/behaviour/vocab.js';
import { BATCH_TRIGGERS, TRIGGER_DESC } from '../src/shared/brain-prompt.js';

const OPTS = { excludePids: new Set<number>(), selfPid: 1 };
const T = 5000;

function proc(pid: number, ppid: number, cpu: number, comm: string, args: string[] = []): ProcSample {
  return { pid, ppid, cpu, comm, args };
}

/** Run a CPU trace for a single claude pid (plus optional extra procs), collecting events in order. */
function runTrace(cpus: number[], extra: (i: number) => ProcSample[] = () => [], opts = OPTS) {
  let sessions: AgentSession[] = [];
  const log: { i: number; type: AgentEvent['type'] }[] = [];
  for (let i = 0; i < cpus.length; i++) {
    const samples = [proc(1, 0, 0, '/perch'), proc(100, 50, cpus[i], '/opt/homebrew/bin/claude'), ...extra(i)];
    const r = stepAgents(sessions, samples, 1_000_000 + i * T, opts);
    sessions = r.sessions;
    for (const e of r.events) log.push({ i, type: e.type });
  }
  return { sessions, log, types: log.map((e) => e.type) };
}

describe('matchAgent', () => {
  it('matches the executable basename, case-insensitively, never arguments', () => {
    expect(matchAgent('/opt/homebrew/bin/claude', ['--resume'])).toBe('Claude Code');
    expect(matchAgent('CLAUDE', [])).toBe('Claude Code');
    expect(matchAgent('C:\\Users\\x\\codex.exe', ['exec'])).toBe('Codex');
    expect(matchAgent('cursor-agent', [])).toBe('Cursor Agent');
    expect(matchAgent('node', ['/usr/local/bin/claude'])).toBeNull();
    expect(matchAgent('zsh', ['-c', 'claude'])).toBeNull();
    expect(matchAgent('claude-helper', [])).toBeNull();
    for (const k of Object.keys(AGENT_NAMES)) expect(matchAgent(k, [])).toBe(AGENT_NAMES[k]);
  });

  it('ignores idle helpers and supervisors', () => {
    expect(matchAgent('claude', ['--bg-spare'])).toBeNull();
    expect(matchAgent('claude', ['--bg-pty-host', '1'])).toBeNull();
    expect(matchAgent('claude', ['/Users/x/.claude/spare/abc'])).toBeNull();
    expect(matchAgent('claude', ['daemon', 'run'])).toBeNull();
    expect(matchAgent('claude', ['run', 'daemon'])).toBe('Claude Code');
    expect(exeBasename('C:\\tools\\gemini.cmd')).toBe('gemini');
  });
});

describe('parsePsOutput', () => {
  it('handles the header, truncated macOS comm, paths and spaces in args', () => {
    const text = [
      '  PID  PPID  %CPU COMM             ARGS',
      '    1     0   0.2 /sbin/launchd    /sbin/launchd',
      '  337     1   0.0 /usr/libexec/Use /usr/libexec/UserEventAgent (System)',
      '34193 34191  14.8 /opt/homebrew/bi /opt/homebrew/bin/claude --output-format stream-json --add-dir=/Users/x/Library/Application Support/orca --settings {"fastMode":false}',
      ' 5000  4000   0.0 /bin/zsh         -zsh',
      ' 6000  5000   1.5 node             node /usr/local/lib/node_modules/.bin/codex exec "do it"',
      ' 7000  5000   0.0 codex            codex',
      'garbage line',
    ].join('\n');
    const rows = parsePsOutput(text);
    expect(rows.map((r) => r.pid)).toEqual([1, 337, 34193, 5000, 6000, 7000]);
    expect(rows[0]).toEqual({ pid: 1, ppid: 0, cpu: 0.2, comm: '/sbin/launchd', args: [] });
    expect(rows[1].comm).toBe('/usr/libexec/UserEventAgent');
    expect(rows[1].args).toEqual(['(System)']);
    const claude = rows[2];
    expect(claude.comm).toBe('/opt/homebrew/bin/claude');
    expect(claude.cpu).toBe(14.8);
    expect(claude.args[0]).toBe('--output-format');
    expect(claude.args).toContain('--settings');
    expect(matchAgent(claude.comm, claude.args)).toBe('Claude Code');
    expect(rows[3]).toMatchObject({ comm: '/bin/zsh', args: [] });
    expect(rows[4]).toMatchObject({ comm: 'node', args: ['/usr/local/lib/node_modules/.bin/codex', 'exec', '"do', 'it"'] });
    expect(matchAgent(rows[4].comm, rows[4].args)).toBeNull();
    expect(rows[5]).toMatchObject({ comm: 'codex', args: [] });
  });
});

describe('windows', () => {
  it('windowsArgs are exact execFile arrays, no shell strings', async () => {
    const { windowsArgs } = await import('../src/shared/agents.js');
    const a = windowsArgs();
    expect(a.procs.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(a.cpu.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(a.procs).toHaveLength(4);
    expect(a.cpu).toHaveLength(4);
    expect(a.procs[3]).toBe('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress');
    expect(a.cpu[3]).toBe('Get-Process | Select-Object Id,CPU | ConvertTo-Json -Compress');
    for (const arg of [...a.procs, ...a.cpu]) expect(arg).not.toMatch(/powershell|cmd\.exe|&&/i);
  });

  it('parseWindowsOutput joins processes and cumulative CPU', () => {
    const procs = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 4, Name: 'claude.exe', CommandLine: '"C:\\Program Files\\claude\\claude.exe" --resume "a b"' },
      { ProcessId: 11, ParentProcessId: 10, Name: 'node.exe', CommandLine: 'node.exe server.js' },
      { ProcessId: 12, ParentProcessId: 4, Name: 'codex.exe', CommandLine: null },
    ]);
    const cpu = JSON.stringify([
      { Id: 10, CPU: 12.5 },
      { Id: 11, CPU: null },
    ]);
    const rows = parseWindowsOutput(procs, cpu);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ pid: 10, ppid: 4, cpu: 12.5, comm: 'C:\\Program Files\\claude\\claude.exe', args: ['--resume', 'a b'] });
    expect(matchAgent(rows[0].comm, rows[0].args)).toBe('Claude Code');
    expect(rows[1]).toMatchObject({ pid: 11, cpu: 0, comm: 'node.exe', args: ['server.js'] });
    expect(rows[2]).toMatchObject({ pid: 12, cpu: 0, comm: 'codex.exe', args: [] });
    // a single object (PowerShell drops the array for one row) and a BOM are fine
    expect(parseWindowsOutput('\uFEFF' + JSON.stringify({ ProcessId: 1, ParentProcessId: 0, Name: 'x' }), '')).toHaveLength(1);
    expect(parseWindowsOutput('not json', 'nope')).toEqual([]);
    expect(splitCommandLine('a "b c" d')).toEqual(['a', 'b c', 'd']);
  });

  it('cpuPercentFromCumulative converts seconds deltas to percent of one core', () => {
    expect(cpuPercentFromCumulative(10, 12.5, 5000)).toBeCloseTo(50);
    expect(cpuPercentFromCumulative(10, 15, 5000)).toBeCloseTo(100);
    expect(cpuPercentFromCumulative(10, 10, 5000)).toBe(0);
    expect(cpuPercentFromCumulative(10, 9, 5000)).toBe(0);
    expect(cpuPercentFromCumulative(1, 2, 0)).toBe(0);
  });
});

describe('stepAgents classifier', () => {
  it('start → working after sustained CPU → quiet after 20 s working then idle → exited', () => {
    // 2 low samples, then 6 busy (25 s), then 3 idle
    const { types, log, sessions } = runTrace([0, 1, 20, 30, 25, 40, 30, 20, 0, 0, 0]);
    expect(types[0]).toBe('agentStarted');
    const working = log.find((e) => e.type === 'agentWorking')!;
    expect(working.i).toBe(3); // two of the last three ≥ 8%
    const quiet = log.find((e) => e.type === 'agentQuiet')!;
    expect(quiet.i).toBe(10); // three consecutive < 3%
    expect(types.filter((t) => t === 'agentQuiet')).toHaveLength(1);
    expect(sessions[0].state).toBe('quiet');
    expect(sessions[0].alerted).toBe(true);
    expect(sessions[0].totalWorkingMs).toBeGreaterThanOrEqual(20_000);
    // the pid disappears
    const r = stepAgents(sessions, [proc(1, 0, 0, '/perch')], 2_000_000, OPTS);
    expect(r.events.map((e) => e.type)).toEqual(['agentExited']);
    expect(r.sessions).toEqual([]);
  });

  it('a short burst under 20 s never yields agentQuiet', () => {
    const { types } = runTrace([0, 20, 20, 0, 0, 0, 0, 0]);
    expect(types).toContain('agentWorking');
    expect(types).not.toContain('agentQuiet');
  });

  it('agentQuiet is once per working stretch and only after 20 s of work again', () => {
    const busy = [20, 20, 20, 20, 20, 20];
    const idle = [0, 0, 0];
    const { types } = runTrace([0, ...busy, ...idle, ...idle, ...busy, ...idle, 20, 0, 0, 0]);
    expect(types.filter((t) => t === 'agentQuiet')).toHaveLength(2);
    expect(types.filter((t) => t === 'agentWorking')).toHaveLength(2);
  });

  it('agentLongRun once at 30 min and again every 30 min', () => {
    const n = (90 * 60_000) / T + 4; // 90 minutes busy
    const { log } = runTrace(Array.from({ length: n }, () => 50));
    const long = log.filter((e) => e.type === 'agentLongRun');
    expect(long).toHaveLength(3);
    expect((long[1].i - long[0].i) * T).toBe(30 * 60_000);
    expect(log.filter((e) => e.type === 'agentQuiet')).toHaveLength(0);
  });

  it('subtree CPU is attributed to the agent root and nested agents count once', () => {
    const samples = [proc(1, 0, 0, '/perch'), proc(100, 50, 1, 'claude'), proc(101, 100, 30, 'node'), proc(102, 101, 5, 'claude', ['-p', 'sub'])];
    const roots = findAgentRoots(samples, OPTS);
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ agent: 'Claude Code', cpu: 36 });
  });
});

describe('exclusions', () => {
  it('helpers are never sessions', () => {
    const samples = [proc(1, 0, 0, '/perch'), proc(2, 1, 50, 'claude', ['--bg-spare']), proc(3, 1, 50, 'claude', ['daemon', 'run']), proc(4, 1, 50, 'claude', ['/Users/x/.claude/spare/1'])];
    expect(stepAgents([], samples, 0, OPTS).sessions).toEqual([]);
  });

  it("Perch's own brain calls (excluded pid subtree) and Perch's own subtree are ignored", () => {
    const samples = [
      proc(1, 0, 0, '/perch'),
      proc(10, 1, 60, '/opt/homebrew/bin/claude', ['-p', 'say hi']), // Perch's own child
      proc(20, 7, 0, 'zsh'),
      proc(21, 20, 60, 'claude', ['-p', 'brain']), // excluded explicitly
      proc(22, 21, 60, 'claude', ['-p', 'child of excluded']),
      proc(30, 7, 60, 'codex'),
    ];
    const r = stepAgents([], samples, 0, { excludePids: new Set([21]), selfPid: 1 });
    expect(r.sessions.map((s) => s.pid)).toEqual([30]);
    expect(r.sessions[0].agent).toBe('Codex');
  });

  it('an existing session that becomes excluded is reported as exited', () => {
    const samples = [proc(1, 0, 0, '/perch'), proc(30, 7, 60, 'codex')];
    const a = stepAgents([], samples, 0, OPTS);
    const b = stepAgents(a.sessions, samples, T, { excludePids: new Set([30]), selfPid: 1 });
    expect(b.events.map((e) => e.type)).toEqual(['agentExited']);
    expect(b.sessions).toEqual([]);
  });
});

describe('summaries', () => {
  it('summarizeAgents formats agent, state and a ~ shortened cwd', () => {
    const base: AgentSession = { key: '1:0', pid: 1, agent: 'Claude Code', startedAt: 0, state: 'working', workingSince: 0, totalWorkingMs: 0, lastCpuAt: 0, cpuWindow: [], alerted: false };
    const s = [
      { ...base, cwd: '/Users/me/Project/x' },
      { ...base, pid: 2, agent: 'Codex', state: 'quiet' as const, cwd: '/Users/me' },
      { ...base, pid: 3, agent: 'Aider', state: 'started' as const },
      { ...base, pid: 4, agent: 'Goose', state: 'quiet' as const, cwd: '/srv/app' },
    ];
    expect(summarizeAgents(s, '/Users/me')).toEqual(['Claude Code — working · ~/Project/x', 'Codex — quiet · ~', 'Aider — starting', 'Goose — quiet · /srv/app']);
    expect(summarizeAgents(s.slice(0, 1))).toEqual(['Claude Code — working · /Users/me/Project/x']);
    expect(allQuiet(s)).toBe(false);
    expect(allQuiet(s.slice(1))).toBe(true);
    expect(allQuiet([])).toBe(true);
  });
});

describe('AgentPoller', () => {
  const PS = ['  PID  PPID  %CPU COMM ARGS', '    1     0   0.0 /sbin/launchd /sbin/launchd', '  500     1   0.0 /perch /perch', '  600     1  40.0 /opt/homebrew/bin/claude /opt/homebrew/bin/claude --resume'].join('\n');

  it('ticks with execFile arrays only, resolves cwd lazily once via lsof, never throws', async () => {
    const calls: { file: string; args: string[] }[] = [];
    let t = 0;
    const poller = new AgentPoller({
      platform: 'darwin',
      selfPid: 500,
      now: () => t,
      exec: async (file, args) => {
        calls.push({ file, args });
        if (file === 'lsof') return 'p600\nfcwd\nn/Users/me/Project/perch\n';
        return PS;
      },
    });
    const events: AgentEvent[] = [];
    poller.on('event', (e: AgentEvent) => events.push(e));
    await poller.tick();
    expect(calls[0]).toEqual({ file: 'ps', args: ['-axo', 'pid,ppid,pcpu,comm,args'] });
    expect(events.map((e) => e.type)).toEqual(['agentStarted']);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.filter((c) => c.file === 'lsof')).toEqual([{ file: 'lsof', args: ['-a', '-p', '600', '-d', 'cwd', '-Fn'] }]);
    expect(poller.sessions()[0].cwd).toBe('/Users/me/Project/perch');
    t += 5000;
    await poller.tick();
    t += 5000;
    await poller.tick();
    expect(calls.filter((c) => c.file === 'lsof')).toHaveLength(1);
    expect(poller.sessions()[0]).toMatchObject({ pid: 600, state: 'working', cwd: '/Users/me/Project/perch' });
    expect(events.map((e) => e.type)).toEqual(['agentStarted', 'agentWorking']);
    // excluded pid → exited; a failing exec just skips the tick
    poller.excludePid(600);
    t += 5000;
    await poller.tick();
    expect(events.at(-1)?.type).toBe('agentExited');
    expect(poller.sessions()).toEqual([]);
    const warnings: string[] = [];
    const broken = new AgentPoller({ platform: 'linux', exec: async () => { throw new Error('no ps'); }, warn: (m) => warnings.push(m) });
    await expect(broken.tick()).resolves.toBeUndefined();
    expect(warnings[0]).toMatch(/no ps/);
    expect(parseLsofCwd('p1\nfcwd\nn/tmp/x\n')).toBe('/tmp/x');
    expect(parseLsofCwd('')).toBeNull();
  });

  it('on windows converts cumulative CPU seconds to percent between ticks', async () => {
    let t = 0;
    let cpuSeconds = 10;
    const procs = JSON.stringify([{ ProcessId: 7, ParentProcessId: 1, Name: 'claude.exe', CommandLine: 'claude.exe' }]);
    const poller = new AgentPoller({
      platform: 'win32',
      selfPid: 500,
      now: () => t,
      exec: async (file, args) => {
        expect(file).toBe('powershell.exe');
        expect(args[0]).toBe('-NoProfile');
        return args[3].startsWith('Get-Process') ? JSON.stringify([{ Id: 7, CPU: cpuSeconds }]) : procs;
      },
    });
    await poller.tick();
    expect(poller.sessions()[0].cpuWindow.at(-1)?.cpu).toBe(0);
    for (let i = 0; i < 3; i++) {
      t += 5000;
      cpuSeconds += 2.5; // 50% of a core
      await poller.tick();
    }
    const win = poller.sessions()[0].cpuWindow;
    expect(win.every((w) => Math.abs(w.cpu - 50) < 1e-6)).toBe(true);
    expect(poller.sessions()[0].state).toBe('working');
    expect(poller.sessions()[0].cwd).toBeUndefined();
  });
});

describe('agent lines', () => {
  it('triggers are in the vocabulary with batch descriptions', () => {
    for (const t of AGENT_TRIGGERS) {
      expect(TRIGGERS).toContain(t);
      expect(BATCH_TRIGGERS).toContain(t);
      expect(TRIGGER_DESC[t]).toBeTruthy();
    }
    expect(TRIGGERS.at(-1)).toBe('fallback');
    expect(TRIGGER_DESC.agentWorking).toContain('{agent}');
  });

  it('the seven shipped species have lines for each agent trigger, in the vocabulary, with allowlisted emoji', () => {
    for (const id of ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime']) expect(Object.keys(EXTRA_LINES)).toContain(id);
    for (const id of Object.keys(EXTRA_LINES)) {
      expect(SPECIES_IDS).toContain(id);
      const extra = EXTRA_LINES[id];
      const sp = getSpecies(id)!;
      for (const t of AGENT_TRIGGERS) expect(extra.filter((l) => l.trigger === t).length, `${id} ${t}`).toBeGreaterThanOrEqual(4);
      const ids = new Set<string>();
      for (const l of extra) {
        expect(ids.has(l.id), l.id).toBe(false);
        ids.add(l.id);
        expect(sp.actions, `${l.id} action`).toContain(l.action);
        expect(l.emoji.length).toBeLessThanOrEqual(1);
        for (const e of l.emoji) expect(emojiAllowlist(id), l.id).toContain(e);
      }
      // merged into the species pool
      const pool = getSeedLines(id);
      for (const l of extra) expect(pool.find((p) => p.id === l.id)).toBeTruthy();
    }
  });

  it('fillSlots substitutes {agent} and every line passes filterOutput in kid mode with a two-word agent', () => {
    expect(fillSlots('{agent} finished!', { name: 'Mochi', tap_count: 0, time_of_day: 'evening', agent: 'Claude Code' })).toBe('Claude Code finished!');
    expect(fillSlots('{agent} finished!', { name: 'Mochi', tap_count: 0, time_of_day: 'evening' })).toBe('finished!');
    const failures: string[] = [];
    for (const id of Object.keys(EXTRA_LINES)) {
      const bible = getBible(id)!;
      for (const l of EXTRA_LINES[id]) {
        for (const agent of ['Claude Code', 'Cursor Agent', 'Codex']) {
          const say = fillSlots(l.say, { name: 'Mochi', tap_count: 3, time_of_day: 'evening', agent });
          for (const kidMode of [true, false]) {
            const r = filterOutput(say, { kidMode, bannedMatch: bible.bannedMatch, inReplyToUser: true, species: id });
            if (!r.ok) failures.push(`${l.id} [${kidMode ? 'kid' : 'adult'}] ${r.reason}: ${say}`);
            else if (r.text !== say.trim()) failures.push(`${l.id} clamped: "${say}" -> "${r.text}"`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
