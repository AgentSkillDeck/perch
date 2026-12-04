import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/main/settings-store.js';
import { migrate, pickIpcWritable } from '../src/shared/settings.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function store(): SettingsStore {
  const d = mkdtempSync(path.join(os.tmpdir(), 'perch-channel-'));
  dirs.push(d);
  return new SettingsStore(path.join(d, 'settings.json'));
}

describe('update channel: a pick is recorded, the default is not', () => {
  it('a fresh install is on stable and untouched', () => {
    const s = store();
    expect(s.get()).toMatchObject({ updateChannel: 'stable', updateChannelTouched: false });
    s.flushSync();
  });

  it('switching to beta in the Den marks it touched, and switching back keeps it touched', () => {
    const s = store();
    s.update(pickIpcWritable({ updateChannel: 'beta' }));
    expect(s.get()).toMatchObject({ updateChannel: 'beta', updateChannelTouched: true });
    s.update(pickIpcWritable({ updateChannel: 'stable' }));
    expect(s.get()).toMatchObject({ updateChannel: 'stable', updateChannelTouched: true });
    s.flushSync();
  });

  it('other writes leave the flag alone, and a renderer cannot set it directly', () => {
    const s = store();
    s.update(pickIpcWritable({ updateNotify: true, updateChannelTouched: true }));
    expect(s.get().updateChannelTouched).toBe(false);
    s.flushSync();
  });

  it('a picked beta survives a save and reload as beta', () => {
    const s = store();
    s.update({ updateChannel: 'beta' });
    expect(migrate(JSON.parse(JSON.stringify(s.get())))).toMatchObject({ updateChannel: 'beta', updateChannelTouched: true });
    s.flushSync();
  });
});
