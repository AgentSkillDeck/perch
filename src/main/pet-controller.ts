import { screen } from 'electron';
import type { GestureMessage, PetSnapshot, Rect, RuntimeConfig } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';
import {
  animationFor,
  apply,
  createPet,
  isActive,
  speedsFor,
  step,
  type DisplayInfo,
  type PetEnv,
  type PetState,
} from '../shared/state-machine.js';
import { DOUBLE_TAP_TRICK, getTrick, LONG_PRESS_TRICK, pickTrick, TRICKS } from '../shared/tricks/index.js';
import type { LoadedPack, PackManager } from './packs.js';
import type { OverlayManager } from './overlay-manager.js';
import type { SettingsStore } from './settings-store.js';

const FAST_TICK_MS = 33;
const SLOW_TICK_MS = 250;
const DEMO_INTERVAL_MS = 3000;

/**
 * Owns the pet's global state: runs the state machine on a timer, turns
 * gestures and tray actions into state-machine actions, and broadcasts
 * snapshots to the overlays. Multi-instance ready (one PetState per pet),
 * v1 runs exactly one.
 */
export class PetController {
  private state: PetState;
  private pack: LoadedPack;
  private timer: NodeJS.Timeout | null = null;
  private lastTick = Date.now();
  private lastSnapshotJson = '';
  private lastTrickId: string | undefined;
  private cursor: { x: number; y: number } | null = null;
  private cursorSampledAt = 0;
  private suspended = false;
  private demoTimer: NodeJS.Timeout | null = null;
  private demoIndex = 0;
  private positionSavedAt = 0;

  constructor(
    private readonly store: SettingsStore,
    private readonly packs: PackManager,
    private readonly overlays: OverlayManager,
    private readonly demo: boolean,
  ) {
    const s = store.get();
    this.pack = packs.resolve(s.petId);
    const displays = overlays.displays();
    const saved = demo ? null : s.petPosition;
    this.state = createPet(displays, saved ? { x: saved.x, y: saved.y, displayId: saved.displayId } : undefined);
    if (demo) {
      const d = displays.find((x) => x.id === screen.getPrimaryDisplay().id) ?? displays[0];
      this.state = createPet(displays, { x: d.workArea.x + d.workArea.width / 2, displayId: d.id });
    }
    store.onChange((settings, keys) => this.onSettingsChanged(settings, keys));
  }

  start(): void {
    this.lastTick = Date.now();
    this.schedule(FAST_TICK_MS);
    if (this.demo) {
      this.demoTimer = setInterval(() => this.demoStep(), DEMO_INTERVAL_MS);
      setTimeout(() => this.demoStep(), 900);
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.demoTimer) clearInterval(this.demoTimer);
    this.timer = null;
    this.demoTimer = null;
  }

  // ---------- public queries ----------

  get currentPack(): LoadedPack {
    return this.pack;
  }

  config(): RuntimeConfig {
    const settings = this.store.get();
    return {
      settings,
      pack: this.packs.info(this.pack),
      quips: settings.quips.length ? settings.quips : this.pack.manifest.quips,
    };
  }

  private dims(): { width: number; height: number; scale: number } {
    const s = this.store.get();
    const m = this.pack.manifest;
    const scale = m.scale * s.size;
    return { width: m.frameWidth * scale, height: m.frameHeight * scale, scale };
  }

  snapshot(): PetSnapshot {
    const { width, height, scale } = this.dims();
    const settings = this.store.get();
    return {
      x: this.state.x,
      y: this.state.y,
      facing: this.state.facing,
      anim: animationFor(this.state),
      mode: this.state.mode,
      displayId: this.state.displayId,
      width,
      height,
      scale,
      visible: true,
      paused: settings.paused || this.suspended,
    };
  }

  petGlobalRect(): Rect {
    const { width, height } = this.dims();
    return { x: this.state.x - width / 2, y: this.state.y - height, width, height };
  }

  // ---------- environment ----------

  private env(displays: DisplayInfo[] = this.overlays.displays()): PetEnv {
    const s = this.store.get();
    const { width, height } = this.dims();
    const speeds = speedsFor(s.speed, s.size);
    return {
      displays,
      width,
      height,
      walkSpeed: speeds.walkSpeed,
      runSpeed: speeds.runSpeed,
      walkAround: s.walkAround,
      sleepWhenIdle: s.sleepWhenIdle && !this.demo,
      idleToSleepMs: s.idleToSleepMinutes * 60_000,
      chaseCursor: s.chaseCursor && !this.demo,
      cursor: this.cursor,
      paused: s.paused || this.suspended,
    };
  }

  private sampleCursor(now: number): void {
    const s = this.store.get();
    if (!s.chaseCursor || s.paused || this.demo) {
      this.cursor = null;
      return;
    }
    // Slow sample while idle (decisions are rare), fast while chasing.
    const interval = this.state.chasing ? FAST_TICK_MS : 500;
    if (now - this.cursorSampledAt < interval) return;
    this.cursorSampledAt = now;
    try {
      const p = screen.getCursorScreenPoint();
      this.cursor = { x: p.x, y: p.y };
    } catch {
      this.cursor = null;
    }
  }

  // ---------- tick loop ----------

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick(), ms);
  }

  private tick(): void {
    const now = Date.now();
    const dt = Math.min(250, now - this.lastTick);
    this.lastTick = now;
    this.sampleCursor(now);
    const env = this.env();
    const { state, events } = step(this.state, dt, env);
    this.state = state;
    for (const ev of events) {
      if (ev.type === 'landed' && ev.impact > 900) {
        // A hard landing gets a little puff of stars (visual only).
        this.overlays.sendTrick(this.state.displayId, { id: 'shake', seed: Math.random() });
      }
    }
    this.publish();
    if (now - this.positionSavedAt > 10_000 && !isActive(this.state)) {
      this.positionSavedAt = now;
      this.store.update({ petPosition: { x: this.state.x, y: this.state.y, displayId: this.state.displayId } });
    }
    const paused = env.paused;
    this.schedule(paused ? SLOW_TICK_MS * 2 : isActive(this.state) ? FAST_TICK_MS : SLOW_TICK_MS);
  }

  private publish(force = false): void {
    const snap = this.snapshot();
    const json = JSON.stringify(snap);
    if (!force && json === this.lastSnapshotJson) return;
    this.lastSnapshotJson = json;
    this.overlays.broadcastPet(snap);
  }

  // ---------- inputs ----------

  private act(action: Parameters<typeof apply>[1]): void {
    const { state } = apply(this.state, action, this.env());
    this.state = state;
    this.publish();
    if (isActive(this.state)) this.schedule(FAST_TICK_MS);
  }

  handleGesture(g: GestureMessage): void {
    const settings = this.store.get();
    if (settings.paused && g.type !== 'dragStart' && g.type !== 'dragMove' && g.type !== 'dragEnd') return;
    switch (g.type) {
      case 'dragStart':
        this.act({ type: 'dragStart' });
        break;
      case 'dragMove':
        this.act({ type: 'dragMove', x: g.x, y: g.y });
        break;
      case 'dragEnd':
        this.act({ type: 'dragEnd', vx: g.vx ?? 0, vy: g.vy ?? 0 });
        break;
      case 'tap': {
        const wasAsleep = this.state.mode === 'sleep';
        this.act({ type: 'tap' });
        if (wasAsleep || this.state.mode === 'drag' || this.state.mode === 'fall') return;
        const trick = pickTrick(settings.tapDoes, settings.disabledTricks, Math.random, this.lastTrickId);
        if (trick) this.startTrick(trick.id);
        break;
      }
      case 'doubleTap':
        this.startTrick(DOUBLE_TAP_TRICK);
        break;
      case 'longPress':
        this.act({ type: 'longPress' });
        // Purring: hearts as a visual only; the pet keeps sitting.
        this.overlays.sendTrick(this.state.displayId, { id: LONG_PRESS_TRICK, seed: Math.random() });
        break;
    }
  }

  /** Run a trick by id: state machine first, then the overlay effect. */
  startTrick(id: string): boolean {
    const trick = getTrick(id);
    if (!trick) return false;
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return false;
    this.lastTrickId = id;
    this.act({ type: 'startTrick', id, motion: trick.motion, holdMs: trick.holdMs });
    this.overlays.sendTrick(this.state.displayId, { id, seed: Math.random() });
    return true;
  }

  fetchTarget(x: number): void {
    if (Number.isFinite(x)) this.act({ type: 'fetchTarget', x });
  }

  trickDone(id: string): void {
    if (this.state.mode === 'trick' && this.state.trick?.id === id && this.state.trick.motion === 'fetch') {
      this.act({ type: 'cancelTrick' });
    }
  }

  /** Tray: "Bring pet here" — drop the pet on the display under the cursor. */
  bringHere(): void {
    const p = screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(p);
    const { height } = this.dims();
    const x = Math.min(Math.max(p.x, d.workArea.x + 40), d.workArea.x + d.workArea.width - 40);
    this.act({ type: 'teleport', x, y: Math.max(d.workArea.y + height, Math.min(p.y, d.workArea.y + d.workArea.height)) });
    this.overlays.clearEffects();
  }

  nap(): void {
    this.act({ type: 'nap' });
  }

  wake(): void {
    this.act({ type: 'wake' });
  }

  /** powerMonitor suspend / lock-screen */
  setSuspended(v: boolean): void {
    this.suspended = v;
    this.publish(true);
    if (!v) {
      this.lastTick = Date.now();
      this.schedule(FAST_TICK_MS);
    }
  }

  onDisplaysChanged(): void {
    const displays = this.overlays.displays();
    const d = displays.find((x) => x.id === this.state.displayId);
    if (!d) {
      // The pet's display went away: drop it on the primary one.
      const primary = displays.find((x) => x.id === screen.getPrimaryDisplay().id) ?? displays[0];
      if (primary) this.act({ type: 'teleport', x: primary.workArea.x + primary.workArea.width / 2, y: primary.workArea.y + 100 });
    }
    this.publish(true);
  }

  private onSettingsChanged(settings: Settings, keys: (keyof Settings)[]): void {
    if (keys.includes('petId')) {
      const next = this.packs.resolve(settings.petId);
      if (next !== this.pack) {
        this.pack = next;
        this.overlays.clearEffects();
      }
    }
    if (keys.includes('paused') && !settings.paused) {
      this.lastTick = Date.now();
      this.schedule(FAST_TICK_MS);
    }
    if (keys.some((k) => k !== 'petPosition')) {
      this.overlays.broadcastConfig(this.config());
      this.publish(true);
    }
  }

  /** The current pack was removed or re-imported: re-resolve. */
  refreshPack(): void {
    this.pack = this.packs.resolve(this.store.get().petId);
    this.overlays.broadcastConfig(this.config());
    this.publish(true);
  }

  // ---------- demo ----------

  private demoStep(): void {
    if (this.state.mode === 'drag') return;
    const trick = TRICKS[this.demoIndex % TRICKS.length];
    this.demoIndex += 1;
    if (this.state.mode === 'trick') this.act({ type: 'cancelTrick' });
    this.startTrick(trick.id);
    console.log(`[perch demo] trick: ${trick.id}`);
  }
}
