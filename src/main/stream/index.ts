/**
 * Streamer mode and Twitch chat commands (docs/STREAMING.md, research item #10). Follows the settings:
 * - `streamerMode` opens the "Perch for OBS" window and mirrors the lead pet into it; the shy, meeting and
 *   quiet-hours overrides live where those gates are (pet-controller, household, watch).
 * - `twitchChat` + `twitchChannel` keep a read-only anonymous chat link; `!treat`, `!pet`, `!trick` and `!dance`
 *   run the pet's existing actions, one every 5 s at most and one per viewer every 30 s.
 * - `twitchGuests` lets `!perch` drop the viewer's own small pet into the window for a minute
 *   (src/shared/stream/guests.ts): this class keeps the roster and its one timer, the window draws them.
 */

import type { OverlayManager } from '../overlay-manager.js';
import type { SettingsStore } from '../settings-store.js';
import type { Settings } from '../../shared/settings.js';
import type { SayMessage } from '../../shared/ipc.js';
import type { ChatMessage, TwitchStatus } from '../../shared/stream/irc.js';
import { allowedSender, COMMAND_TRICK, defaultRateState, parseChatCommand, takeAction, viewerCredit, type ChatCommand } from '../../shared/stream/commands.js';
import { clearGuests, defaultGuestRoster, expireGuests, guestViews, nextGuestExpiry, parseGuestCommand, requestGuest, type GuestLimits, type GuestsMessage } from '../../shared/stream/guests.js';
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
  /** tests: the guests' expiry timer, and what the stream window is sent */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  onGuests?: (msg: GuestsMessage) => void;
  /** the guest limits (PERCH_DEBUG_GUESTS in an unpackaged build, and tests); the defaults are in stream/guests.ts */
  guestLimits?: GuestLimits;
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
  private readonly roster = defaultGuestRoster();
  private guestTimer: unknown = null;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(private readonly deps: StreamModeDeps) {
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
    this.clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
    this.twitch = new TwitchChat({
      onStatus: () => deps.onStatus(),
      onChat: (m) => this.onChat(m),
      log: (m) => console.log('[perch twitch]', m),
      ...deps.twitch,
    });
    this.offStore = deps.store.onChange((s, changed) => {
      if (changed.some((k) => k === 'streamerMode' || k === 'streamBackground' || k === 'twitchChat' || k === 'twitchChannel')) this.sync(s);
      // the streamer's own switch starts fresh: a moderator's `!perch off` does not outlive it
      if (changed.includes('twitchGuests') && this.roster.chatOff) {
        this.roster.chatOff = false;
        deps.onStatus();
      }
      // another channel's viewers do not stay on, and neither does its moderator's `!perch off`
      if (changed.includes('twitchChannel')) {
        this.dismissGuests(false);
        if (this.roster.chatOff) {
          this.roster.chatOff = false;
          deps.onStatus();
        }
      }
      if (changed.some((k) => k === 'streamerMode' || k === 'twitchChat' || k === 'twitchGuests' || k === 'paused' || k === 'dndUntil')) this.syncGuests(s);
    });
    this.sync(deps.store.get());
  }

  status(): { twitch: TwitchStatus; window: boolean; guests: number; guestsOff: boolean } {
    return { twitch: this.twitch.current, window: !!this.win?.window, guests: this.roster.guests.length, guestsOff: this.roster.chatOff };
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
          getGuests: () => ({ guests: guestViews(this.roster) }),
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
    this.dismissGuests(true);
    this.closeWindow();
    this.twitch.disconnect();
  }

  // ---- guest pets ----

  /** May guests be in the window at all right now? Streamer mode and both chat switches on, not paused, not in Quiet. */
  private guestsAllowed(s: Settings): boolean {
    return s.streamerMode && s.twitchChat && s.twitchGuests && !s.paused && !this.deps.pet.dnd(this.now());
  }

  /** A setting changed: guests leave as soon as they are no longer allowed (at once when paused or the window goes). */
  private syncGuests(s: Settings): void {
    if (!this.guestsAllowed(s)) this.dismissGuests(s.paused || !s.streamerMode);
  }

  /** The Den's "Clear guests" button, a moderator's `!perch off`, or a switch going off. Cooldowns are kept. */
  clearGuests(): void {
    this.dismissGuests(false);
  }

  private dismissGuests(instant: boolean): void {
    if (this.guestTimer !== null) this.clearTimer(this.guestTimer);
    this.guestTimer = null;
    if (clearGuests(this.roster) > 0) this.pushGuests(instant);
  }

  private pushGuests(instant = false): void {
    const msg: GuestsMessage = { guests: guestViews(this.roster), ...(instant ? { instant: true } : {}) };
    this.win?.guests(msg);
    this.deps.onGuests?.(msg);
    this.armGuestTimer();
    this.deps.onStatus();
  }

  /** One timer, for the next guest due to leave; none at all with nobody in the window. */
  private armGuestTimer(): void {
    if (this.guestTimer !== null) this.clearTimer(this.guestTimer);
    this.guestTimer = null;
    const at = nextGuestExpiry(this.roster);
    if (at === null) return;
    this.guestTimer = this.setTimer(() => {
      this.guestTimer = null;
      const s = this.deps.store.get();
      // Quiet can start by the clock (dndUntil set earlier is already covered; this catches anything else)
      if (!this.guestsAllowed(s)) this.dismissGuests(s.paused || !s.streamerMode);
      else if (expireGuests(this.roster, this.now()) > 0) this.pushGuests();
      else this.armGuestTimer();
    }, Math.max(50, at - this.now()));
  }

  /** `!perch`, `!perch off`, `!perch on`. Extra or disallowed requests are dropped without a word. */
  private onGuestCommand(cmd: 'join' | 'on' | 'off', m: ChatMessage, s: Settings): void {
    if (!s.twitchGuests) return;
    if (cmd === 'off' || cmd === 'on') {
      // parseGuestCommand already checked the sender is the broadcaster or a moderator
      if (this.roster.chatOff === (cmd === 'off')) return;
      this.roster.chatOff = cmd === 'off';
      if (cmd === 'off') this.dismissGuests(false);
      this.deps.onStatus(); // the Den says guests are paused from chat
      return;
    }
    if (!allowedSender(s.twitchModsOnly, m.mod) || !this.guestsAllowed(s)) return;
    const now = this.now();
    const left = expireGuests(this.roster, now); // a late timer must not hold a place
    const v = requestGuest(this.roster, { userKey: m.userKey, login: m.login, displayName: m.displayName, subscriber: m.subscriber }, now, this.deps.guestLimits);
    if (v.ok || left > 0) this.pushGuests();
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
    const guest = parseGuestCommand(m.text, m.mod);
    if (guest) {
      this.onGuestCommand(guest, m, s);
      return;
    }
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
