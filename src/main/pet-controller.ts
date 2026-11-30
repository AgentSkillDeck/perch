import { screen } from 'electron';
import type { GestureMessage, PetSnapshot, Rect, RuntimeConfig, SayMessage } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';
import { petBox } from '../shared/pet-format.js';
import { SIZES, type PetSize } from '../shared/settings.js';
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
import { ALL_TRICKS, DOUBLE_TAP_TRICK, getTrick, pickTrick, TRICKS } from '../shared/tricks/index.js';
import { parseIntent, describeIntent, type Intent } from '../shared/intents.js';
import { SPECIES_PERSONALITY } from '../shared/pet-colors.js';
import type { BrainEvent, BrainTurn } from '../shared/brain-types.js';
import type { Trigger } from '../shared/behaviour/vocab.js';
import { prepareChat } from '../shared/brain-pipeline.js';
import { crisisCopy } from '../shared/safety.js';
import type { Brain } from './brain/index.js';
import type { LoadedPack, PackManager } from './packs.js';
import type { OverlayManager } from './overlay-manager.js';
import type { SettingsStore } from './settings-store.js';

const FAST_TICK_MS = 33;
const SLOW_TICK_MS = 250;
const DEMO_INTERVAL_MS = 3000;
const SOUND_IDS = ['boing', 'pop', 'quack', 'purr', 'sneeze', 'bonk', 'dizzy', 'thud', 'chime', 'woof', 'croak', 'squeak', 'fire'];
const BRAIN_EXTRA_ACTIONS = ['sleep', 'none'];

/**
 * Owns the pet's global state: runs the state machine on a timer, turns
 * gestures and tray actions into state-machine actions, talks to the brain,
 * and broadcasts snapshots to the overlays. One PetState for v1.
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
  private tapCount = 0;
  private history: BrainTurn[] = [];
  private idleTalkAt = 0;
  private stretchAt = Date.now();
  private lastIdleFlavourAt = Date.now();
  private chatBusy = false;

  constructor(
    private readonly store: SettingsStore,
    private readonly packs: PackManager,
    private readonly overlays: OverlayManager,
    private readonly brain: Brain,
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
    } else {
      // Morning hello (local line or cached smart line), once at launch.
      setTimeout(() => {
        const h = new Date().getHours();
        if (h >= 5 && h < 12) this.sayLine('morning', 'good morning. you got this.');
      }, 4000);
    }
    this.idleTalkAt = Date.now() + 120_000;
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

  species(): string {
    const m = this.pack.manifest;
    return m.type === 'procedural' ? (m.model ?? 'cat') : m.id;
  }

  petName(): string {
    return SPECIES_PERSONALITY[this.species()]?.name ?? this.pack.manifest.name;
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
    const box = petBox(this.pack.manifest);
    return { width: box.width * s.size, height: box.height * s.size, scale: this.pack.manifest.scale * s.size };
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
      if (ev.type === 'landed' && ev.impact > 1200) {
        // Hard landing after a throw: dizzy.
        this.startTrick('dizzy');
      } else if (ev.type === 'landed' && ev.impact > 700) {
        this.overlays.sendTrick(this.state.displayId, { id: 'shake', seed: Math.random() });
      }
    }
    this.publish();
    if (now - this.positionSavedAt > 10_000 && !isActive(this.state)) {
      this.positionSavedAt = now;
      this.store.update({ petPosition: { x: this.state.x, y: this.state.y, displayId: this.state.displayId } });
    }
    this.ambient(now, env.paused);
    this.schedule(env.paused ? SLOW_TICK_MS * 2 : isActive(this.state) ? FAST_TICK_MS : SLOW_TICK_MS);
  }

  /** Species flavour when idle, stretch reminders, "still here" lines. */
  private ambient(now: number, paused: boolean): void {
    if (paused || this.demo) return;
    const s = this.store.get();
    const idle = this.state.mode === 'idle' || this.state.mode === 'sit';
    if (idle && now - this.lastIdleFlavourAt > 50_000 + Math.random() * 70_000) {
      this.lastIdleFlavourAt = now;
      const sp = this.species();
      const r = Math.random();
      if ((sp === 'dog' || sp === 'cat') && r < 0.5) this.startTrick('tailchase');
      else if (sp === 'dragon' && r < 0.5) this.startTrick('firepuff');
      else if (sp === 'frog' && r < 0.4) this.startTrick('wave');
      else if (sp === 'duck' && r < 0.3) this.startTrick('wave');
      else if (sp === 'penguin' && r < 0.3) this.startTrick('spin');
    }
    if (s.stretchReminders && now - this.stretchAt > s.stretchIntervalMinutes * 60_000) {
      this.stretchAt = now;
      this.say({ text: 'stretch break? shoulders down, jaw loose, look far away for 20 s.', action: 'wave' });
      this.startTrick('wave');
    }
    if (idle && this.state.sinceInteractionMs > 40 * 60_000 && now > this.idleTalkAt) {
      this.idleTalkAt = now + 45 * 60_000;
      this.sayLine('idle', 'still here. no pressure.');
    }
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
    const drag = g.type === 'dragStart' || g.type === 'dragMove' || g.type === 'dragEnd';
    if (settings.paused && !drag) return;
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
      case 'tap':
      case 'doubleTap': {
        const streak = g.value ?? 1;
        const wasAsleep = this.state.mode === 'sleep';
        this.act({ type: 'tap' });
        if (wasAsleep || this.state.mode === 'drag' || this.state.mode === 'fall') return;
        // Bonk streak: offended → dizzy → faint → gets back up.
        if (streak >= 7) {
          this.startTrick('faint');
          this.sayLine('bonk');
          return;
        }
        if (streak >= 5) {
          this.startTrick('dizzy');
          return;
        }
        if (streak >= 3) {
          this.startTrick('offended');
          return;
        }
        if (g.type === 'doubleTap') {
          this.startTrick(DOUBLE_TAP_TRICK);
          return;
        }
        this.tapCount++;
        const trick = pickTrick(settings.tapDoes, this.disabledForRandom(), Math.random, this.lastTrickId);
        if (trick) this.startTrick(trick.id);
        // A line now and then: smart (cached) or a local quip.
        if (this.tapCount % 3 === 0) this.sayLine('tap');
        break;
      }
      case 'longPress':
        this.act({ type: 'longPress' });
        this.overlays.sendTrick(this.state.displayId, { id: 'purr', seed: Math.random() });
        break;
      case 'squishStart':
        this.act({ type: 'squish', amount: 1 });
        break;
      case 'squishEnd': {
        this.act({ type: 'squishEnd' });
        this.startTrick('boing');
        if ((g.value ?? 0) > 2.5) this.sayLine('squish');
        break;
      }
      case 'pet':
        this.act({ type: 'tap' });
        break;
      case 'chatOpen':
        this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:chat-open');
        break;
    }
  }

  private disabledForRandom(): string[] {
    const s = this.store.get();
    return s.speechBubbles ? s.disabledTricks : [...s.disabledTricks, 'bubble'];
  }

  /** Run a trick by id: state machine first, then the overlay effect. */
  startTrick(id: string): boolean {
    const trick = getTrick(id);
    if (!trick) return false;
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return false;
    if (this.state.mode === 'trick' && this.state.trick?.id === 'squish' && id !== 'boing') return false;
    if (!trick.hidden) this.lastTrickId = id;
    if (this.state.mode === 'trick' && this.state.trick && this.state.trick.id !== id) this.act({ type: 'cancelTrick' });
    this.act({ type: 'startTrick', id, motion: trick.motion, holdMs: trick.holdMs, anim: trick.anim });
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

  /** Manual quiet (DND) changed: stop unprompted effects at once. */
  onQuietChanged(): void {
    this.overlays.clearEffects();
    this.publish(true);
  }

  wake(): void {
    this.act({ type: 'wake' });
  }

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
        this.history = [];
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
    // Refills run on the brain's batch lane (Brain.maybeRunBatch), driven by the scheduler tick.
  }

  refreshPack(): void {
    this.pack = this.packs.resolve(this.store.get().petId);
    this.overlays.broadcastConfig(this.config());
    this.publish(true);
  }

  // ---------- talking ----------

  say(msg: SayMessage): void {
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:say', msg);
  }

  /** The pet says a line and performs its action: trick id, 'sleep', or none. */
  private perform(text: string, action?: string, sound?: string): void {
    this.say({ text, action, sound });
    if (!action || action === 'none') return;
    if (action === 'sleep') this.nap();
    else if (action === 'wake') this.wake();
    else this.startTrick(action);
  }

  private allowedActions(): string[] {
    return [...TRICKS.map((t) => t.id), 'breathe', ...BRAIN_EXTRA_ACTIONS];
  }

  /** Line-cache trigger for a controller event (chat events have no bucket: use 'fallback'). */
  private triggerFor(event: BrainEvent): Trigger {
    return event === 'message' || event === 'voice' ? 'fallback' : event;
  }

  /** Quick line for an event: cached smart line if enabled, else a local quip. */
  private sayLine(event: BrainEvent, fallback?: string): void {
    const s = this.store.get();
    if (!s.speechBubbles) return;
    // Taps never spawn a process: the pool is sync (seed pack + generated lines; seeds only
    // when smart replies are off). Refills happen on the batch lane (Brain.maybeRunBatch).
    const line = this.brain.quickLine(this.species(), this.triggerFor(event), { slots: { tap_count: this.tapCount } });
    if (line) {
      this.perform(line.say, line.action);
      return;
    }
    const quips = this.config().quips;
    const text = fallback ?? quips[Math.floor(Math.random() * quips.length)];
    if (text) this.say({ text });
  }

  /** Typed or spoken chat: live brain call, with local fallback. */
  async chat(text: string, source: 'message' | 'voice' = 'message'): Promise<void> {
    const t = text.trim().slice(0, 500);
    if (!t) return;
    const s = this.store.get();
    // safety.md §1: distress check on the RAW text first, then local intents, then the LLM.
    const plan = prepareChat(t, s.kidMode);
    if (plan.kind === 'crisis') {
      // Nothing stored, no history, no effects (BEHAVIOUR_SPEC §6.3). The panel wiring comes with the controller rewire.
      this.perform(crisisCopy(plan.hit.category, s.kidMode), 'breathe');
      return;
    }
    if (plan.kind === 'intent') {
      if (source === 'voice' || plan.intent.kind !== 'chat') {
        this.runIntent(plan.intent);
        return;
      }
    }
    if (plan.kind === 'empty') {
      this.sayLine(source);
      return;
    }
    if (this.chatBusy) {
      this.say({ text: 'one sec…' });
      return;
    }
    this.history.push({ role: 'user', text: t });
    if (!s.smartReplies) {
      this.localReply();
      return;
    }
    this.chatBusy = true;
    this.say({ text: '', thinking: true });
    try {
      const reply = await this.brain.askLive({ species: this.species(), text: t, event: source, tapCount: this.tapCount, history: this.history.slice(-4) });
      if (reply) {
        if (!reply.crisis) this.history.push({ role: 'pet', text: reply.say });
        this.perform(reply.say, reply.action, reply.sound ?? undefined);
      } else {
        this.localReply();
      }
    } finally {
      this.chatBusy = false;
    }
  }

  private localReply(): void {
    const quips = this.config().quips;
    const text = quips[Math.floor(Math.random() * quips.length)] ?? 'hi!';
    this.history.push({ role: 'pet', text });
    const trick = pickTrick('random', this.disabledForRandom(), Math.random, this.lastTrickId);
    this.perform(text, trick?.id);
  }

  /** Voice commands recognised locally (no brain). */
  runIntent(intent: Intent): void {
    const s = this.store.get();
    const caption = describeIntent(intent);
    switch (intent.kind) {
      case 'trick':
        this.say({ text: caption });
        this.startTrick(intent.id);
        break;
      case 'sit':
        this.act({ type: 'longPress' });
        break;
      case 'sleep':
        this.nap();
        break;
      case 'wake':
        this.wake();
        this.say({ text: "I'm up, I'm up." });
        break;
      case 'come':
        this.bringHere();
        break;
      case 'go': {
        const d = this.overlays.displays().find((x) => x.id === this.state.displayId);
        if (d) {
          const x = intent.dir === 'left' ? Math.max(d.workArea.x + 60, this.state.x - 300) : Math.min(d.workArea.x + d.workArea.width - 60, this.state.x + 300);
          this.act({ type: 'teleport', x, y: this.state.y });
        }
        break;
      }
      case 'switchPet': {
        const pack = this.packs.list().find((p) => p.manifest.id === intent.pet || p.manifest.model === intent.pet);
        if (pack) this.store.update({ petId: pack.manifest.id });
        else this.say({ text: `no ${intent.pet} here, sorry` });
        break;
      }
      case 'mute':
        this.store.update({ sounds: false, voiceMode: 'off' });
        this.say({ text: '🤫' });
        break;
      case 'unmute':
        this.store.update({ sounds: true, voiceMode: s.voiceMode === 'off' ? 'gibberish' : s.voiceMode });
        this.say({ text: 'talking again!' });
        break;
      case 'pause':
        this.store.update({ paused: true });
        break;
      case 'resume':
        this.store.update({ paused: false });
        break;
      case 'size': {
        const i = SIZES.indexOf(s.size as PetSize);
        const next = SIZES[Math.min(SIZES.length - 1, Math.max(0, i + intent.delta))];
        this.store.update({ size: next });
        break;
      }
      case 'chat':
        void this.chat(intent.text, 'message');
        break;
    }
  }

  // ---------- demo ----------

  private demoStep(): void {
    if (this.state.mode === 'drag') return;
    const visible = ALL_TRICKS.filter((t) => !t.hidden && t.id !== 'breathe' && t.id !== 'party');
    const trick = visible[this.demoIndex % visible.length];
    // Cycle pets every 3 tricks so a screenshot shows several species.
    if (this.demoIndex % 3 === 0) {
      const packs = this.packs.list().filter((p) => p.manifest.type === 'procedural');
      if (packs.length) {
        const next = packs[Math.floor(this.demoIndex / 3) % packs.length];
        if (next.manifest.id !== this.pack.manifest.id) this.store.update({ petId: next.manifest.id });
      }
    }
    this.demoIndex += 1;
    if (this.state.mode === 'trick') this.act({ type: 'cancelTrick' });
    this.startTrick(trick.id);
    if (this.demoIndex % 2 === 0) this.sayLine('tap');
    console.log(`[perch demo] pet: ${this.pack.manifest.id} trick: ${trick.id}`);
  }
}
