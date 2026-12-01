import { describe, expect, it } from 'vitest';
import { defaultShy, isShy, RETURN_DELAY_MS, stepShy } from '../../src/shared/watch/shy.js';
import { defaultEdgeState, DEBOUNCE_MS, diffPrivacy } from '../../src/shared/watch/privacy-diff.js';
import { toDeviceUser } from '../../src/shared/watch/app-names.js';
import type { PrivacyState } from '../../src/shared/watch/types.js';

const T0 = 1_700_000_000_000;
const on = { enabled: true, cameraOn: false, screenShareLikely: false };

describe('shy state machine', () => {
  it('hides on camera, comes back RETURN_DELAY after it clears', () => {
    let r = stepShy(defaultShy(), { ...on, cameraOn: true }, T0);
    expect(r.transition).toEqual({ hide: true, reason: 'camera' });
    expect(isShy(r.state)).toBe(true);
    r = stepShy(r.state, { ...on, cameraOn: true }, T0 + 1000);
    expect(r.transition).toBeNull();
    r = stepShy(r.state, on, T0 + 2000);
    expect(r.transition).toBeNull();
    expect(r.state.phase).toBe('returning');
    expect(isShy(r.state)).toBe(true); // still quiet while returning
    r = stepShy(r.state, on, T0 + 2000 + RETURN_DELAY_MS - 1);
    expect(r.transition).toBeNull();
    r = stepShy(r.state, on, T0 + 2000 + RETURN_DELAY_MS);
    expect(r.transition).toEqual({ show: true });
    expect(r.state).toEqual(defaultShy());
  });

  it('a camera flap during the return cancels the comeback without a second hide', () => {
    let r = stepShy(defaultShy(), { ...on, screenShareLikely: true }, T0);
    expect(r.transition).toEqual({ hide: true, reason: 'screenShare' });
    r = stepShy(r.state, on, T0 + 1000);
    expect(r.state.phase).toBe('returning');
    r = stepShy(r.state, { ...on, cameraOn: true }, T0 + 5000);
    expect(r.transition).toBeNull();
    expect(r.state.phase).toBe('hiding');
  });

  it('setting off → never hides; switching off while hidden shows right away', () => {
    expect(stepShy(defaultShy(), { enabled: false, cameraOn: true, screenShareLikely: true }, T0).transition).toBeNull();
    const hidden = stepShy(defaultShy(), { ...on, cameraOn: true }, T0).state;
    const r = stepShy(hidden, { enabled: false, cameraOn: true, screenShareLikely: false }, T0 + 1);
    expect(r.transition).toEqual({ show: true });
    expect(r.state.phase).toBe('visible');
  });

  it('screen share outranks camera as the reason', () => {
    const r = stepShy(defaultShy(), { enabled: true, cameraOn: true, screenShareLikely: true }, T0);
    expect(r.transition).toEqual({ hide: true, reason: 'screenShare' });
  });
});

function sample(mic: boolean, cam: boolean, at: number): PrivacyState {
  return { micInUse: mic, cameraInUse: cam, micUsers: mic ? [toDeviceUser('us.zoom.xos')] : [], cameraUsers: cam ? [toDeviceUser('com.microsoft.teams2')] : [], micMuted: null, at };
}

describe('privacy edge detection', () => {
  it('debounces a one-poll glitch and names the app', () => {
    let r = diffPrivacy(defaultEdgeState(), sample(true, false, T0), T0);
    expect(r.edges).toEqual([]); // pending
    r = diffPrivacy(r.state, sample(false, false, T0 + 1000), T0 + 1000);
    expect(r.edges).toEqual([]); // glitch cleared
    r = diffPrivacy(r.state, sample(true, false, T0 + 4000), T0 + 4000);
    r = diffPrivacy(r.state, sample(true, false, T0 + 4000 + DEBOUNCE_MS), T0 + 4000 + DEBOUNCE_MS);
    expect(r.edges).toEqual([{ kind: 'micOn', app: 'Zoom', apps: [toDeviceUser('us.zoom.xos')] }]);
    r = diffPrivacy(r.state, sample(true, true, T0 + 8000), T0 + 8000);
    r = diffPrivacy(r.state, sample(true, true, T0 + 12000), T0 + 12000);
    expect(r.edges.map((e) => e.kind)).toEqual(['cameraOn']);
    r = diffPrivacy(r.state, sample(false, false, T0 + 16000), T0 + 16000);
    r = diffPrivacy(r.state, sample(false, false, T0 + 20000), T0 + 20000);
    expect(r.edges.map((e) => e.kind)).toEqual(['micOff', 'cameraOff']);
  });
});
