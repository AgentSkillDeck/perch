import type { OverlayInit, PetSnapshot, Rect, RuntimeConfig } from '../../shared/ipc.js';
import { getTrick } from '../../shared/tricks/index.js';
import type { PetRectInfo, PetTransform, TrickContext } from '../../shared/tricks/types.js';
import { Effects } from './effects.js';
import { GestureTracker } from './gestures.js';
import { Sprite } from './sprite.js';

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
const fxCanvas = $<HTMLCanvasElement>('fx');
const bubbleEl = $('bubble');
const zzzEl = $('zzz');

const sprite = new Sprite(petCanvas);
const effects = new Effects(fxCanvas, sprite);

let init: OverlayInit | null = null;
let config: RuntimeConfig | null = null;
let pet: PetSnapshot | null = null;
/** pet rect in overlay-local CSS px */
let petRect: Rect = { x: 0, y: 0, width: 64, height: 64 };
let petVisible = false;
let interactive = false;
let bubbleTimer: number | null = null;
let bubbleVisible = false;
let shapeTimer: number | null = null;
let lastShapeJson = '';
let grabOffset = { dx: 0, dy: 0 };
let lastPointer = { x: 0, y: 0 };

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
  petCanvas.style.width = `${snap.width}px`;
  petCanvas.style.height = `${snap.height}px`;
  petFlip.style.transform = snap.facing === -1 ? 'scaleX(-1)' : '';

  sprite.setAnimation(snap.anim);
  sprite.setPaused(snap.paused || !petVisible);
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

  positionBubble();
  scheduleShape();

  // If the pet moved out from under a hovering cursor, release the window.
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
}

function applyConfig(cfg: RuntimeConfig): void {
  const sheetChanged = !config || config.pack.sheetUrl !== cfg.pack.sheetUrl;
  config = cfg;
  if (sheetChanged) {
    sprite.load(cfg.pack.manifest, cfg.pack.sheetUrl);
    effects.clear();
  }
  if (!cfg.settings.speechBubbles) hideBubble();
}

// ---------- speech bubble ----------

function positionBubble(): void {
  if (!bubbleVisible) return;
  const cx = petRect.x + petRect.width / 2;
  const top = petRect.y - 10;
  const bw = bubbleEl.offsetWidth || 120;
  const x = Math.min(window.innerWidth - bw / 2 - 6, Math.max(bw / 2 + 6, cx));
  bubbleEl.style.left = `${x}px`;
  bubbleEl.style.top = `${Math.max(bubbleEl.offsetHeight + 12, top)}px`;
}

function showBubble(text: string, ms: number): void {
  if (!config?.settings.speechBubbles) return;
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
  bubbleEl.classList.remove('show');
  bubbleEl.hidden = true;
  if (bubbleTimer !== null) clearTimeout(bubbleTimer);
  bubbleTimer = null;
  scheduleShape();
}

// ---------- tricks ----------

function makeContext(seed: number): TrickContext {
  return {
    pet: petInfo(),
    view: { width: window.innerWidth, height: window.innerHeight },
    scale: pet?.scale ?? 1,
    quips: config?.quips ?? [],
    rng: seededRng(seed),
    spawn: (p) => effects.spawn(p),
    sticker: (s) => effects.sticker(s),
    ball: (b, onLand) => effects.throwBall(b, onLand),
    bubble: (text, ms) => showBubble(text, ms),
    petTransform: (ms, fn) => effects.petTransform(ms, fn),
    shake: (ms, amp) => effects.shake(ms, amp),
    after: (ms, fn) => effects.after(ms, fn),
    fetchTarget: (x) => perch.fetchTarget(toGlobal(x, 0).x),
  };
}

function runTrick(id: string, seed: number): void {
  const trick = getTrick(id);
  if (!trick || !petVisible) return;
  try {
    trick.run(makeContext(seed));
  } catch (err) {
    perch.log(`trick ${id} failed: ${(err as Error).message}`);
  }
}

effects.onFrame = (t: PetTransform | null, shake) => {
  if (t) {
    const parts: string[] = [];
    if (t.dx || t.dy) parts.push(`translate(${t.dx ?? 0}px, ${t.dy ?? 0}px)`);
    if (t.rotate) parts.push(`rotate(${t.rotate}deg)`);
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
};

// ---------- hit testing & click-through ----------

function overPet(x: number, y: number): boolean {
  if (!petVisible || !pet || !sprite.ready) return false;
  const pad = 3;
  if (x < petRect.x - pad || x > petRect.x + petRect.width + pad || y < petRect.y - pad || y > petRect.y + petRect.height + pad) return false;
  let fx = ((x - petRect.x) / petRect.width) * sprite.frameWidth;
  const fy = ((y - petRect.y) / petRect.height) * sprite.frameHeight;
  if (pet.facing === -1) fx = sprite.frameWidth - fx;
  return sprite.hitPixel(fx, fy);
}

function hitTest(x: number, y: number): 'pet' | 'object' | null {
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
  if (gestures.isDown) return; // keep the window while a press/drag is in progress
  const hit = hitTest(x, y);
  setInteractive(hit !== null);
  petWrap.classList.toggle('grab', hit === 'pet');
}

/** Linux: report drawable/clickable rects (throttled). */
function scheduleShape(): void {
  if (init?.platform !== 'linux' || shapeTimer !== null) return;
  shapeTimer = window.setTimeout(() => {
    shapeTimer = null;
    const rects: Rect[] = [];
    if (petVisible) {
      const pad = 6;
      rects.push({ x: petRect.x - pad, y: petRect.y - pad - 40, width: petRect.width + pad * 2, height: petRect.height + pad * 2 + 40 });
    }
    if (bubbleVisible) {
      const r = bubbleEl.getBoundingClientRect();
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

const gestures = new GestureTracker({
  onTap(x, y) {
    const g = toGlobal(x, y);
    perch.gesture({ type: 'tap', x: g.x, y: g.y });
    updateHover(x, y);
  },
  onDoubleTap(x, y) {
    const g = toGlobal(x, y);
    perch.gesture({ type: 'doubleTap', x: g.x, y: g.y });
    updateHover(x, y);
  },
  onLongPress(x, y) {
    const g = toGlobal(x, y);
    perch.gesture({ type: 'longPress', x: g.x, y: g.y });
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
    updateHover(x, y);
  },
});

window.addEventListener('mousemove', (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
  updateHover(e.clientX, e.clientY);
});

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const x = e.clientX;
  const y = e.clientY;
  const obj = effects.hitObject(x, y);
  if (obj) {
    effects.click(obj);
    e.preventDefault();
    return;
  }
  if (!overPet(x, y) || pet?.paused) return;
  e.preventDefault();
  // Keep the feet point under the same spot of the sprite while dragging.
  grabOffset = { dx: petRect.x + petRect.width / 2 - x, dy: petRect.y + petRect.height - y };
  gestures.pointerDown(x, y);
});

window.addEventListener('pointermove', (e) => {
  if (gestures.isDown) gestures.pointerMove(e.clientX, e.clientY);
});

window.addEventListener('pointerup', (e) => {
  if (gestures.isDown) gestures.pointerUp(e.clientX, e.clientY);
});

window.addEventListener('pointercancel', () => gestures.cancel());
window.addEventListener('blur', () => {
  if (gestures.isDragging) gestures.cancel();
});
window.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- IPC ----------

perch.onInit((i, cfg, snap) => {
  init = i;
  effects.resize();
  applyConfig(cfg);
  applyPet(snap);
  if (i.demo) perch.log(`overlay ready on display ${i.displayId} (${i.bounds.width}x${i.bounds.height})`);
});

perch.onConfig((cfg) => applyConfig(cfg));
perch.onPet((snap) => applyPet(snap));
perch.onTrick(({ id, seed }) => runTrick(id, seed));
perch.onClearEffects(() => {
  effects.clear();
  hideBubble();
});

sprite.setFrameListener(() => {
  // Frame changed under a hovering cursor: re-check pixel hit cheaply.
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
});
