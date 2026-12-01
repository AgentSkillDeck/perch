import { describe, expect, it } from 'vitest';
import { screenShareLikely } from '../../src/shared/watch/meeting.js';
import { toDeviceUser } from '../../src/shared/watch/app-names.js';
import type { PrivacyState } from '../../src/shared/watch/types.js';

function state(over: Partial<PrivacyState>): PrivacyState {
  return { micInUse: false, cameraInUse: false, micUsers: [], cameraUsers: [], micMuted: null, at: 0, ...over };
}

describe('screenShareLikely', () => {
  it('nothing in use → not likely', () => {
    expect(screenShareLikely(state({}), ['Zoom'])).toEqual({ likely: false, app: null });
  });

  it('a meeting app on the mic while running → likely', () => {
    const p = state({ micInUse: true, micUsers: [toDeviceUser('us.zoom.xos')] });
    expect(screenShareLikely(p, ['Finder', 'Zoom'])).toEqual({ likely: true, app: 'Zoom' });
  });

  it('a stale meeting-app entry that is not running → not likely', () => {
    const p = state({ micInUse: true, micUsers: [toDeviceUser('C:#Program Files#Zoom#bin#Zoom.exe')] });
    expect(screenShareLikely(p, ['Explorer'])).toEqual({ likely: false, app: null });
  });

  it('no running-app list → the device user alone decides', () => {
    const p = state({ cameraInUse: true, cameraUsers: [toDeviceUser('com.microsoft.teams2')] });
    expect(screenShareLikely(p, null)).toEqual({ likely: true, app: 'Teams' });
  });

  it('a non-meeting app (Photo Booth, OBS) → not likely', () => {
    const p = state({ cameraInUse: true, cameraUsers: [toDeviceUser('com.apple.PhotoBooth')] });
    expect(screenShareLikely(p, ['Photo Booth', 'Zoom']).likely).toBe(false);
  });

  it('a browser counts only with a meeting-site window', () => {
    const p = state({ micInUse: true, micUsers: [toDeviceUser('com.google.Chrome.helper')] });
    expect(screenShareLikely(p, ['Chrome'], null).likely).toBe(false);
    expect(screenShareLikely(p, ['Chrome'], ['GitHub - perch']).likely).toBe(false);
    expect(screenShareLikely(p, ['Chrome'], ['Meet - abc-defg-hij - Google Chrome'])).toEqual({ likely: true, app: 'Chrome (meeting)' });
    expect(screenShareLikely(p, ['Chrome'], ['Standup | Microsoft Teams - teams.microsoft.com']).likely).toBe(true);
  });

  it('Slack huddle, Discord, FaceTime, Webex, Skype are meeting apps', () => {
    for (const id of ['com.tinyspeck.slackmacgap', 'com.hnc.Discord', 'com.apple.FaceTime', 'com.cisco.webexmeetingsapp', 'com.skype.skype']) {
      const p = state({ micInUse: true, micUsers: [toDeviceUser(id)] });
      expect(screenShareLikely(p, null).likely, id).toBe(true);
    }
  });
});
