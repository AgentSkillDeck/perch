import { advanceGait, strideFor } from '../../shared/gait.js';
import type { OverlayInit, PetSnapshot, Rect, RuntimeConfig, SayMessage } from '../../shared/ipc.js';
import { breathAt, PATTERNS } from '../../shared/breathing.js';
import { getTrick } from '../../shared/tricks/index.js';
import { BREATHE_PATTERN } from '../../shared/tricks/breathe.js';
import type { BubbleWrapSpec, PetRectInfo, PetTransform, TrickContext } from '../../shared/tricks/types.js';
import { Effects3D } from './effects3d.js';
import { GestureTracker, LONG_PRESS_MS } from './gestures.js';
import { Pet3D } from './pet3d.js';
import { getRig } from './pets/index.js';
import { Sprite } from './sprite.js';
import { Sfx } from '../voice/sfx.js';
import { cancelSpeech, gibberish, speak } from '../voice/tts.js';
import { Stt } from '../voice/stt.js';
import { defaultRubState, rubStep, type RubState } from '../../shared/behaviour/rub.js';
import { DEFAULT_MICROS, defaultMicroState, dueMicros, type MicroState } from '../../shared/behaviour/micro.js';
import { getSpecies } from '../../shared/species/index.js';
import { approach } from './pets/rig-utils.js';

const perch = window.perch;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const stage = $('stage');
const petWrap = $('pet-wrap');
const petAnim = $('pet-anim');
const petFlip = $('pet-flip');
const petCanvas = $<HTMLCanvasElement>('pet');
const pet3dCanvas = $<HTMLCanvasElement>('pet3d');
const fxCanvas = $<HTMLCanvasElement>('fx');
const bubbleEl = $('bubble');
const zzzEl = $('zzz');
const stickersEl = $('stickers');
const wrapEl = $('bubblewrap');
const captionEl = $('caption');
const chatEl = $('chat');
const chatInput = $<HTMLInputElement>('chat-input');
const chatMeter = $('chat-meter');

const sprite = new Sprite(petCanvas);
const sfx = new Sfx();
let pet3d: Pet3D | null = null;
let is3d = false;

let init: OverlayInit | null = null;
let config: RuntimeConfig | null = null;
let pet: PetSnapshot | null = null;
let petRect: Rect = { x: 0, y: 0, width: 64, height: 64 };
let petVisible = false;
let interactive = false;
let bubbleTimer: number | null = null;
let bubbleVisible = false;
let shapeTimer: number | null = null;
let lastShapeJson = '';
let grabOffset = { dx: 0, dy: 0 };
let lastPointer = { x: 0, y: 0 };
let chatOpen = false;
let listening = false;
let stt: Stt | null = null;

// squish / petting / tumble / micro-idle state (BEHAVIOUR_SPEC §6, §9)
let squish = 0; // 0..1 depth passed to the rig (rigs clamp to their max depth)
let squishHeld = false; // between onLongPress and its release
let squishPoint: { x: number; y: number } | null = null;
let petLevel = 0; // smoothed pose.pet
let rub: RubState = defaultRubState();
let rubSentIntensity = -1;
let micro: MicroState = defaultMicroState();
const microFired: string[] = []; // reused each frame (no per-frame allocation)
let microBusyUntil = 0; // keep the fast tier briefly after a micro twitch
let tumble = 0;
let tumbleV = 0;

const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
/** §7.3: main resolves settings + OS; the renderer falls back to the media query (Linux). */
function reducedMotion(): boolean {
  return config?.reducedMotion ?? motionQuery.matches;
}

const effects = new Effects3D(fxCanvas, stickersEl, () => pet3d?.makeCopy() ?? null, true);

// ---------- helpers ----------

function toLocal(gx: number, gy: number): { x: number; y: number } {
  const b = init?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
  return { x: gx - b.x, y: gy - b.y };
}
function toGlobal(lx: number, ly: number): { x: number; y: number } {
  const b = init?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
  return { x: lx + b.x, y: ly + b.y };
}
function seededRng(seed: number): () => number {
  let s = Math.floor(seed * 2 ** 31) || 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}
function species(): string {
  const m = config?.pack.manifest;
  if (!m) return 'cat';
  if (m.type === 'procedural') return m.model ?? 'cat';
  return m.id;
}
function petInfo(): PetRectInfo {
  return {
    x: petRect.x,
    y: petRect.y,
    width: petRect.width,
    height: petRect.height,
    cx: petRect.x + petRect.width / 2,
    cy: petRect.y + petRect.height / 2,
    feetY: petRect.y + petRect.height,
    facing: pet?.facing ?? 1,
  };
}
let fallbackAudio: AudioContext | null = null;
function audioContext(): AudioContext {
  if (sfx.context) return sfx.context;
  fallbackAudio ??= new AudioContext();
  return fallbackAudio;
}
function soundsOn(): boolean {
  return !!config?.settings.sounds;
}
function playSound(id: string): void {
  if (soundsOn()) sfx.play(id as Parameters<Sfx['play']>[0]);
}

// ---------- pet placement ----------

function applyPet(snap: PetSnapshot): void {
  const prev = pet;
  pet = snap;
  const local = toLocal(snap.x, snap.y);
  petRect = { x: local.x - snap.width / 2, y: local.y - snap.height, width: snap.width, height: snap.height };

  const w = window.innerWidth;
  const h = window.innerHeight;
  petVisible = petRect.x + petRect.width > -4 && petRect.x < w + 4 && petRect.y + petRect.height > -4 && petRect.y < h + 4;
  petWrap.hidden = !petVisible;

  const jump = snap.mode === 'drag' || prev === null || Math.abs((prev?.x ?? 0) - snap.x) > 200 || Math.abs((prev?.y ?? 0) - snap.y) > 200;
  // Gait phase advances with distance travelled (no foot sliding); teleports and drags don't count.
  const nowMs = performance.now();
  if (prev && !jump && (snap.mode === 'walk' || snap.mode === 'run' || snap.mode === 'trick')) {
    const dx = snap.x - prev.x;
    gait = advanceGait(gait, dx, strideFor(species(), snap.height));
    const dtS = Math.max(0.016, (nowMs - lastSnapAt) / 1000);
    petSpeed = Math.abs(dx) / dtS;
  } else {
    petSpeed = 0;
  }
  lastSnapAt = nowMs;
  petWrap.classList.toggle('no-transition', jump);
  petWrap.style.transform = `translate3d(${petRect.x.toFixed(2)}px, ${petRect.y.toFixed(2)}px, 0)`;

  if (is3d) {
    if (pet3d && (prev?.width !== snap.width || prev?.height !== snap.height)) pet3d.setSize(snap.width, snap.height);
    pet3d?.setPose({ anim: snap.anim, facing: snap.facing, speed: 0 });
    petFlip.style.transform = '';
  } else {
    petCanvas.style.width = `${snap.width}px`;
    petCanvas.style.height = `${snap.height}px`;
    petFlip.style.transform = snap.facing === -1 ? 'scaleX(-1)' : '';
    sprite.setAnimation(snap.anim);
    sprite.setPaused(snap.paused || !petVisible);
  }
  zzzEl.hidden = snap.mode !== 'sleep' || snap.paused;

  effects.petCenter = {
    x: petRect.x + petRect.width / 2,
    y: petRect.y + petRect.height / 2,
    feetY: petRect.y + petRect.height,
    facing: snap.facing,
    width: snap.width,
    height: snap.height,
    mode: snap.mode,
  };

  // hard landing after a throw → tumble settles
  if (prev?.mode === 'fall' && snap.mode !== 'fall') {
    tumbleV = 0;
    if (Math.abs(tumble % 360) > 20) playSound('thud');
  }

  positionBubble();
  positionChat();
  scheduleShape();
  scheduleRender();
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
}

async function applyConfig(cfg: RuntimeConfig): Promise<void> {
  const prevPack = config?.pack.manifest.id;
  const prevQuality = config?.settings.quality;
  const prevColor = config ? config.settings.petColors[config.pack.manifest.id] : undefined;
  config = cfg;
  const m = cfg.pack.manifest;
  const want3d = m.type !== 'sprite';
  const color = cfg.settings.petColors[m.id];
  const packChanged = prevPack !== m.id;
  const qualityChanged = prevQuality !== undefined && prevQuality !== cfg.settings.quality;

  if (want3d) {
    if (!pet3d || qualityChanged) {
      pet3d?.dispose();
      pet3d = new Pet3D(pet3dCanvas, cfg.settings.quality);
      if (pet) pet3d.setSize(pet.width, pet.height);
      await pet3d.load(cfg.pack, color);
    } else if (packChanged || !pet3d.currentRig) {
      await pet3d.load(cfg.pack, color);
      if (pet) pet3d.setSize(pet.width, pet.height);
    } else if (color !== prevColor) {
      pet3d.setColor(color ?? getRig(m.model ?? '')?.defaultColor ?? 'default');
    }
    is3d = true;
    petCanvas.hidden = true;
    pet3dCanvas.hidden = false;
    if (pet) pet3d.setPose({ anim: pet.anim, facing: pet.facing });
    applyMotionPrefs();
  } else {
    is3d = false;
    pet3dCanvas.hidden = true;
    petCanvas.hidden = false;
    if (packChanged || !sprite.ready) sprite.load(m, cfg.pack.sheetUrl);
  }
  if (packChanged) {
    effects.clear();
    hideWrap();
  }
  if (!cfg.settings.speechBubbles) hideBubble();
  scheduleRender();
}

// ---------- 3D render loop ----------
//
// Three tiers: 30 fps (24 on low quality) while anything moves, 6 fps when the
// pet rests (idle/sit/loaf: breathing + micro twitches only), 3 fps asleep.
// The loop stops entirely when the pet is hidden, off-screen or paused.

let renderTimer: number | null = null;
let lastRender = 0;
let renderUntil = 0; // keep rendering at least until this time after a wake
let frameSeq = 0; // increments per rendered frame (hit-test cache key)

const REST_ANIMS = new Set(['idle', 'sit', 'sleep', 'loaf']);

function targetFps(now: number): number {
  if (!pet || !petVisible || !is3d || document.hidden || pet.paused) return 0;
  const low = config?.settings.quality === 'low';
  const m = pet.mode;
  const restingBody = m === 'idle' || m === 'sit' || m === 'sleep';
  const busy =
    !restingBody ||
    !REST_ANIMS.has(pet.anim) ||
    squishHeld ||
    squish > 0.005 ||
    rub.active ||
    petLevel > 0.01 ||
    effects.isAlive ||
    Math.abs(tumbleV) > 0.1 ||
    Math.abs(tumble % 360) > 1 ||
    chatOpen ||
    listening ||
    thinking;
  // a micro twitch or a settling spring on a resting body: a middle tier is enough (blink ≈ 120 ms)
  if (!busy && (now < microBusyUntil || !(pet3d?.settled ?? true))) return 15;
  if (busy) {
    // a stationary ambient anim (groom, knead, stare, stretch…) reads fine at 20 fps; travel, tricks and input get the full rate
    const stationaryAnim = restingBody && !squishHeld && squish <= 0.005 && !rub.active && petLevel <= 0.01 && !effects.isAlive && !chatOpen && !listening && !thinking && Math.abs(tumbleV) <= 0.1;
    if (stationaryAnim) return 20;
    return low ? 24 : 30;
  }
  return m === 'sleep' ? 3 : 6;
}

/** Wake the loop. `urgent` renders right now (press ack within one frame). */
function scheduleRender(urgent = false): void {
  renderUntil = performance.now() + 400;
  if (urgent && renderTimer !== null) {
    clearTimeout(renderTimer);
    renderTimer = null;
  }
  if (renderTimer === null) tick3d();
}

function tick3d(): void {
  renderTimer = null;
  const now = performance.now();
  const fps = targetFps(now);
  if (fps === 0 && now > renderUntil) {
    lastRender = 0;
    return;
  }
  const dt = lastRender ? Math.min(0.1, (now - lastRender) / 1000) : 1 / 30;
  lastRender = now;
  frame3d(dt, now);
  // re-evaluate after the frame: a micro that just fired (blink ≈ 120 ms) needs the fast tier now,
  // and at rest wake up in time for the next due micro so twitches start on time
  const after = performance.now();
  let delay = 1000 / Math.max(targetFps(after), 3);
  for (const id in micro.next) delay = Math.min(delay, Math.max(16, micro.next[id] - after));
  renderTimer = window.setTimeout(tick3d, delay);
}

const glanceOut = { x: 0, y: 0 };
const poseOut: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: null, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: microFired, gait: 0, speed: 0 };
let gait = 0;
let petSpeed = 0;
let lastSnapAt = 0;

function frame3d(dt: number, now: number): void {
  if (!pet3d || !pet) return;
  const rm = reducedMotion();

  // long-press squish: depth ramps with the hold (§6); the release spring lives in the rig (pet3d.impulse)
  if (squishHeld) {
    const held = gestures.heldMs(now);
    // raw depth; Pet3D halves it (and impulses) under reduced motion
    const target = Math.min(1, Math.max(0, (held - LONG_PRESS_MS) / 1500));
    squish = approach(squish, target, 20, dt);
  } else {
    squish = 0;
  }

  // hover rub: keep stepping with the resting x so the 700 ms hold can expire
  if (rub.active) {
    const was = rub.active;
    rub = rubStep(rub, rub.lastX, 0, now);
    syncRub(was, lastPointer.x, lastPointer.y);
  }
  petLevel = approach(petLevel, rub.active ? rub.intensity : 0, rub.active ? 8 : 2, dt);
  if (!rub.active && petLevel < 0.01) petLevel = 0;

  // throw tumble: spin while flying fast (no spin under reduced motion, see onDragEnd)
  if (pet.mode === 'fall') {
    tumble += tumbleV * dt;
  } else if (Math.abs(tumble % 360) > 1) {
    const target = Math.round(tumble / 360) * 360;
    tumble += (target - tumble) * Math.min(1, dt * 8);
    if (Math.abs(target - tumble) < 1) tumble = target;
  } else {
    tumbleV = 0;
  }

  // glance at the cursor
  let glance: { x: number; y: number } | null = null;
  {
    const cx = petRect.x + petRect.width / 2;
    const cy = petRect.y + petRect.height * 0.4;
    const dx = lastPointer.x - cx;
    const dy = cy - lastPointer.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 420 && dist > 1) {
      const k = Math.min(1, dist / 220);
      glanceOut.x = (dx / dist) * k;
      glanceOut.y = (dy / dist) * k;
      glance = glanceOut;
    }
  }

  let breath = 0;
  if (pet.anim === 'breathe') {
    const t = (now - breatheStart) / 1000;
    breath = breathAt(PATTERNS[BREATHE_PATTERN], t).value;
  }

  // micro-idle layer (§9): Poisson timers per species, layered over the body anim
  const asleep = pet.mode === 'sleep';
  const busyBody = pet.mode === 'drag' || pet.mode === 'fall';
  const defs = getSpecies(species())?.micro ?? DEFAULT_MICROS;
  const due = dueMicros(micro, defs, now, { asleep, reducedMotion: rm, busyBody }, Math.random);
  micro = due.state;
  microFired.length = 0;
  for (const id of due.fire) microFired.push(id);
  if (microFired.length) microBusyUntil = now + 350;

  poseOut.anim = listening ? 'listen' : thinking ? 'think' : pet.anim;
  poseOut.facing = pet.facing;
  poseOut.glance = glance;
  poseOut.squish = squish;
  poseOut.squishPoint = squishHeld ? squishPoint : null;
  poseOut.pet = petLevel;
  poseOut.breath = breath;
  poseOut.dizzy = pet.anim === 'dizzy' ? 1 : 0;
  poseOut.tempo = (pet as PetSnapshot & { tempo?: number }).tempo ?? 1;
  poseOut.gait = gait;
  poseOut.speed = petSpeed;
  pet3d.setPose(poseOut);
  if (Math.abs(tumble) > 0.5 && !activeTransform) pet3d.setTransform({ rotate: tumble });
  else if (!activeTransform) pet3d.setTransform(null);
  pet3d.frame(dt);
  frameSeq++;
}

/** Push reduced-motion to the 3D layers (squash ×0.5 and no spins happen in the rigs; particles cap at 3). */
function applyMotionPrefs(): void {
  const rm = reducedMotion();
  pet3d?.setReducedMotion(rm);
  effects.setParticleCap(rm ? 3 : Infinity);
}
motionQuery.addEventListener('change', applyMotionPrefs);

let breatheStart = 0;
let thinking = false;
let activeTransform: PetTransform | null = null;

// ---------- speech bubble / caption ----------

function positionBubble(): void {
  if (!bubbleVisible) return;
  const cx = petRect.x + petRect.width / 2;
  const top = petRect.y - 10;
  const bw = bubbleEl.offsetWidth || 120;
  const x = Math.min(window.innerWidth - bw / 2 - 6, Math.max(bw / 2 + 6, cx));
  bubbleEl.style.left = `${x}px`;
  bubbleEl.style.top = `${Math.max(bubbleEl.offsetHeight + 12, top)}px`;
}

function showBubble(text: string, ms: number, force = false): void {
  if (!force && !config?.settings.speechBubbles) return;
  bubbleEl.textContent = text;
  bubbleEl.hidden = false;
  bubbleVisible = true;
  positionBubble();
  requestAnimationFrame(() => bubbleEl.classList.add('show'));
  if (bubbleTimer !== null) clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(hideBubble, ms);
  scheduleShape();
}

function hideBubble(): void {
  bubbleVisible = false;
  bubbleEl.classList.remove('show', 'thinking');
  bubbleEl.hidden = true;
  if (bubbleTimer !== null) clearTimeout(bubbleTimer);
  bubbleTimer = null;
  scheduleShape();
}

let captionTimer: number | null = null;
function showCaption(text: string, ms = 2500): void {
  captionEl.textContent = text;
  captionEl.hidden = false;
  if (captionTimer !== null) clearTimeout(captionTimer);
  captionTimer = window.setTimeout(() => {
    captionEl.hidden = true;
  }, ms);
  scheduleShape();
}

// ---------- emoji floaters ----------
// Small floating emoji above the pet when a reply carries `emoji`. DOM-based
// (colour emoji font), fades out on its own; skipped under reduced motion.
const floatersEl = $('emoji-floaters');
function floatEmoji(list: string[]): void {
  if (reducedMotion() || !petVisible) return;
  const cx = petRect.x + petRect.width / 2;
  const top = petRect.y - 6;
  list.slice(0, 2).forEach((e, i) => {
    const el = document.createElement('span');
    el.className = 'emoji-float';
    el.textContent = e;
    el.style.left = `${cx + (i === 0 ? -14 : 14) + (Math.random() * 10 - 5)}px`;
    el.style.top = `${top}px`;
    el.style.animationDelay = `${i * 180}ms`;
    floatersEl.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
    window.setTimeout(() => el.remove(), 2200);
  });
}

// ---------- distress resources panel (safety.md §3) ----------
// Plain text only (textContent), fixed copy from main, links opened by main from its own data.
const helpEl = $('help');
const helpText = $('help-text');
const helpLines = $('help-lines');

function showHelp(msg: SayMessage): void {
  hideBubble();
  helpText.textContent = msg.text;
  helpLines.textContent = '';
  const h = msg.help!;
  for (const l of h.lines) {
    const li = document.createElement('li');
    const parts = [l.name, l.call ? `call ${l.call}` : '', l.text ? `text ${l.text}` : ''].filter(Boolean);
    li.textContent = parts.join(' · ');
    helpLines.appendChild(li);
  }
  if (h.fallback) {
    const li = document.createElement('li');
    li.textContent = `${h.fallback.name}: ${h.fallback.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
    helpLines.appendChild(li);
  }
  const li = document.createElement('li');
  li.textContent = 'In danger right now: your local emergency number.';
  helpLines.appendChild(li);
  helpEl.hidden = false;
  const cx = petRect.x + petRect.width / 2;
  const x = Math.min(window.innerWidth - 140, Math.max(140, cx));
  helpEl.style.left = `${x}px`;
  helpEl.style.top = `${Math.max(helpEl.offsetHeight + 12, petRect.y - 10)}px`;
  setInteractive(true);
  scheduleShape();
}

function hideHelp(): void {
  if (helpEl.hidden) return;
  helpEl.hidden = true;
  setInteractive(false);
  scheduleShape();
}

$('help-ok').addEventListener('click', hideHelp);
$('help-find').addEventListener('click', () => {
  perch.openHelp();
  hideHelp();
});

/** The pet says something: bubble + optional voice + action. */
function say(msg: SayMessage): void {
  thinking = !!msg.thinking;
  if (msg.help) {
    thinking = false;
    bubbleEl.classList.remove('thinking');
    showHelp(msg);
    scheduleRender();
    return;
  }
  if (msg.thinking) {
    showBubble('…', 8000, true);
    bubbleEl.classList.add('thinking');
    scheduleRender();
    return;
  }
  bubbleEl.classList.remove('thinking');
  const text = msg.text.trim();
  if (text) {
    showBubble(text, Math.min(9000, 1800 + text.length * 60), true);
    if (msg.emoji?.length) floatEmoji(msg.emoji);
    const mode = config?.settings.voiceMode ?? 'off';
    if (mode === 'speak') speak(text, species());
    else if (mode === 'gibberish') gibberish(text, species(), audioContext());
  }
  if (msg.sound) playSound(msg.sound);
  if (msg.action && msg.action !== 'none') {
    // The state machine side is driven by main; here we only run the visual if main did not already.
  }
  scheduleRender();
}

// ---------- bubble wrap (DOM) ----------

let wrapLeft = 0;
function showWrap(spec: BubbleWrapSpec): void {
  wrapEl.replaceChildren();
  wrapEl.style.left = `${spec.x}px`;
  wrapEl.style.top = `${spec.y}px`;
  wrapEl.style.gridTemplateColumns = `repeat(${spec.cols}, ${spec.bubbleSize}px)`;
  wrapLeft = spec.cols * spec.rows;
  for (let i = 0; i < spec.cols * spec.rows; i++) {
    const b = document.createElement('div');
    b.className = 'b';
    b.style.width = b.style.height = `${spec.bubbleSize}px`;
    b.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (b.classList.contains('popped')) return;
      b.classList.add('popped');
      playSound('pop');
      const r = b.getBoundingClientRect();
      for (let k = 0; k < 5; k++) {
        effects.spawn({ kind: 'puff', x: r.left + r.width / 2, y: r.top + r.height / 2, vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 60, ttlMs: 400, size: 5, color: 'rgba(255,255,255,0.9)' });
      }
      wrapLeft--;
      if (wrapLeft % 10 === 0 && wrapLeft > 0) showBubble(['yes!', 'pop pop pop', 'so satisfying', 'keep going'][Math.floor(Math.random() * 4)], 1200);
      if (wrapLeft === 0) {
        showBubble('ALL OF THEM. legend.', 2500);
        runTrick('confetti', Math.random());
        window.setTimeout(hideWrap, 1800);
      }
    });
    wrapEl.appendChild(b);
  }
  wrapEl.hidden = false;
  scheduleShape();
}

function hideWrap(): void {
  wrapEl.hidden = true;
  wrapEl.replaceChildren();
  scheduleShape();
}

function wrapHit(x: number, y: number): boolean {
  if (wrapEl.hidden) return false;
  const r = wrapEl.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

// ---------- tricks ----------

function makeContext(seed: number): TrickContext {
  const info = petInfo();
  return {
    pet: info,
    view: { width: window.innerWidth, height: window.innerHeight },
    scale: pet?.scale ?? 1,
    quips: config?.quips ?? [],
    rng: seededRng(seed),
    species: species(),
    mouth: { x: info.cx + info.facing * info.width * 0.32, y: info.y + info.height * 0.42 },
    spawn: (p) => effects.spawn(p),
    sticker: (s) => effects.sticker(s),
    ball: (b, onLand) => effects.throwBall(b, onLand),
    bubble: (text, ms) => showBubble(text, ms),
    petTransform: (ms, fn) => effects.petTransform(ms, fn),
    shake: (ms, amp) => effects.shake(ms, amp),
    after: (ms, fn) => effects.after(ms, fn),
    fetchTarget: (x) => perch.fetchTarget(toGlobal(x, 0).x),
    sound: (id) => playSound(id),
    bubbleWrap: (spec) => showWrap(spec),
    disco: (on) => pet3d?.setDisco(on),
    runTrick: (id) => runTrick(id, Math.random()),
  };
}

function runTrick(id: string, seed: number): void {
  const trick = getTrick(id);
  if (!trick || !petVisible) return;
  if (id === 'breathe') breatheStart = performance.now();
  try {
    trick.run(makeContext(seed));
  } catch (err) {
    perch.log(`trick ${id} failed: ${(err as Error).message}`);
  }
  scheduleRender();
}

effects.onFrame = (t, shake) => {
  activeTransform = t;
  if (is3d) {
    pet3d?.setTransform(t);
  } else if (t) {
    const parts: string[] = [];
    if (t.dx || t.dy) parts.push(`translate(${t.dx ?? 0}px, ${t.dy ?? 0}px)`);
    if (t.rotate) parts.push(`rotate(${t.rotate}deg)`);
    if (t.spin) parts.push(`rotateY(${t.spin}deg)`);
    if (t.scaleX !== undefined || t.scaleY !== undefined) parts.push(`scale(${t.scaleX ?? 1}, ${t.scaleY ?? 1})`);
    petAnim.style.transform = parts.join(' ');
  } else if (petAnim.style.transform) {
    petAnim.style.transform = '';
  }
  stage.style.transform = shake ? `translate(${shake.x.toFixed(1)}px, ${shake.y.toFixed(1)}px)` : '';
};
effects.onAliveChange = (alive) => {
  if (init?.platform === 'linux') perch.effectsActive(alive);
  scheduleShape();
  scheduleRender();
};
effects.onSfx = (id) => playSound(id);

// ---------- hit testing & click-through ----------

// The 3D hit test reads pixels back from the GPU; cache it per rendered frame and
// pointer position so an idle pet never pays for readPixels on every mousemove.
const hitCache = { x: NaN, y: NaN, seq: -1, hit: false };

function overPet(x: number, y: number): boolean {
  if (!petVisible || !pet) return false;
  const pad = 3;
  if (x < petRect.x - pad || x > petRect.x + petRect.width + pad || y < petRect.y - pad || y > petRect.y + petRect.height + pad) return false;
  if (is3d) {
    if (!pet3d) return true;
    if (hitCache.seq === frameSeq && Math.abs(hitCache.x - x) < 3 && Math.abs(hitCache.y - y) < 3) return hitCache.hit;
    const hit = pet3d.hitPixel(x - petRect.x, y - petRect.y);
    hitCache.x = x;
    hitCache.y = y;
    hitCache.seq = frameSeq;
    hitCache.hit = hit;
    return hit;
  }
  if (!sprite.ready) return false;
  let fx = ((x - petRect.x) / petRect.width) * sprite.frameWidth;
  const fy = ((y - petRect.y) / petRect.height) * sprite.frameHeight;
  if (pet.facing === -1) fx = sprite.frameWidth - fx;
  return sprite.hitPixel(fx, fy);
}

function hitTest(x: number, y: number): 'pet' | 'object' | 'ui' | null {
  if (!helpEl.hidden) {
    const r = helpEl.getBoundingClientRect();
    if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'ui';
  }
  if (chatOpen) {
    const r = chatEl.getBoundingClientRect();
    if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'ui';
  }
  if (wrapHit(x, y)) return 'ui';
  if (effects.isAlive && effects.hitObject(x, y)) return 'object';
  if (overPet(x, y)) return 'pet';
  return null;
}

function setInteractive(v: boolean): void {
  if (interactive === v) return;
  interactive = v;
  if (init?.platform !== 'linux') perch.setInteractive(v);
}

function updateHover(x: number, y: number): ReturnType<typeof hitTest> {
  if (gestures.isDown) return null;
  const hit = hitTest(x, y);
  setInteractive(hit !== null || chatOpen);
  petWrap.classList.toggle('grab', hit === 'pet');
  return hit;
}

/**
 * Petting is a hover rub with the button up (§6): the pure RubDetector decides,
 * the renderer only reports transitions and drives pose.pet.
 */
function syncRub(wasActive: boolean, x: number, y: number): void {
  const g = toGlobal(x, y);
  if (rub.active) {
    if (!wasActive) {
      rubSentIntensity = -1;
      runTrick('purr', Math.random());
    }
    if (Math.abs(rub.intensity - rubSentIntensity) >= 0.1 || !wasActive) {
      rubSentIntensity = rub.intensity;
      perch.gesture({ type: 'rub', x: g.x, y: g.y, value: rub.intensity });
    }
    if (!wasActive) scheduleRender(true);
  } else if (wasActive) {
    rubSentIntensity = -1;
    perch.gesture({ type: 'rubEnd', x: g.x, y: g.y });
  }
}

// rubEnd must not depend on the render loop (it stops when the pet hides or pauses),
// so a cheap timer re-steps the detector while a rub is active.
let rubTimer: number | null = null;
function armRubTimer(): void {
  if (rubTimer !== null || !rub.active) return;
  rubTimer = window.setTimeout(() => {
    rubTimer = null;
    if (!rub.active) return;
    const was = rub.active;
    if (!petVisible || pet?.paused) rub = defaultRubState();
    else rub = rubStep(rub, rub.lastX, 0, performance.now());
    syncRub(was, lastPointer.x, lastPointer.y);
    armRubTimer();
  }, 250);
}

function feedRub(x: number, y: number, now: number): void {
  const was = rub.active;
  rub = rubStep(rub, x, y, now);
  syncRub(was, x, y);
  armRubTimer();
}

function endRub(x: number, y: number): void {
  if (rub.lastT < 0 && !rub.active) return;
  const was = rub.active;
  rub = defaultRubState();
  syncRub(was, x, y);
}

/** Linux: report drawable/clickable rects (throttled). */
function scheduleShape(): void {
  if (init?.platform !== 'linux' || shapeTimer !== null) return;
  shapeTimer = window.setTimeout(() => {
    shapeTimer = null;
    const rects: Rect[] = [];
    if (petVisible) {
      const pad = 8;
      rects.push({ x: petRect.x - pad, y: petRect.y - pad - 48, width: petRect.width + pad * 2, height: petRect.height + pad * 2 + 72 });
    }
    for (const el of [bubbleEl, wrapEl, chatEl, captionEl, helpEl]) {
      if (el.hidden) continue;
      const r = el.getBoundingClientRect();
      rects.push({ x: r.left - 4, y: r.top - 4, width: r.width + 8, height: r.height + 16 });
    }
    rects.push(...effects.interactiveRects());
    const json = JSON.stringify(rects);
    if (json !== lastShapeJson) {
      lastShapeJson = json;
      perch.setShape({ full: false, rects });
    }
  }, 50);
}

// ---------- gestures ----------

let lastTapAt = 0;
let tapStreak = 0;
let chatArmedUntil = 0; // after a double tap, a hold opens chat

const gestures = new GestureTracker({
  onPress(x, y) {
    // immediate acknowledgement: a 6% squash impulse, rendered this frame (hides the 260 ms double-tap wait)
    pet3d?.impulse(0.06);
    endRub(x, y);
    const g = toGlobal(x, y);
    perch.gesture({ type: 'press', x: g.x, y: g.y });
    scheduleRender(true);
  },
  onTap(x, y) {
    const now = performance.now();
    tapStreak = now - lastTapAt < 1600 ? tapStreak + 1 : 1;
    lastTapAt = now;
    const g = toGlobal(x, y);
    perch.gesture({ type: 'tap', x: g.x, y: g.y, value: tapStreak });
    updateHover(x, y);
  },
  onDoubleTap(x, y) {
    const now = performance.now();
    tapStreak = now - lastTapAt < 1600 ? tapStreak + 2 : 2;
    lastTapAt = now;
    chatArmedUntil = now + 500;
    const g = toGlobal(x, y);
    perch.gesture({ type: 'doubleTap', x: g.x, y: g.y, value: tapStreak });
    updateHover(x, y);
  },
  onLongPress(x, y) {
    // press-and-hold = squish like a stress ball (double tap + hold = chat)
    if (performance.now() < chatArmedUntil + LONG_PRESS_MS) {
      openChat();
      return;
    }
    squishHeld = true;
    squishPoint = { x: ((x - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((y - petRect.y) / petRect.height) * 2 };
    const g = toGlobal(x, y);
    perch.gesture({ type: 'squishStart', x: g.x, y: g.y });
    scheduleRender(true);
  },
  onLongPressEnd(x, y, heldMs) {
    if (!squishHeld) return; // the hold opened chat instead
    squishHeld = false;
    const depth = squish;
    squishPoint = null;
    // release: the spring starts from the held depth and pops past rest → ~3 overshoots (ζ = 0.35);
    // pose.squish snaps to 0 on the same frame so the rig does not also ease it down
    pet3d?.release(depth);
    squish = 0;
    pet3d?.setPose({ squish: 0 });
    const g = toGlobal(x, y);
    perch.gesture({ type: 'squishEnd', x: g.x, y: g.y, value: heldMs });
    perch.gesture({ type: 'longPressEnd', x: g.x, y: g.y, value: heldMs });
    runTrick('boing', Math.random());
    scheduleRender(true);
    updateHover(x, y);
  },
  onDragStart(x, y) {
    petWrap.classList.add('grabbing');
    hideBubble();
    const g = toGlobal(x + grabOffset.dx, y + grabOffset.dy);
    perch.gesture({ type: 'dragStart', x: g.x, y: g.y });
    perch.gesture({ type: 'dragMove', x: g.x, y: g.y });
  },
  onDragMove(x, y) {
    const g = toGlobal(x + grabOffset.dx, y + grabOffset.dy);
    perch.gesture({ type: 'dragMove', x: g.x, y: g.y });
  },
  onDragEnd(x, y, vx, vy) {
    petWrap.classList.remove('grabbing');
    const g = toGlobal(x + grabOffset.dx, y + grabOffset.dy);
    perch.gesture({ type: 'dragEnd', x: g.x, y: g.y, vx, vy });
    // ragdoll tumble proportional to the throw (no spin under reduced motion, §7.3)
    tumbleV = reducedMotion() ? 0 : Math.max(-900, Math.min(900, vx * 0.9));
    updateHover(x, y);
    scheduleRender();
  },
});

window.addEventListener('mousemove', (e) => {
  const now = performance.now();
  const x = e.clientX;
  const y = e.clientY;
  lastPointer.x = x;
  lastPointer.y = y;
  if (gestures.isDown) return;
  updateHover(x, y); // pixel-accurate: grab cursor + click-through only
  // hover rub over the pet RECT (button up) feeds the RubDetector (§6): crossing transparent gaps
  // between ears/legs must not wipe the reversal history; its own 700 ms gap ends a stopped rub
  const pad = 6;
  const inRect = petVisible && x >= petRect.x - pad && x <= petRect.x + petRect.width + pad && y >= petRect.y - pad && y <= petRect.y + petRect.height + pad;
  if (inRect && !pet?.paused) feedRub(x, y, now);
  else endRub(x, y);
  // the loop already runs while the pet is visible; only wake it if it stopped (e.g. after hidden)
  if (is3d && petVisible && renderTimer === null) scheduleRender();
});

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const x = e.clientX;
  const y = e.clientY;
  if (chatOpen && hitTest(x, y) === 'ui') return;
  if (wrapHit(x, y)) return;
  const obj = effects.hitObject(x, y);
  if (obj) {
    effects.click(obj);
    e.preventDefault();
    return;
  }
  if (!overPet(x, y) || pet?.paused) {
    if (chatOpen) closeChat();
    return;
  }
  e.preventDefault();
  if (e.altKey && config?.settings.micEnabled) {
    void startListening();
    return;
  }
  grabOffset = { dx: petRect.x + petRect.width / 2 - x, dy: petRect.y + petRect.height - y };
  gestures.pointerDown(x, y);
});

window.addEventListener('pointermove', (e) => {
  if (!gestures.isDown) return;
  if (gestures.isLongPressed) {
    // while squishing, moving the pointer moves the squish point (never a drag)
    if (squishHeld) squishPoint = { x: ((e.clientX - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((e.clientY - petRect.y) / petRect.height) * 2 };
    return;
  }
  gestures.pointerMove(e.clientX, e.clientY);
});

window.addEventListener('pointerup', (e) => {
  if (gestures.isDown) gestures.pointerUp(e.clientX, e.clientY);
});

window.addEventListener('pointercancel', () => gestures.cancel());
window.addEventListener('blur', () => {
  if (gestures.isDragging || gestures.isLongPressed) gestures.cancel();
});
window.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => scheduleRender());

// ---------- chat ----------

function positionChat(): void {
  if (!chatOpen) return;
  const cx = petRect.x + petRect.width / 2;
  const x = Math.min(window.innerWidth - 140, Math.max(140, cx));
  chatEl.style.left = `${x}px`;
  chatEl.style.top = `${Math.min(window.innerHeight - 60, petRect.y + petRect.height + 10)}px`;
}

function openChat(): void {
  if (!petVisible) return;
  chatOpen = true;
  chatEl.hidden = false;
  positionChat();
  setInteractive(true);
  chatInput.value = '';
  chatInput.focus();
  scheduleShape();
  scheduleRender();
}

function closeChat(): void {
  chatOpen = false;
  chatEl.hidden = true;
  chatMeter.hidden = true;
  updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
}

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeChat();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    perch.chat(text);
  }
});

// ---------- voice (push-to-talk, local Whisper) ----------

async function startListening(): Promise<void> {
  if (listening || !config?.settings.micEnabled) return;
  try {
    if (!stt) {
      stt = new Stt({
        model: config.settings.whisperModel,
        onProgress: (p) => perch.sttProgress(p),
        onLevel: (lvl) => {
          const bar = chatMeter.querySelector('i') as HTMLElement | null;
          if (bar) bar.style.width = `${Math.round(lvl * 100)}%`;
        },
        onAutoStop: (text) => finishListening(text),
      });
      showCaption('loading speech model…', 4000);
      await stt.preload();
    }
    listening = true;
    chatMeter.hidden = false;
    if (!chatOpen) {
      chatEl.hidden = false;
      chatInput.hidden = true;
      positionChat();
    }
    showBubble('🎤 listening…', 15000, true);
    await stt.start();
    scheduleRender();
  } catch (err) {
    listening = false;
    showCaption(`mic: ${(err as Error).message}`, 3000);
    perch.log(`stt start failed: ${(err as Error).message}`);
  }
}

async function stopListening(): Promise<void> {
  if (!listening || !stt) return;
  const text = await stt.stop();
  finishListening(text);
}

function finishListening(text: string): void {
  if (!listening) return;
  listening = false;
  chatMeter.hidden = true;
  if (!chatOpen) chatEl.hidden = true;
  chatInput.hidden = false;
  hideBubble();
  const t = text.trim();
  if (t) {
    showCaption(`“${t}”`, 3000);
    perch.voiceText(t);
  } else {
    showCaption("(didn't catch that)", 1800);
  }
  scheduleRender();
}

// ---------- IPC ----------

perch.onInit((i, cfg, snap) => {
  init = i;
  effects.resize();
  void applyConfig(cfg).then(() => applyPet(snap));
  applyPet(snap);
  if (i.demo) perch.log(`overlay ready on display ${i.displayId} (${i.bounds.width}x${i.bounds.height})`);
});
perch.onConfig((cfg) => void applyConfig(cfg));
perch.onPet((snap) => applyPet(snap));
perch.onTrick(({ id, seed }) => runTrick(id, seed));
perch.onClearEffects(() => {
  effects.clear();
  hideBubble();
  hideWrap();
  cancelSpeech();
});
perch.onSay((msg) => say(msg));
perch.onChatOpen(() => (chatOpen ? closeChat() : openChat()));
perch.onListen((msg) => {
  if (msg.op === 'start') void startListening();
  else if (msg.op === 'stop') void stopListening();
  else if (listening && stt) {
    listening = false;
    void stt.stop();
    chatMeter.hidden = true;
    hideBubble();
  }
});
perch.onSfx((id) => playSound(id));

sprite.setFrameListener(() => {
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
});
