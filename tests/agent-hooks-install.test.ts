import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeSettingsPath, hookCommand, hooksStatus, installHooks, perchGroups, shQuote, stripPerch, uninstallHooks, HOOK_MARKER } from '../src/main/agents/hooks-install';

const CMD = `test -x '/Applications/Perch.app/Contents/MacOS/Perch' && ELECTRON_RUN_AS_NODE=1 '/x' '/u/agent-hooks/${HOOK_MARKER}' || true`;
const NOW = new Date(2026, 11, 5, 14, 3, 9).getTime();

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'perch-hooks-'));
}
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const backups = (dir: string) => readdirSync(dir).filter((n) => n.includes('.perch-backup-'));

/** A settings file like a real one: other tools' hooks on the same events Perch uses. */
const OTHERS = {
  model: 'opus',
  permissions: { allow: ['Bash(npm test)'] },
  hooks: {
    PermissionRequest: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/opt/other/approve.sh', timeout: 30 }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'afplay /System/Library/Sounds/Glass.aiff' }] }],
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo pre' }] }],
  },
  theme: 'dark',
};

describe('agent hooks installer', () => {
  it('creates the file when there is none, with no backup', async () => {
    const dir = tmp();
    const f = join(dir, 'sub', 'settings.json');
    const r = await installHooks(f, CMD, NOW);
    expect(r.backupPath).toBeNull();
    const s = read(f);
    expect(Object.keys(s.hooks).sort()).toEqual(['Notification', 'PermissionRequest', 'SessionEnd', 'Stop', 'UserPromptSubmit']);
    expect(s.hooks.PermissionRequest[0]).toEqual({ matcher: '*', hooks: [{ type: 'command', command: CMD, timeout: 180 }] });
    // only the permission hook waits; the rest never slow Claude Code down
    for (const e of ['Notification', 'Stop', 'UserPromptSubmit', 'SessionEnd']) expect(s.hooks[e][0].hooks[0].async).toBe(true);
    expect(await hooksStatus(f)).toBe('installed');
  });

  it('treats an empty file as empty settings and backs it up', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, '  \n');
    const r = await installHooks(f, CMD, NOW);
    expect(r.backupPath).toBe(`${f}.perch-backup-20261205-140309`);
    expect(readFileSync(r.backupPath!, 'utf8')).toBe('  \n');
    expect(read(f).hooks.Stop).toHaveLength(1);
  });

  it('refuses a file it cannot parse and leaves it exactly as it was', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    const bad = '{ "hooks": { oops ';
    writeFileSync(f, bad);
    await expect(installHooks(f, CMD, NOW)).rejects.toMatchObject({ code: 'unreadable' });
    await expect(uninstallHooks(f, NOW)).rejects.toMatchObject({ code: 'unreadable' });
    expect(readFileSync(f, 'utf8')).toBe(bad);
    expect(backups(dir)).toEqual([]);
    expect(await hooksStatus(f)).toBe('unreadable');
  });

  it('refuses hooks of an unexpected shape', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, JSON.stringify({ hooks: [] }));
    await expect(installHooks(f, CMD, NOW)).rejects.toMatchObject({ code: 'bad-shape' });
    writeFileSync(f, JSON.stringify({ hooks: { Stop: 'nope' } }));
    await expect(installHooks(f, CMD, NOW)).rejects.toMatchObject({ code: 'bad-shape' });
    expect(read(f)).toEqual({ hooks: { Stop: 'nope' } });
  });

  it("appends after other tools' hooks and never touches them", async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, JSON.stringify(OTHERS, null, 2));
    await installHooks(f, CMD, NOW);
    const s = read(f);
    expect(s.model).toBe('opus');
    expect(s.permissions).toEqual(OTHERS.permissions);
    expect(s.hooks.PermissionRequest[0]).toEqual(OTHERS.hooks.PermissionRequest[0]);
    expect(s.hooks.PermissionRequest[1].hooks[0].command).toBe(CMD);
    expect(s.hooks.Stop[0]).toEqual(OTHERS.hooks.Stop[0]);
    expect(s.hooks.PreToolUse).toEqual(OTHERS.hooks.PreToolUse);
    // key order kept: Perch's new events go after the existing ones
    expect(Object.keys(s)).toEqual(Object.keys(OTHERS));
  });

  it('is idempotent: a second install replaces its own entries, not adds more', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, JSON.stringify(OTHERS));
    await installHooks(f, CMD, NOW);
    await installHooks(f, CMD.replace("'/x'", "'/y'"), NOW + 1000);
    const s = read(f);
    expect(s.hooks.PermissionRequest).toHaveLength(2);
    expect(s.hooks.Stop).toHaveLength(2);
    expect(s.hooks.PermissionRequest[1].hooks[0].command).toContain("'/y'");
  });

  it('install then uninstall gives back the original settings exactly, with backups of each step', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    const original = JSON.stringify(OTHERS, null, 2) + '\n';
    writeFileSync(f, original);
    const a = await installHooks(f, CMD, NOW);
    expect(readFileSync(a.backupPath!, 'utf8')).toBe(original);
    const r = await uninstallHooks(f, NOW + 5000);
    expect(r.removed).toBe(5);
    expect(read(f)).toEqual(OTHERS);
    expect(readFileSync(f, 'utf8')).toBe(original);
    expect(Object.keys(read(r.backupPath!).hooks)).toContain('UserPromptSubmit');
    expect(backups(dir)).toHaveLength(2);
    expect(await hooksStatus(f)).toBe('absent');
  });

  it('removes the hooks key it added when nothing else is left', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, JSON.stringify({ theme: 'light' }));
    await installHooks(f, CMD, NOW);
    await uninstallHooks(f, NOW + 1000);
    expect(read(f)).toEqual({ theme: 'light' });
  });

  it("keeps someone else's handler that shares a group with Perch's", () => {
    const s = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }, { type: 'command', command: CMD }] }] } };
    expect(stripPerch(s)).toBe(1);
    expect(s).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  });

  it('uninstall with nothing of Perch in the file writes nothing and makes no backup', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    const text = JSON.stringify(OTHERS);
    writeFileSync(f, text);
    const r = await uninstallHooks(f, NOW);
    expect(r).toMatchObject({ removed: 0, backupPath: null });
    expect(readFileSync(f, 'utf8')).toBe(text);
    expect(backups(dir)).toEqual([]);
    expect((await uninstallHooks(join(dir, 'missing.json'), NOW)).removed).toBe(0);
  });

  it('reports a partial install (someone removed one of the events)', async () => {
    const dir = tmp();
    const f = join(dir, 'settings.json');
    await installHooks(f, CMD, NOW);
    const s = read(f);
    delete s.hooks.Stop;
    writeFileSync(f, JSON.stringify(s));
    expect(await hooksStatus(f)).toBe('partial');
  });

  it("keeps the file's permissions", async () => {
    if (process.platform === 'win32') return;
    const dir = tmp();
    const f = join(dir, 'settings.json');
    writeFileSync(f, '{}');
    chmodSync(f, 0o600);
    await installHooks(f, CMD, NOW);
    expect(statSync(f).mode & 0o777).toBe(0o600);
  });

  it('every event Perch installs carries the marker, so uninstall can find all of them', () => {
    for (const g of Object.values(perchGroups(CMD))) expect(g.hooks[0].command).toContain(HOOK_MARKER);
  });
});

describe('hook command', () => {
  it('quotes paths with spaces and apostrophes', () => {
    expect(shQuote("/a b/it's")).toBe(`'/a b/it'\\''s'`);
    const c = hookCommand('/Applications/Perch.app/Contents/MacOS/Perch', "/Users/me/Library/Application Support/Perch/agent-hooks/perch-agent-hook.cjs");
    expect(c).toBe(`test -x '/Applications/Perch.app/Contents/MacOS/Perch' && exec env ELECTRON_RUN_AS_NODE=1 '/Applications/Perch.app/Contents/MacOS/Perch' '/Users/me/Library/Application Support/Perch/agent-hooks/perch-agent-hook.cjs' || true`);
  });

  it('refuses a translocated app (that path disappears)', () => {
    expect(() => hookCommand('/private/var/folders/x/AppTranslocation/ABC/d/Perch.app/Contents/MacOS/Perch', '/s.cjs')).toThrow(/Applications/);
  });

  it("finds Claude Code's settings: test override, then CLAUDE_CONFIG_DIR, then ~/.claude", () => {
    expect(claudeSettingsPath({ PERCH_CLAUDE_SETTINGS: '/t/s.json', CLAUDE_CONFIG_DIR: '/c' }, '/h')).toBe('/t/s.json');
    expect(claudeSettingsPath({ CLAUDE_CONFIG_DIR: '/c' }, '/h')).toBe(join('/c', 'settings.json'));
    expect(claudeSettingsPath({}, '/h')).toBe(join('/h', '.claude', 'settings.json'));
  });
});
