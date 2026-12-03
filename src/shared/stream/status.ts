/** The Den's words for streamer mode and the Twitch chat link (pure). */

import type { TwitchStatus } from './irc.js';

export function twitchStatusLabel(enabled: boolean, channel: string, status: TwitchStatus | undefined): string {
  if (!enabled) return 'Off';
  if (!channel) return 'Add your channel name to connect.';
  switch (status) {
    case 'connected':
      return `Connected to #${channel}`;
    case 'reconnecting':
      return 'Reconnecting… (it keeps trying quietly)';
    case 'connecting':
      return `Connecting to #${channel}…`;
    default:
      return 'Starting…';
  }
}

/** The note next to "Shy in meetings" while streamer mode overrides it. */
export const SHY_OVERRIDDEN = 'Streamer mode is on, so shy mode is off: the pet stays on stream with the camera on.';
