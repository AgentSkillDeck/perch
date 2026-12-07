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
export const SHY_OVERRIDDEN = 'Off while streamer mode is on.';

/** The Den's line under "Guests on stream": who is there, or why nobody can come. */
export function guestsStatusLabel(o: { enabled: boolean; chat: boolean; streamerMode: boolean; count: number; chatOff: boolean; max: number }): string {
  if (!o.enabled) return 'Off';
  if (!o.streamerMode) return 'Guests visit the Perch for OBS window: turn on Streamer mode.';
  if (!o.chat) return 'Turn on Chat commands so viewers can send a guest.';
  if (o.chatOff) return 'Paused from chat by a moderator (!perch on brings them back).';
  if (o.count === 0) return 'None right now.';
  return `${o.count} of ${o.max} on stream now.`;
}
