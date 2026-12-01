import { describe, it, expect, beforeEach } from 'vitest';
import { delimiter, dirname, join } from 'node:path';
import { findExecutable, rescan, augmentedPath, type DetectOptions } from '../src/main/brain/detect.js';

type Call = { cmd: string; args: string[] };

function mock(opts: { shellOut?: string; shellCode?: number; existing?: string[]; npmPrefix?: string; platform?: NodeJS.Platform }) {
  const calls: Call[] = [];
  const existing = new Set(opts.existing ?? []);
  const o: DetectOptions = {
    platform: opts.platform ?? 'darwin',
    home: '/Users/t',
    env: { SHELL: '/bin/zsh', APPDATA: 'C:\\Users\\t\\AppData\\Roaming' },
    run: async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'npm' || cmd === 'npm.cmd') return { stdout: (opts.npmPrefix ?? '') + '\n', code: opts.npmPrefix ? 0 : 1 };
      return { stdout: opts.shellOut ?? '', code: opts.shellCode ?? (opts.shellOut ? 0 : 1) };
    },
    exists: async (p) => existing.has(p),
  };
  return { o, calls };
}

beforeEach(() => rescan());

describe('findExecutable', () => {
  it('finds via the login shell', async () => {
    const { o, calls } = mock({ shellOut: '/opt/homebrew/bin/claude\n', existing: ['/opt/homebrew/bin/claude'] });
    expect(await findExecutable('claude', o)).toBe('/opt/homebrew/bin/claude');
    expect(calls[0]).toEqual({ cmd: '/bin/zsh', args: ['-lc', 'command -v claude'] });
    expect(calls).toHaveLength(1);
  });

  it('ignores alias/function output from the shell and falls back', async () => {
    const { o } = mock({ shellOut: 'claude: aliased to something\n', shellCode: 0, existing: ['/usr/local/bin/claude'] });
    expect(await findExecutable('claude', o)).toBe('/usr/local/bin/claude');
  });

  it('finds via a fallback dir when the shell has nothing', async () => {
    const { o, calls } = mock({ existing: ['/Users/t/.claude/local/claude'] });
    expect(await findExecutable('claude', o)).toBe('/Users/t/.claude/local/claude');
    expect(calls.some((c) => c.cmd === 'npm' && c.args.join(' ') === 'prefix -g')).toBe(true);
  });

  it('uses npm prefix -g as a fallback dir', async () => {
    const { o } = mock({ npmPrefix: '/Users/t/.nvm/versions/node/v22/', existing: ['/Users/t/.nvm/versions/node/v22/bin/codex'] });
    expect(await findExecutable('codex', o)).toBe('/Users/t/.nvm/versions/node/v22/bin/codex');
  });

  it('returns null when not found', async () => {
    const { o } = mock({});
    expect(await findExecutable('gemini', o)).toBeNull();
  });

  it('rejects suspicious names', async () => {
    const { o, calls } = mock({});
    expect(await findExecutable('claude; rm -rf /', o)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('uses `where` on Windows and checks .cmd in %APPDATA%\\npm', async () => {
    const m1 = mock({ platform: 'win32', shellOut: 'C:\\tools\\claude.exe\r\n', existing: ['C:\\tools\\claude.exe'] });
    expect(await findExecutable('claude', m1.o)).toBe('C:\\tools\\claude.exe');
    expect(m1.calls[0]).toEqual({ cmd: 'where', args: ['claude'] });
    rescan();
    const m2 = mock({ platform: 'win32', existing: ['C:\\Users\\t\\AppData\\Roaming\\npm\\codex.cmd'] });
    expect(await findExecutable('codex', m2.o)).toBe('C:\\Users\\t\\AppData\\Roaming\\npm\\codex.cmd');
  });

  it('caches results until rescan()', async () => {
    const m = mock({ shellOut: '/opt/homebrew/bin/claude\n', existing: ['/opt/homebrew/bin/claude'] });
    await findExecutable('claude', m.o);
    await findExecutable('claude', m.o);
    expect(m.calls).toHaveLength(1);
    const miss = mock({});
    expect(await findExecutable('claude', miss.o)).toBe('/opt/homebrew/bin/claude'); // cached, mock not consulted
    expect(miss.calls).toHaveLength(0);
    rescan();
    expect(await findExecutable('claude', miss.o)).toBeNull();
    expect(miss.calls.length).toBeGreaterThan(0);
  });
});

describe('augmentedPath', () => {
  it('prepends the executable dir once (PATH delimiter is the platform one)', () => {
    const d = delimiter;
    const exe = join('/opt/homebrew/bin', 'claude');
    const dir = dirname(exe);
    const p = augmentedPath(exe, ['/usr/bin', '/bin'].join(d));
    expect(p.split(d)[0]).toBe(dir);
    expect(p.split(d).filter((x) => x === dir)).toHaveLength(1);
    expect(augmentedPath(exe, [dir, '/usr/bin'].join(d)).split(d).filter((x) => x === dir)).toHaveLength(1);
  });
});

describe('review H3: Windows shims', () => {
  it('firstPathLine skips the extensionless sh script `where` lists first and keeps .exe/.cmd', async () => {
    const { firstPathLine, parseCmdShim } = await import('../src/main/brain/detect.js');
    const out = 'C:\\Users\\t\\AppData\\Roaming\\npm\\claude\r\nC:\\Users\\t\\AppData\\Roaming\\npm\\claude.cmd\r\nC:\\Users\\t\\AppData\\Roaming\\npm\\claude.ps1\r\n';
    expect(firstPathLine(out, 'win32')).toBe('C:\\Users\\t\\AppData\\Roaming\\npm\\claude.cmd');
    expect(firstPathLine('C:\\tools\\claude\r\n', 'win32')).toBeNull();
    expect(firstPathLine('/opt/homebrew/bin/claude\n', 'darwin')).toBe('/opt/homebrew/bin/claude');
    const shim = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
    expect(parseCmdShim(shim)).toBe('node_modules\\@anthropic-ai\\claude-code\\cli.js');
    expect(parseCmdShim('@echo off\r\nsomething.exe %*')).toBeNull();
    expect(parseCmdShim('"%dp0%\\..\\evil.js"')).toBeNull();
  });

  it('resolveLaunch turns a .cmd shim into node.exe + script and leaves .exe alone', async () => {
    const { resolveLaunch, rescan } = await import('../src/main/brain/detect.js');
    rescan();
    const o = {
      platform: 'win32' as const,
      run: async (cmd: string) => ({ stdout: cmd === 'where' ? 'C:\\Program Files\\nodejs\\node.exe\r\n' : '', code: 0 }),
      exists: async (p: string) => p.endsWith('node.exe'),
      readText: async () => '"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
    };
    const r = await resolveLaunch('C:\\Users\\t\\AppData\\Roaming\\npm\\codex.cmd', o);
    expect(r).toEqual({ file: 'C:\\Program Files\\nodejs\\node.exe', prefixArgs: ['C:\\Users\\t\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'] });
    expect(await resolveLaunch('C:\\tools\\claude.exe', o)).toEqual({ file: 'C:\\tools\\claude.exe', prefixArgs: [] });
    expect(await resolveLaunch('/opt/homebrew/bin/claude', { platform: 'darwin' })).toEqual({ file: '/opt/homebrew/bin/claude', prefixArgs: [] });
    rescan();
  });

  it('never prefers the extensionless script in the well-known dirs', async () => {
    const { findExecutable, rescan } = await import('../src/main/brain/detect.js');
    rescan();
    const existing = new Set(['C:\\Users\\t\\AppData\\Roaming\\npm\\gemini', 'C:\\Users\\t\\AppData\\Roaming\\npm\\gemini.cmd']);
    const o = { platform: 'win32' as const, env: { APPDATA: 'C:\\Users\\t\\AppData\\Roaming' }, run: async () => ({ stdout: '', code: 1 }), exists: async (p: string) => existing.has(p) };
    expect(await findExecutable('gemini', o)).toBe('C:\\Users\\t\\AppData\\Roaming\\npm\\gemini.cmd');
    rescan();
  });
});
