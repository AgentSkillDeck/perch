/**
 * The Den's Streaming pane and the streamer-mode indicator (docs/STREAMING.md). Kept out of main.ts: main.ts calls
 * renderStream on every snapshot and wireStream once.
 */
import type { SettingsApi, SettingsSnapshot } from '../../shared/ipc.js';
import type { Settings } from '../../shared/settings.js';
import { sanitizeChannel } from '../../shared/stream/irc.js';
import { guestsStatusLabel, SHY_OVERRIDDEN, twitchStatusLabel } from '../../shared/stream/status.js';
import { GUEST_MAX_ON_SCREEN } from '../../shared/stream/guests.js';
import { STREAM_BACKGROUNDS, type StreamBackground } from '../../shared/stream/view.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const BG_LABELS: Record<StreamBackground, string> = { green: 'Green', transparent: 'Transparent' };
const SHY_HELP = 'Hides while your camera or screen share is on.';
const CHANNEL_HELP = 'Your Twitch name or channel link.';

let current: Settings | null = null;

export function renderStream(next: SettingsSnapshot): void {
  const s = next.settings;
  current = s;
  $<HTMLInputElement>('streamerMode').checked = s.streamerMode;
  $<HTMLInputElement>('twitchChat').checked = s.twitchChat;
  $<HTMLInputElement>('twitchModsOnly').checked = s.twitchModsOnly;
  $<HTMLInputElement>('twitchGuests').checked = s.twitchGuests;
  const guests = next.stream?.guests ?? 0;
  $('twitchGuestsStatus').textContent = guestsStatusLabel({ enabled: s.twitchGuests, chat: s.twitchChat, streamerMode: s.streamerMode, count: guests, chatOff: !!next.stream?.guestsOff, max: GUEST_MAX_ON_SCREEN });
  $<HTMLButtonElement>('streamClearGuests').disabled = guests === 0;
  $<HTMLButtonElement>('streamShow').disabled = !s.streamerMode;

  const seg = $('streamBackground');
  seg.replaceChildren(
    ...STREAM_BACKGROUNDS.map((bg) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'radio';
      b.setAttribute('aria-checked', String(bg === s.streamBackground));
      b.textContent = BG_LABELS[bg];
      b.addEventListener('click', () => {
        if (current && current.streamBackground !== bg) setter?.({ streamBackground: bg });
      });
      return b;
    }),
  );

  const ch = $<HTMLInputElement>('twitchChannel');
  if (document.activeElement !== ch) ch.value = s.twitchChannel;
  $('twitchHelp').textContent = s.kidMode ? 'Viewers type !treat or !pet; read-only, and asks a grown-up first.' : 'Viewers type !treat, !pet, !trick or !dance; read-only, no login.';
  $('twitchStatus').textContent = twitchStatusLabel(s.twitchChat, s.twitchChannel, next.stream?.twitch);
  $('twitchStatus').dataset.state = s.twitchChat ? next.stream?.twitch ?? 'off' : 'off';

  // the indicator: always visible in the sidebar while streamer mode is on, and on the shy row it overrides
  $('streamPill').hidden = !s.streamerMode;
  $('shyHelp').textContent = s.streamerMode ? SHY_OVERRIDDEN : SHY_HELP;
}

let setter: ((p: Partial<Settings>) => void) | null = null;

export function wireStream(api: SettingsApi, set: (p: Partial<Settings>) => void, showPane: (id: string) => void): void {
  setter = set;
  for (const key of ['streamerMode', 'twitchChat', 'twitchModsOnly', 'twitchGuests'] as const) {
    $<HTMLInputElement>(key).addEventListener('change', (e) => set({ [key]: (e.target as HTMLInputElement).checked }));
  }
  const ch = $<HTMLInputElement>('twitchChannel');
  const note = $('twitchChannelNote');
  const commit = () => {
    const raw = ch.value.trim();
    const clean = sanitizeChannel(raw);
    if (raw && !clean) {
      note.textContent = 'That doesn’t look like a Twitch name: 3–25 letters, digits or _.';
      return;
    }
    note.textContent = CHANNEL_HELP;
    ch.value = clean;
    if (current && clean !== current.twitchChannel) set({ twitchChannel: clean });
  };
  ch.addEventListener('change', commit);
  ch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
  });
  $('streamShow').addEventListener('click', () => api.showStreamWindow());
  $('streamClearGuests').addEventListener('click', () => api.clearStreamGuests());
  $('streamDocs').addEventListener('click', () => api.openDocs('streaming'));
  $('streamPill').addEventListener('click', () => showPane('stream'));
}
