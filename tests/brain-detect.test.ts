import { describe, it, expect, beforeEach } from 'vitest';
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
  it('prepends the executable dir once', () => {
    const p = augmentedPath('/opt/homebrew/bin/claude', '/usr/bin:/bin');
    expect(p.split(':')[0]).toBe('/opt/homebrew/bin');
    expect(p.split(':').filter((x) => x === '/opt/homebrew/bin')).toHaveLength(1);
    expect(augmentedPath('/opt/homebrew/bin/claude', '/opt/homebrew/bin:/usr/bin').split(':').filter((x) => x === '/opt/homebrew/bin')).toHaveLength(1);
  });
});
