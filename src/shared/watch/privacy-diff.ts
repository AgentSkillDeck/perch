/**
 * Edge detection between two privacy samples (pure). Flaps shorter than
 * `DEBOUNCE_MS` are swallowed so a 1-poll glitch does not trigger a bubble.
 */
import { headlineApp } from './app-names.js';
import type { DeviceUser, PrivacyState } from './types.js';

export type PrivacyEdge =
  | { kind: 'micOn'; app: string; apps: DeviceUser[] }
  | { kind: 'micOff' }
  | { kind: 'cameraOn'; app: string; apps: DeviceUser[] }
  | { kind: 'cameraOff' };

/** A device must stay in its new state for this long before an edge fires. */
export const DEBOUNCE_MS = 1500;

export interface EdgeState {
  mic: boolean;
  camera: boolean;
  /** when the raw sample first disagreed with the committed state */
  micPendingSince: number | null;
  cameraPendingSince: number | null;
}

export function defaultEdgeState(): EdgeState {
  return { mic: false, camera: false, micPendingSince: null, cameraPendingSince: null };
}

/** Feed one sample; returns the committed state and any edges. */
export function diffPrivacy(prev: EdgeState, sample: PrivacyState, now: number): { state: EdgeState; edges: PrivacyEdge[] } {
  const edges: PrivacyEdge[] = [];
  const state: EdgeState = { ...prev };

  const step = (dev: 'mic' | 'camera', raw: boolean, users: DeviceUser[]) => {
    const pendingKey = dev === 'mic' ? 'micPendingSince' : 'cameraPendingSince';
    if (raw === state[dev]) {
      state[pendingKey] = null;
      return;
    }
    const since = state[pendingKey] ?? now;
    state[pendingKey] = since;
    if (now - since < DEBOUNCE_MS && since !== now) return;
    if (since === now && DEBOUNCE_MS > 0) return;
    state[dev] = raw;
    state[pendingKey] = null;
    if (raw) edges.push(dev === 'mic' ? { kind: 'micOn', app: headlineApp(users) ?? 'an app', apps: users } : { kind: 'cameraOn', app: headlineApp(users) ?? 'an app', apps: users });
    else edges.push(dev === 'mic' ? { kind: 'micOff' } : { kind: 'cameraOff' });
  };

  step('mic', sample.micInUse, sample.micUsers);
  step('camera', sample.cameraInUse, sample.cameraUsers);
  return { state, edges };
}
