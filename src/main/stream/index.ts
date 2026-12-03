/**
 * Streamer mode and Twitch chat commands (docs/STREAMING.md, research item #10). Follows the settings:
 * - `streamerMode` opens the "Perch for OBS" window and mirrors the lead pet into it; the shy, meeting and
 *   quiet-hours overrides live where those gates are (pet-controller, household, watch).
 * - `twitchChat` + `twitchChannel` keep a read-only anonymous chat link; `!treat`, `!pet`, `!trick` and `!dance`
 *   run the pet's existing actions, one every 5 s at most and one per viewer every 30 s.
 */

import type { OverlayManager } from '../overlay-manager.js';
import type { SettingsStore } from '../settings-store.js';
import type { Settings } from '../../shared/settings.js';
import type { SayMessage } from '../../shared/ipc.js';
import type { ChatMessage, TwitchStatus } from '../../shared/stream/irc.js';
import { allowedSender, COMMAND_TRICK, defaultRateState, parseChatCommand, takeAction, viewerCredit, type ChatCommand } from '../../shared/stream/commands.js';
import { StreamWindow } from './window.js';
import { TwitchChat, type TwitchChatDeps } from './twitch.js';

/** The slice of the lead PetController chat commands use. */
export interface StreamPet {
  feed(): void;
  startTrick(id: string): boolean;
  randomTrick(): boolean;
  say(msg: SayMessage): void;
  /** manual quiet (or shy): chat waits */
  dnd(now?: number): boolean;
}

export interface StreamModeDeps {
  store: SettingsStore;
  overlays: OverlayManager;
  pet: StreamPet;
  preloadPath: string;
  htmlPath: string;
  demo: boolean;
  /** the Den's indicator changed (window open/closed, chat status) */
  onStatus(): void;
  /** tests: a fake socket factory and clock */
  twitch?: Partial<TwitchChatDeps>;
  now?: () => number;
}

const CREDIT: Record<ChatCommand, (who: string) => string> = {
  treat: (who) => `A treat from ${who}!`,
  pet: (who) => `${who} gave me pets!`,
  trick: (who) => `A trick for ${who}!`,
  dance: (who) => `Dancing for ${who}!`,
};

export class StreamMode {
  private win: StreamWindow | null = null;
  private readonly twitch: TwitchChat;
  private readonly rate = defaultRateState();
  private readonly offStore: () => void;
  private readonly now: () => number;

  constructor(private readonly deps: StreamModeDeps) {
    this.now = deps.now ?? Date.now;
    this.twitch = new TwitchChat({
      onStatus: () => deps.onStatus(),
      onChat: (m) => this.onChat(m),
      log: (m) => console.log('[perch twitch]', m),
      ...deps.twitch,
    });
    this.offStore = deps.store.onChange((s, changed) => {
      if (changed.some((k) => k === 'streamerMode' || k === 'streamBackground' || k === 'twitchChat' || k === 'twitchChannel')) this.sync(s);
    });
    this.sync(deps.store.get());
  }

  status(): { twitch: TwitchStatus; window: boolean } {
    return { twitch: this.twitch.current, window: !!this.win?.window };
  }

  /** Open, close or rebuild the window and the chat link to match the settings. */
  sync(s: Settings = this.deps.store.get()): void {
    const wasOpen = !!this.win?.window;
    if (s.streamerMode) {
      if (this.win && this.win.background !== s.streamBackground) this.closeWindow();
      if (!this.win) {
        const ov = this.deps.overlays;
        this.win = new StreamWindow({
          preloadPath: this.deps.preloadPath,
          htmlPath: this.deps.htmlPath,
          demo: this.deps.demo,
          background: s.streamBackground,
          getConfig: () => ov.currentConfig(),
          getSnapshot: () => ov.currentPet(),
          displays: () => ov.displays(),
          onUserClose: () => {
            this.win = null;
            this.deps.overlays.setMirror(null);
            this.deps.store.update({ streamerMode: false });
            this.deps.onStatus();
          },
        });
        ov.setMirror(this.win);
        // opened once, here: later syncs (a chat setting changed) must not pull the window in front of the Den
        this.win.open();
      }
    } else this.closeWindow();

    if (s.twitchChat && s.twitchChannel) this.twitch.connect(s.twitchChannel);
    else this.twitch.disconnect();
    if (wasOpen !== !!this.win?.window) this.deps.onStatus();
  }

  /** Bring the window to the front (the Den's "Show window" button). */
  showWindow(): void {
    this.win?.open();
    this.win?.window?.focus();
  }

  stop(): void {
    this.offStore();
    this.closeWindow();
    this.twitch.disconnect();
  }

  private closeWindow(): void {
    if (!this.win) return;
    this.deps.overlays.setMirror(null);
    this.win.close();
    this.win = null;
  }

  /** One chat line: a command, from someone allowed, within the limits → the pet acts. Everything else is ignored. */
  onChat(m: ChatMessage): void {
    const s = this.deps.store.get();
    if (!s.twitchChat) return;
    const cmd = parseChatCommand(m.text);
    if (!cmd || !allowedSender(s.twitchModsOnly, m.mod)) return;
    if (s.paused || this.deps.pet.dnd(this.now())) return;
    if (cmd === 'dance' && s.disabledTricks.includes('dance')) return;
    if (!takeAction(this.rate, m.userKey, this.now()).ok) return;
    this.run(cmd, m.login, s);
  }

  private run(cmd: ChatCommand, login: string, s: Settings): void {
    const pet = this.deps.pet;
    let ok = true;
    switch (cmd) {
      case 'treat':
        pet.feed();
        break;
      case 'trick':
        ok = pet.randomTrick();
        break;
      case 'pet':
      case 'dance':
        ok = pet.startTrick(COMMAND_TRICK[cmd]);
        break;
    }
    // the credit only for something that happened (a pet being carried does no trick)
    const who = viewerCredit(login);
    if (ok && who && s.speechBubbles) pet.say({ text: CREDIT[cmd](who) });
  }
}
