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

// squish / petting / tumble state
let squish = 0;
let squishTarget = 0;
let squishPoint: { x: number; y: number } | null = null;
let squishHeldSince = 0;
let petLevel = 0;
let rubDir = 0;
let rubFlips: number[] = [];
let tumble = 0;
let tumbleV = 0;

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

// ---------- 3D render loop (fps-capped, stops when nothing moves) ----------

let renderTimer: number | null = null;
let lastRender = 0;
let renderUntil = 0; // keep rendering at least until this time after a wake

function targetFps(): number {
  if (!pet || !petVisible || !is3d || document.hidden) return 0;
  const low = config?.settings.quality === 'low';
  if (pet.paused) return 0;
  const moving = pet.mode === 'walk' || pet.mode === 'run' || pet.mode === 'fall' || pet.mode === 'drag' || pet.mode === 'trick';
  const busy = moving || squish > 0.01 || petLevel > 0.01 || effects.isAlive || Math.abs(tumbleV) > 0.1 || chatOpen || listening;
  if (pet.mode === 'sleep' && !busy) return 2;
  if (busy) return low ? 24 : 30;
  return 10;
}

function scheduleRender(): void {
  renderUntil = performance.now() + 400;
  if (renderTimer === null) tick3d();
}

function tick3d(): void {
  renderTimer = null;
  const fps = targetFps();
  const now = performance.now();
  if (fps === 0 && now > renderUntil) {
    lastRender = 0;
    return;
  }
  const dt = lastRender ? Math.min(0.1, (now - lastRender) / 1000) : 1 / 30;
  lastRender = now;
  frame3d(dt);
  renderTimer = window.setTimeout(tick3d, 1000 / Math.max(fps, 10));
}

function frame3d(dt: number): void {
  if (!pet3d || !pet) return;
  // squish spring
  squish += (squishTarget - squish) * Math.min(1, dt * 14);
  petLevel = Math.max(0, petLevel - dt * 0.6);
  // throw tumble: spin while flying fast
  if (pet.mode === 'fall') {
    tumbleV += dt * 0; // keep whatever the throw gave
    tumble += tumbleV * dt;
  } else if (Math.abs(tumble % 360) > 1) {
    // settle upright
    const target = Math.round(tumble / 360) * 360;
    tumble += (target - tumble) * Math.min(1, dt * 8);
    if (Math.abs(target - tumble) < 1) tumble = target;
  }
  let glance: { x: number; y: number } | null = null;
  if (petVisible) {
    const cx = petRect.x + petRect.width / 2;
    const cy = petRect.y + petRect.height * 0.4;
    const dx = lastPointer.x - cx;
    const dy = cy - lastPointer.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 420 && dist > 1) {
      const k = Math.min(1, dist / 220);
      glance = { x: (dx / dist) * k, y: (dy / dist) * k };
    }
  }
  let breath = 0;
  if (pet.anim === 'breathe') {
    const t = (performance.now() - breatheStart) / 1000;
    breath = breathAt(PATTERNS[BREATHE_PATTERN], t).value;
  }
  pet3d.setPose({
    anim: listening ? 'listen' : thinking ? 'think' : pet.anim,
    facing: pet.facing,
    glance,
    squish,
    squishPoint,
    pet: petLevel,
    breath,
    dizzy: pet.anim === 'dizzy' ? 1 : 0,
  });
  if (Math.abs(tumble) > 0.5 && !activeTransform) pet3d.setTransform({ rotate: tumble });
  else if (!activeTransform) pet3d.setTransform(null);
  pet3d.frame(dt);
}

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

/** The pet says something: bubble + optional voice + action. */
function say(msg: SayMessage): void {
  thinking = !!msg.thinking;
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

function overPet(x: number, y: number): boolean {
  if (!petVisible || !pet) return false;
  const pad = 3;
  if (x < petRect.x - pad || x > petRect.x + petRect.width + pad || y < petRect.y - pad || y > petRect.y + petRect.height + pad) return false;
  if (is3d) return pet3d ? pet3d.hitPixel(x - petRect.x, y - petRect.y) : true;
  if (!sprite.ready) return false;
  let fx = ((x - petRect.x) / petRect.width) * sprite.frameWidth;
  const fy = ((y - petRect.y) / petRect.height) * sprite.frameHeight;
  if (pet.facing === -1) fx = sprite.frameWidth - fx;
  return sprite.hitPixel(fx, fy);
}

function hitTest(x: number, y: number): 'pet' | 'object' | 'ui' | null {
  if (chatOpen) {
    const r = chatEl.getBoundingClientRect();
    if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'ui';
  }
  if (wrapHit(x, y)) return 'ui';
  if (effects.hitObject(x, y)) return 'object';
  if (overPet(x, y)) return 'pet';
  return null;
}

function setInteractive(v: boolean): void {
  if (interactive === v) return;
  interactive = v;
  if (init?.platform !== 'linux') perch.setInteractive(v);
}

function updateHover(x: number, y: number): void {
  if (gestures.isDown) return;
  const hit = hitTest(x, y);
  setInteractive(hit !== null || chatOpen);
  petWrap.classList.toggle('grab', hit === 'pet');
}

/** Rubbing back and forth over the pet = petting. */
function trackRub(x: number, y: number, now: number): void {
  if (!overPet(x, y)) {
    rubDir = 0;
    return;
  }
  const dx = x - lastPointer.x;
  if (Math.abs(dx) < 2) return;
  const dir = Math.sign(dx);
  if (rubDir !== 0 && dir !== rubDir) {
    rubFlips.push(now);
    rubFlips = rubFlips.filter((t) => now - t < 1500);
    if (rubFlips.length >= 3) {
      const was = petLevel;
      petLevel = Math.min(1, petLevel + 0.35);
      if (was < 0.3 && petLevel >= 0.3) {
        const g = toGlobal(x, y);
        perch.gesture({ type: 'pet', x: g.x, y: g.y, value: petLevel });
        runTrick('purr', Math.random());
      }
      rubFlips = [];
      scheduleRender();
    }
  }
  rubDir = dir;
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
    for (const el of [bubbleEl, wrapEl, chatEl, captionEl]) {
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
    squishHeldSince = performance.now();
    squishTarget = 1;
    squishPoint = { x: ((x - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((y - petRect.y) / petRect.height) * 2 };
    const g = toGlobal(x, y);
    perch.gesture({ type: 'squishStart', x: g.x, y: g.y });
    scheduleRender();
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
    // ragdoll tumble proportional to the throw
    tumbleV = Math.max(-900, Math.min(900, vx * 0.9));
    updateHover(x, y);
    scheduleRender();
  },
});

function releaseSquish(x: number, y: number): void {
  if (squishTarget === 0) return;
  squishTarget = 0;
  squishPoint = null;
  const held = (performance.now() - squishHeldSince) / 1000;
  const g = toGlobal(x, y);
  perch.gesture({ type: 'squishEnd', x: g.x, y: g.y, value: held });
  runTrick('boing', Math.random());
  scheduleRender();
}

window.addEventListener('mousemove', (e) => {
  const now = performance.now();
  trackRub(e.clientX, e.clientY, now);
  lastPointer = { x: e.clientX, y: e.clientY };
  updateHover(e.clientX, e.clientY);
  if (is3d && petVisible) scheduleRender();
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
  if (gestures.isDown) {
    if (squishTarget > 0) {
      // while squishing, moving the pointer moves the squish point (no drag)
      squishPoint = { x: ((e.clientX - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((e.clientY - petRect.y) / petRect.height) * 2 };
      return;
    }
    gestures.pointerMove(e.clientX, e.clientY);
  }
});

window.addEventListener('pointerup', (e) => {
  if (squishTarget > 0) {
    releaseSquish(e.clientX, e.clientY);
    gestures.cancel();
    return;
  }
  if (gestures.isDown) gestures.pointerUp(e.clientX, e.clientY);
});

window.addEventListener('pointercancel', () => {
  if (squishTarget > 0) releaseSquish(lastPointer.x, lastPointer.y);
  gestures.cancel();
});
window.addEventListener('blur', () => {
  if (squishTarget > 0) releaseSquish(lastPointer.x, lastPointer.y);
  if (gestures.isDragging) gestures.cancel();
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
