/** Multi-pet feeding: the overlay's "treat landed here" goes to the pet that was fed, not always the lead. */
import { describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/tmp', getVersion: () => '0.0.0' },
  shell: {},
  dialog: {},
  ipcMain: { on: (ch: string, fn: (...a: unknown[]) => void) => handlers.set(ch, fn), handle: vi.fn() },
}));

import { registerIpc, type IpcDeps } from '../src/main/ipc';

function setup() {
  handlers.clear();
  const lead = { fetchTarget: vi.fn() };
  const second = { fetchTarget: vi.fn() };
  const deps = {
    overlays: { displayIdFor: () => 1 },
    pet: lead,
    household: { pet: (id: string) => (id === 'p_e30c7e' ? second : undefined) },
    store: { get: () => ({}), onChange: () => () => {} },
    packs: {},
    brain: {},
  } as unknown as IpcDeps;
  registerIpc(deps);
  const sender = { id: 7, isDestroyed: () => false, mainFrame: {} as object };
  const e = { sender, senderFrame: sender.mainFrame };
  return { lead, second, send: (...a: unknown[]) => handlers.get('overlay:fetch-target')!(e, ...a) };
}

describe('overlay:fetch-target routing', () => {
  it('a companion treat goes to that companion', () => {
    const { lead, second, send } = setup();
    send(640, 'p_e30c7e');
    expect(second.fetchTarget).toHaveBeenCalledWith(640);
    expect(lead.fetchTarget).not.toHaveBeenCalled();
  });
  it('no pet id still means the lead', () => {
    const { lead, second, send } = setup();
    send(320);
    expect(lead.fetchTarget).toHaveBeenCalledWith(320);
    expect(second.fetchTarget).not.toHaveBeenCalled();
  });
  it('an unknown or malformed pet id moves nobody', () => {
    const { lead, second, send } = setup();
    send(100, 'p_zzzzzz');
    send(100, '../lead');
    expect(second.fetchTarget).not.toHaveBeenCalled();
    expect(lead.fetchTarget).toHaveBeenCalledTimes(1); // the malformed id falls back to the lead, like gestures
  });
});
