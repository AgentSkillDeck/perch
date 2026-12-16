import type { PetCoat } from '../../shared/coat.js';
import { DEFAULT_JITTER, SYNTH_JITTER, drawJitter } from '../../shared/sound-jitter.js';
import { volumeGain } from '../../shared/settings.js';
import { mouthFrom } from './mouth.js';
import { noteColor } from '../../shared/notes.js';
import { SPECIES_CALL, clipFor, splitVoice, voiced } from '../../shared/sound-map.js';
import { advanceGait, stepGaitShown, strideFor } from '../../shared/gait.js';
import { shouldReportPointer } from '../../shared/pointer-seen.js';
import type { OverlayInit, PetSnapshot, PlayView, Rect, RuntimeConfig, SayMessage, TrickMessage } from '../../shared/ipc.js';
import { askClick, ASK_ARM_MS, type AskPress, type AskView } from '../../shared/agent-hooks.js';
import { CompanionView, COALESCE_MS } from './companion.js';
import { GuestLayer } from './guests.js';
import { breathAt, PATTERNS } from '../../shared/breathing.js';
import { getTrick } from '../../shared/tricks/index.js';
import { BREATHE_PATTERN } from '../../shared/tricks/breathe.js';
import type { BubbleWrapSpec, PetRectInfo, PetTransform, TrickContext } from '../../shared/tricks/types.js';
import { Effects3D } from './effects3d.js';
import { GestureTracker, LONG_PRESS_MS } from './gestures.js';
import { Pet3D } from './pet3d.js';
import { zzzPlacement } from './zzz.js';
import { SeasonEdge } from './season-edge.js';
import { FloorShadow } from './floor-shadow.js';
import { edgeHasSnow } from '../../shared/seasons/events.js';
import { getRig } from './pets/index.js';
import { Sprite } from './sprite.js';
import { spriteMiniRig } from './sprite-mini.js';
import { Sfx, trackSource } from '../voice/sfx.js';
import { MicError, MicRecorder, hasMicrophone, warmVoices } from '../voice/mimic.js';
import { renderMimicVoice, sayInVoice } from '../voice/mimic-voice.js';
import { copyVoiceOn } from '../../shared/voice-profiles.js';
import { MAX_RECORD_MS, REPLY_DELAY_MS } from '../../shared/lyrebird/accent.js';
import { HEARD_NOTHING, micProblemFor } from '../../shared/lyrebird/mic.js';
import { parseMimicMessage } from '../../shared/lyrebird/mimic.js';
import { ClipPlayer } from '../voice/clips.js';
import { cancelSpeech, speak } from '../voice/tts.js';
import { Stt } from '../voice/stt.js';
import { defaultRubState, rubStep, type RubState } from '../../shared/behaviour/rub.js';
import { boxZones, defaultStrokeState, endStroke, headZones, sleepsThrough, strokeStep, type StrokeState } from '../../shared/behaviour/touch.js';
import { DEFAULT_MICROS, defaultMicroState, dueMicros, type MicroCtx, type MicroDef, type MicroState } from '../../shared/behaviour/micro.js';
import { getSpecies } from '../../shared/species/index.js';
import { approach } from './pets/rig-utils.js';
import { FPS, GLANCE_RADIUS_PX, HOVER_MS, type LoopInput, microKeyframes, nextMicroAt, nextWake, planStep, scaleMicros, SETTLE_MS, targetFps as tierFps } from './render-tiers.js';
import { capFps, effectiveQuality } from '../../shared/power.js';
import { derivePalette } from '../../shared/pet-palette.js';
import { glowBoost } from '../../shared/gltf-extras.js';
import { defaultWardrobe, effectiveWear, type Wear } from '../../shared/wardrobe.js';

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
let pet3dCanvas = $<HTMLCanvasElement>('pet3d');
const fxCanvas = $<HTMLCanvasElement>('fx');
const bubbleEl = $('bubble');
const threadEl = $('thread');
const msgUserEl = $('msg-user');
const msgPetEl = $('msg-pet');
const bubbleUserEl = $('bubble-user');
const senderDot = $('sender-dot');
const senderName = $('sender-name');
const zzzEl = $('zzz');
const focusPropEl = $('focus-prop');
let focusPropKey = '';
const stickersEl = $('stickers');
const wrapEl = $('bubblewrap');
const captionEl = $('caption');
const chatEl = $('chat');
const chatInput = $<HTMLInputElement>('chat-input');
const chatForm = $<HTMLFormElement>('chat-form');
const chatMic = $<HTMLButtonElement>('chat-mic');
const chatSend = $<HTMLButtonElement>('chat-send');
const chatCancel = $<HTMLButtonElement>('chat-cancel');
const chatWave = $('chat-wave');
const chatListenLabel = $('chat-listen-label');
const chatNote = $('chat-note');
const chatNoteText = $('chat-note-text');
const chatNoteAction = $<HTMLButtonElement>('chat-note-action');

const sprite = new Sprite(petCanvas);
const sfx = new Sfx();
const clips = new ClipPlayer(() => audioContext());
void clips.load();
let pet3d: Pet3D | null = null;
let is3d = false;

let init: OverlayInit | null = null;
let config: RuntimeConfig | null = null;
let pet: PetSnapshot | null = null;
let petRect: Rect = { x: 0, y: 0, width: 64, height: 64 };
let petVisible = false;
let interactive = false;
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
// the lyrebird's voice copy (see "the lyrebird" near the end): the mic is open / a hold opened it / think and sing until
let lyreRec: MicRecorder | null = null;
let lyreListening = false;
let lyreHoldActive = false;
let lyreThinkingUntil = 0;
let lyreSingingUntil = 0;
const nowMs = (): number => performance.now();
let squishPoint: { x: number; y: number } | null = null;
let petLevel = 0; // smoothed pose.pet
let rub: RubState = defaultRubState();
/** headpat / belly-rub detector, fed the same button-up hover samples as the rub (src/shared/behaviour/touch.ts) */
let stroke: StrokeState = defaultStrokeState();
let rubSentIntensity = -1;
let micro: MicroState = defaultMicroState();
const microFired: string[] = []; // reused each frame (no per-frame allocation)
let tumble = 0;
let tumbleV = 0;

const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
/** §7.3: main resolves settings + OS; the renderer falls back to the media query (Linux). */
function reducedMotion(): boolean {
  return config?.reducedMotion ?? motionQuery.matches;
}

// pet rain copies: a fresh rig for 3D pets, a textured plane of the idle frame for 2D ones (gallery issue 3)
// no MSAA on the full-screen layer whatever the quality: small fast particles do not need it (perf/REPORT.md fix 4)
const seasonEdge = new SeasonEdge(stage);
const floorShadow = new FloorShadow(stage);
const effects = new Effects3D(fxCanvas, stickersEl, () => (is3d ? pet3d?.makeCopy() ?? null : spriteMiniRig(sprite)), false);
effects.viewSize = () => ({ width: viewW(), height: viewH() });

// ---------- the other pets (multi-pet, design/multi-pet/SPEC.md A.1): same window, own rig, bubble and gestures ----------

const companions = new Map<string, CompanionView>();
/** snapshots that arrived before the config that creates their view */
const pendingCompanion = new Map<string, PetSnapshot>();
/** the companion the pointer went down on: it owns the pointer until up (hover-router.ts rule) */
let companionDown: CompanionView | null = null;

function companionEnv(): ConstructorParameters<typeof CompanionView>[1] {
  return {
    stage,
    toLocal,
    low: () => isLow(),
    profile: () => config?.powerProfile,
    reducedMotion: () => reducedMotion(),
    quality: () => effectiveQuality(config?.settings.quality ?? 'high', config?.powerProfile),
    pointer: () => lastPointer,
    leadBox: () => (petVisible ? petRect : null),
    leadBubble: () => {
      if (threadEl.hidden) return null;
      const r = rectOf(threadEl);
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    },
    view: () => ({ x: 0, y: 0, width: viewW(), height: viewH() }),
    onDrew: (now) => leadPiggyback(now),
    log: (m) => perch.log(m),
  };
}

/** What one pet shows (wardrobe): its equipped items that are wearable now. */
function wearOf(cfg: RuntimeConfig, petId: string): Wear {
  const guest = cfg.companions?.find((c) => c.petId === petId)?.wear; // a visitor (pet card) brings its own
  if (guest) return guest;
  const p = cfg.settings.pets.find((x) => x.id === petId);
  return effectiveWear(p?.wear, cfg.settings.wardrobe ?? defaultWardrobe());
}

/** A pet's coat and markings (Den › Pets › Coat & markings); a visitor from a pet card has none. */
function coatOf(cfg: RuntimeConfig, petId: string): PetCoat | null {
  return cfg.settings.pets.find((x) => x.id === petId)?.coat ?? null;
}

function syncCompanions(cfg: RuntimeConfig, qualityChanged: boolean): void {
  const want = new Map((cfg.companions ?? []).map((c) => [c.petId, c]));
  for (const [id, v] of companions) {
    if (!want.has(id)) {
      v.destroy();
      companions.delete(id);
    }
  }
  for (const [id, info] of want) {
    let v = companions.get(id);
    if (!v) {
      v = new CompanionView(info, companionEnv(), (g) => perch.gesture({ ...(g as Parameters<typeof perch.gesture>[0]), petId: id }));
      companions.set(id, v);
      const snap = pendingCompanion.get(id);
      pendingCompanion.delete(id);
      v.setWear(wearOf(cfg, id));
      v.setCoat(coatOf(cfg, id));
      void v.setInfo(info, true).then(() => snap && v!.apply(snap));
      if (snap) v.apply(snap);
    } else {
      v.setWear(wearOf(cfg, id));
      v.setCoat(coatOf(cfg, id));
      void v.setInfo(info, qualityChanged);
    }
  }
}

/** Pets on this display, topmost first: the snapshot z (main's z-order), the lead winning ties. */
function petsTopFirst(): ('lead' | CompanionView)[] {
  const list: { p: 'lead' | CompanionView; z: number; n: number }[] = [{ p: 'lead', z: pet?.z ?? 1, n: 0 }];
  let n = 1;
  for (const c of companions.values()) list.push({ p: c, z: c.snap?.z ?? 1, n: n++ });
  return list.sort((a, b) => b.z - a.z || a.n - b.n).map((x) => x.p);
}

/** The pet under the pointer (pixel-accurate), topmost first. */
function petAt(x: number, y: number): 'lead' | CompanionView | null {
  for (const p of petsTopFirst()) {
    if (p === 'lead' ? overPet(x, y) : p.hit(x, y)) return p;
  }
  return null;
}

// ---------- toy and laser dot (games, attention step 5): DOM only, drawn only while a game is live ----------

const toyEl = document.createElement('div');
toyEl.id = 'toy';
toyEl.hidden = true;
const laserEl = document.createElement('div');
laserEl.id = 'laser';
laserEl.hidden = true;
// "Deliver a note": the sticky note in a pet's mouth during the errand (the placed note is its own window)
const noteEl = document.createElement('div');
noteEl.id = 'carried-note';
noteEl.hidden = true;
stage.append(toyEl, laserEl, noteEl);
let play: PlayView | null = null;
let toyDown: { samples: { x: number; y: number; t: number }[] } | null = null;
const TOY_GLYPH: Record<string, string> = { ball: '', yarn: '🧶', pebble: '', gem: '💎' };

/** a toy or laser was already out on the last update (warm the audio once per game, not per frame) */
let play0 = false;
function applyPlay(v: PlayView | null): void {
  play = v;
  const id = init?.displayId;
  const toy = v?.toy && v.toy.displayId === id ? v.toy : null;
  // a game started from the panel never passes the pointer over a pet: open the audio as soon as the toy is out,
  // so the first bounce or pounce is not late (the output was closed after 30 s of quiet)
  if ((toy || (v?.laser && v.laser.displayId === id)) && !play0) warmAudio();
  play0 = !!(toy || v?.laser);
  toyEl.hidden = !toy;
  if (toy) {
    const l = toLocal(toy.x, toy.y);
    toyEl.dataset.kind = toy.kind;
    toyEl.textContent = TOY_GLYPH[toy.kind] ?? '';
    // carried in a pet's mouth: draw it at that pet's real mouth, a little smaller, so it is clearly held
    const carrier = toy.carriedBy ? carrierMouth(toy.carriedBy) : null;
    const size = carrier ? Math.round(toy.size * 0.85) : toy.size;
    const at = carrier ?? l;
    toyEl.classList.toggle('carried', !!carrier);
    toyEl.style.width = toyEl.style.height = `${size}px`;
    toyEl.style.fontSize = `${Math.round(size * 0.9)}px`;
    toyEl.style.transform = `translate(${(at.x - size / 2).toFixed(1)}px, ${(at.y - size / 2).toFixed(1)}px)`;
  }
  placeCarriedNote();
  const dot = v?.laser && v.laser.displayId === id ? v.laser : null;
  laserEl.hidden = !dot;
  if (dot) {
    const l = toLocal(dot.x, dot.y);
    laserEl.style.transform = `translate(${(l.x - 5).toFixed(1)}px, ${(l.y - 5).toFixed(1)}px)`;
  }
  scheduleShape();
}

/** The carried note at its pet's mouth (on every update, and on every lead frame so it never lags the walk). */
function placeCarriedNote(): void {
  const note = play?.note && play.note.displayId === init?.displayId ? play.note : null;
  const at = note ? carrierMouth(note.petId) : null;
  noteEl.hidden = !at;
  if (!note || !at) return;
  const c = noteColor(note.color);
  if (noteEl.dataset.color !== c.id) {
    noteEl.dataset.color = c.id;
    noteEl.style.background = c.paper;
    noteEl.style.borderTopColor = c.ink;
  }
  const s = note.size;
  noteEl.style.width = noteEl.style.height = `${s}px`;
  // held by its top corner, hanging a little below the mouth
  noteEl.style.transform = `translate(${(at.x - s / 2).toFixed(1)}px, ${(at.y - s * 0.2).toFixed(1)}px) rotate(${pet && pet.facing < 0 ? 8 : -8}deg)`;
}

/** The mouth of the pet carrying the toy, in window px (the lead or a companion on this display). */
function carrierMouth(petId: string): { x: number; y: number } | null {
  const c = companions.get(petId);
  if (c) return c.visible ? c.mouthAnchor() : null;
  if (!pet || !petVisible) return null;
  return mouthFrom(headAnchor(), pet.facing, petRect.width);
}

function toyHit(x: number, y: number): boolean {
  if (toyEl.hidden || !play?.toy) return false;
  const r = rectOf(toyEl);
  return x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6;
}

// ---------- helpers ----------

function toLocal(gx: number, gy: number): { x: number; y: number } {
  const b = init?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
  return { x: gx - b.x, y: gy - b.y };
}
function toGlobal(lx: number, ly: number): { x: number; y: number } {
  const b = init?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
  return { x: lx + b.x, y: ly + b.y };
}
// ---------- window frame ----------
//
// The overlay window is pet-sized and follows the pet (src/main/overlay-frame.ts); it covers the whole display only
// while effects run. Layout stays in display-local CSS px: #stage is display-sized and shifted by the window's
// origin, so nothing else needs to know where the window is.

/** the window's rect, display-local (main sends it with every snapshot that moved the window) */
let frame: Rect = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
let shakeOffset: { x: number; y: number } | null = null;

function viewW(): number {
  return init?.bounds.width ?? window.innerWidth;
}
function viewH(): number {
  return init?.bounds.height ?? window.innerHeight;
}
function applyStage(): void {
  const x = -frame.x + (shakeOffset?.x ?? 0);
  const y = -frame.y + (shakeOffset?.y ?? 0);
  stage.style.transform = x || y ? `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` : '';
}
/** Main moved or resized the window (null/undefined: hidden or unchanged, keep the last layout). */
function applyFrame(f: Rect | null | undefined): void {
  if (!f) return;
  if (f.x === frame.x && f.y === frame.y && f.width === frame.width && f.height === frame.height) return;
  frame = { x: f.x, y: f.y, width: f.width, height: f.height };
  applyStage();
  // the window moved under a still pointer: no mousemove comes, so re-test what is under it now
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
}
/** A pointer event's position, display-local. mac/win: from the screen position, which stays right while the window
 * is moving under a drag; Linux (Wayland has no global coordinates): window position + the frame. */
function ptX(e: MouseEvent): number {
  return init && init.platform !== 'linux' ? e.screenX - init.bounds.x : e.clientX + frame.x;
}
function ptY(e: MouseEvent): number {
  return init && init.platform !== 'linux' ? e.screenY - init.bounds.y : e.clientY + frame.y;
}
/** An element's box, display-local. */
function rectOf(el: Element): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  return { left: r.left + frame.x, top: r.top + frame.y, right: r.right + frame.x, bottom: r.bottom + frame.y, width: r.width, height: r.height };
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
/** Where the pet can be drawn, display-local: the pet box, or the 3D canvas when it is bigger or offset (hops, flips). */
function petDrawRect(): Rect {
  if (!is3d || !pet3d) return petRect;
  const c = pet3d.canvasRect();
  const x = Math.min(petRect.x, petRect.x + c.x);
  const y = Math.min(petRect.y, petRect.y + c.y);
  return { x, y, width: Math.max(petRect.x + petRect.width, petRect.x + c.x + c.width) - x, height: Math.max(petRect.y + petRect.height, petRect.y + c.y + c.height) - y };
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
/** The one shared AudioContext (sfx.ts): created lazily and closed 30 s after the last sound with no tracked source. */
function audioContext(): AudioContext {
  return sfx.context as AudioContext;
}
function soundsOn(): boolean {
  return !!config?.settings.sounds;
}
/**
 * `clip:<species>/<id>` plays a recorded clip (resources/sounds), `loop:<key>` / `stop:<key>` run a loop,
 * anything else is a synthesised Sfx id. A clip that is not in the manifest falls back to the synth voice of
 * the same name when there is one.
 */
/** The synthesised voice of the same name as a clip id (`bunny/thump1` → `thump`; `dog/bark2` has none). */
function synthFor(key: string): Parameters<Sfx['play']>[0] | null {
  const synth = key.split('/')[1]?.replace(/\d+$/, '');
  return synth && (sfx.ids as string[]).includes(synth) ? (synth as Parameters<Sfx['play']>[0]) : null;
}
/**
 * "Pet sounds" voice (the voiceMode id stays 'gibberish' for old settings files): when a pet says something (a reply,
 * an alert, a reminder) it makes one short sound of its own, a meow, quack or squeak, instead of a synthesised babble.
 */
let petVoiceAt = 0;
function petVoice(sp: string): void {
  const now = performance.now();
  if (now - petVoiceAt < 1500) return; // a burst of lines makes one sound, not a chorus
  petVoiceAt = now;
  const id = SPECIES_CALL[sp];
  if (!id) return;
  const clip = clipFor(sp, id);
  if (clip) playSound(voiced(`clip:${clip}`, sp));
  else if ((sfx.ids as string[]).includes(id)) playSound(voiced(id, sp));
}
function playSound(raw: string): void {
  // a pet with its own voice over shared clips (a retriever's deep woof, a doodle's yap): sound-map CLIP_VOICE
  const { msg: id, voice } = splitVoice(raw);
  // stops are honoured even with sounds off, so a loop never outlives the setting (review M11)
  if (id.startsWith('stop:')) {
    clips.stop(id.slice(5));
    return;
  }
  if (!soundsOn()) return;
  // the lyrebird copying a sound: a bird it knows, another pet's call or a Perch chime, in its own pitch
  const mimic = id.startsWith('mimic:') ? parseMimicMessage(id) : null;
  if (mimic) {
    if (mimic.sound.startsWith('clip:')) {
      const key = mimic.sound.slice(5);
      if (!clips.play(key, { loop: false, detune: mimic.detune })) {
        const synth = synthFor(key);
        if (synth) sfx.play(synth, { detune: mimic.detune });
      }
    } else if ((sfx.ids as string[]).includes(mimic.sound)) sfx.play(mimic.sound as Parameters<Sfx['play']>[0], { detune: mimic.detune });
    return;
  }
  if (id.startsWith('loop:')) {
    clips.play(id.slice(5), { loop: true, gain: 0.45 * (voice?.gain ?? 1), ...(voice ? { voice } : {}) });
    return;
  }
  if (id.startsWith('clip:')) {
    const key = id.slice(5);
    if (clips.play(key, { loop: false, ...(voice ? { voice } : {}) })) return; // a one-shot, even for a clip the manifest marks as a loop (purr)
    const synth = synthFor(key);
    if (synth) sfx.play(synth, voice ? { detune: voice.semitones + drawJitter(DEFAULT_JITTER).detune } : {});
    return;
  }
  const j = SYNTH_JITTER[id];
  const vary = j ? drawJitter(j).detune : voice ? drawJitter(DEFAULT_JITTER).detune : 0;
  sfx.play(id as Parameters<Sfx['play']>[0], j || voice ? { detune: (voice?.semitones ?? 0) + vary } : {});
}
// a listed clip that fails to fetch or decode falls back to the synth voice (review L20)
clips.onMissing = (key) => {
  const synth = synthFor(key);
  if (synth && soundsOn()) sfx.play(synth);
};

// ---------- pet placement ----------

function applyPet(snap: PetSnapshot): void {
  const prev = pet;
  pet = snap;
  const local = toLocal(snap.x, snap.y);
  petRect = { x: local.x - snap.width / 2, y: local.y - snap.height, width: snap.width, height: snap.height };

  const w = viewW();
  const h = viewH();
  // shy hides the pet for real (snap.visible), not just by moving it off-screen (perf/REPORT.md offender 6)
  petVisible = snap.visible && petRect.x + petRect.width > -4 && petRect.x < w + 4 && petRect.y + petRect.height > -4 && petRect.y < h + 4;
  // falling: the shadow waits on the ground it will land on, not under the feet in mid-air
  const ground = snap.groundY !== undefined ? toLocal(snap.x, snap.groundY).y : null;
  pet3d?.setAirborne(floorShadow.update(local.x, local.y, ground, snap.width, petVisible && !snap.paused));
  const rec = document.getElementById('rec-dot');
  if (rec) {
    rec.hidden = !snap.recording || !petVisible;
    if (!rec.hidden) {
      rec.style.left = `${Math.round(petRect.x + petRect.width * 0.5 + (snap.facing === 1 ? 1 : -1) * petRect.width * 0.22)}px`;
      rec.style.top = `${Math.round(petRect.y + petRect.height * 0.08)}px`;
    }
  }
  petWrap.hidden = !petVisible;
  petWrap.style.zIndex = String(snap.z ?? 1);

  const jump = snap.mode === 'drag' || prev === null || Math.abs((prev?.x ?? 0) - snap.x) > 200 || Math.abs((prev?.y ?? 0) - snap.y) > 200;
  // Gait phase advances with distance travelled (no foot sliding); teleports and drags don't count.
  const nowMs = performance.now();
  if (prev && !jump && snap.mode !== 'fall' && snap.y === prev.y) {
    // any ground translation counts, whatever the mode: legs must step whenever the pet moves
    const dx = snap.x - prev.x;
    gait = advanceGait(gait, dx, strideFor(species(), snap.height));
    const dtS = Math.max(0.016, (nowMs - lastSnapAt) / 1000);
    petSpeed = Math.abs(dx) / dtS;
  } else {
    petSpeed = 0;
  }
  if (dbg) dbg.snaps.push({ t: Math.round(nowMs), mode: snap.mode, anim: snap.anim, x: Math.round(snap.x * 10) / 10, dx: prev ? Math.round((snap.x - prev.x) * 10) / 10 : 0, gait: Math.round(gait * 100) / 100 });
  lastSnapAt = nowMs;
  // 3D: the pet box moves in the next drawn frame, together with the WebGL pose, so a walk presents one frame per
  // render instead of one per snapshot plus one per render (each presented frame costs ~1 % of a core)
  petWrapCss = `translate3d(${petRect.x.toFixed(2)}px, ${petRect.y.toFixed(2)}px, 0)`;
  if (!is3d || !petVisible) applyPetWrap();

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
  const zzzWasHidden = zzzEl.hidden;
  zzzEl.hidden = !zzzDue(snap);
  zzzEl.classList.toggle('css-anim', !is3d);
  if (zzzWasHidden && !zzzEl.hidden) setZzzLadder();
  setFocusProp(snap);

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

  if (!petVisible && !threadEl.hidden) hideThread(true);
  // the pet left this display (or hid): its compose goes with it, so nothing here keeps focus or clicks
  if (!petVisible && chatOpen) closeChat();
  positionThread();
  positionChat();
  scheduleShape();
  // only a snapshot that changes pixels wakes the loop: at rest it draws nothing, and a wake costs ~1 % per frame
  // a travelling pet draws one frame per snapshot (main ticks at the travel rate), so frames and snapshots stay in step
  if (!prev || visualChange(prev, snap)) {
    const moved = !!prev && (prev.x !== snap.x || prev.y !== snap.y);
    scheduleRender(moved, !prev || snap.anim !== prev.anim || snap.mode !== prev.mode || snap.width !== prev.width || snap.height !== prev.height);
  }
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
}

/** Fields of a snapshot that change what the overlay draws (not mood or tempo: they drift with the needs). */
function visualChange(a: PetSnapshot, b: PetSnapshot): boolean {
  return (
    a.x !== b.x ||
    a.y !== b.y ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.anim !== b.anim ||
    a.mode !== b.mode ||
    a.facing !== b.facing ||
    a.visible !== b.visible ||
    a.paused !== b.paused ||
    a.reaction !== b.reaction ||
    a.behaviourId !== b.behaviourId ||
    (a.cheeks ?? 0) !== (b.cheeks ?? 0)
  );
}

let petWrapCss = '';
let petWrapApplied = '';
function applyPetWrap(): void {
  if (petWrapCss === petWrapApplied) return;
  petWrapApplied = petWrapCss;
  petWrap.style.transform = petWrapCss;
}

/**
 * A focus session's prop (src/main/focus.ts): a small open book at the pet's front feet, a static DOM glyph like the
 * Zzz (no frames drawn for it). Hidden while the pet is carried, falling or doing a trick.
 */
function setFocusProp(snap: { focus?: boolean; mode: string; paused: boolean; facing: 1 | -1; height: number; width: number }): void {
  const show = !!snap.focus && !snap.paused && (snap.mode === 'idle' || snap.mode === 'sit' || snap.mode === 'sleep');
  focusPropEl.hidden = !show;
  if (!show) return;
  const size = Math.max(12, Math.round(snap.height * 0.22));
  const key = `${size}:${snap.facing}:${snap.width}:${snap.height}`;
  if (key === focusPropKey) return;
  focusPropKey = key;
  focusPropEl.style.fontSize = `${size}px`;
  focusPropEl.style.top = `${Math.round(snap.height - size * 1.1)}px`;
  // in front of the pet, on the side it faces, inside the pet box (the overlay window is pet-sized)
  focusPropEl.style.left = snap.facing === 1 ? `${Math.round(snap.width - size * 1.4)}px` : `${Math.round(size * 0.4)}px`;
  focusPropEl.style.transform = snap.facing === 1 ? '' : 'scaleX(-1)';
}

/**
 * The "z Z Z" ladder: asleep draws no frames, so the Zzz is a static DOM image (no CSS animation), hung off the
 * projected top of the sleeping pet's head (zzz.ts). Placed by the drawn frames of the sleep settle window (the pose is
 * settling into its sleep curl then), so it costs no extra frame.
 */
let zzzCss = '';
/**
 * The Zzz is for real sleep only: the idle timer ran out, a "nap" / quiet-hours sleep (no behaviour), or a
 * behaviour nap (catnap, flop, eyes-open nap) that has lasted ZZZ_AFTER_MS. Short naps and dozes stay quiet.
 */
const ZZZ_AFTER_MS = 90_000;
let sleepSince = 0;
function zzzDue(snap: { mode: string; paused: boolean; behaviourId?: string }): boolean {
  if (snap.mode !== 'sleep' || snap.paused) {
    sleepSince = 0;
    return false;
  }
  const now = performance.now();
  if (!sleepSince) sleepSince = now;
  return !snap.behaviourId || now - sleepSince >= ZZZ_AFTER_MS;
}

function setZzzLadder(): void {
  if (!is3d || !pet3d || !pet) {
    // 2D sprite pets keep the CSS position and drift (.css-anim): they animate anyway
    zzzEl.style.left = zzzEl.style.top = '';
    zzzCss = '';
    return;
  }
  const top = pet3d.headTop();
  if (!top) return;
  const z = zzzPlacement(top, pet.facing);
  const key = `${z.left.toFixed(1)},${z.top.toFixed(1)},${pet.facing}`;
  if (key === zzzCss) return;
  zzzCss = key;
  zzzEl.style.left = `${z.left.toFixed(1)}px`;
  zzzEl.style.top = `${z.top.toFixed(1)}px`;
  const spans = Array.from(zzzEl.children) as HTMLElement[];
  spans.forEach((el, i) => {
    const l = z.rungs[i] ?? z.rungs[z.rungs.length - 1];
    el.style.opacity = String(l.o);
    el.style.transform = `translate(${l.x}px, ${l.y}px) scale(${l.s})`;
  });
}

async function applyConfig(cfg: RuntimeConfig): Promise<void> {
  const prevPack = config?.pack.manifest.id;
  // the EFFECTIVE quality: the power profile (battery, Low Power Mode) may render Low without touching settings
  const prevQuality = config ? effectiveQuality(config.settings.quality, config.powerProfile) : undefined;
  const quality = effectiveQuality(cfg.settings.quality, cfg.powerProfile);
  const prevColor = config ? config.settings.petColors[config.pack.manifest.id] : undefined;
  config = cfg;
  // voice copy turned off, another pet, or paused: the mic closes at once
  if (!lyreCopyOn() || cfg.settings.paused) lyreCancel();
  const m = cfg.pack.manifest;
  const want3d = m.type !== 'sprite';
  const color = cfg.settings.petColors[m.id];
  const packChanged = prevPack !== m.id;
  const qualityChanged = prevQuality !== undefined && prevQuality !== quality;
  if (!cfg.settings.sounds) clips.stopAll(); // sounds off ends any loop at once (review M11)
  if (micEnablePending && cfg.settings.micEnabled) {
    // "Turn on mic" went through: drop the note and start listening if the compose field is still open
    micEnablePending = false;
    hideChatNote();
    if (chatOpen && !listening) window.setTimeout(() => void startListening(), 0);
  }
  clips.volume = sfx.volume = volumeGain(cfg.settings.soundVolume);
  if (packChanged) pet3d?.setDisco(false);

  // bubble theme follows the OS (main resolves nativeTheme; the CSS media query is the fallback)
  if (cfg.darkTheme === undefined) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = cfg.darkTheme ? 'dark' : 'light';
  document.body.classList.toggle('rm', reducedMotion());
  applySeasonEdge();
  if (!threadEl.hidden) {
    refreshSender();
    measureThread();
    positionThread();
  }

  if (want3d) {
    try {
      if (!pet3d || qualityChanged) {
        if (pet3d) {
          // antialias is fixed at context creation: a new Pet3D needs a new <canvas>, and the old context is
          // released with it (review M12)
          pet3d.dispose();
          const fresh = pet3dCanvas.cloneNode(false) as HTMLCanvasElement;
          pet3dCanvas.replaceWith(fresh);
          pet3dCanvas = fresh;
        }
        pet3d = new Pet3D(pet3dCanvas, quality);
        pet3d.onContextRestored = () => scheduleRender(true, true);
        if (pet) pet3d.setSize(pet.width, pet.height);
        await pet3d.load(cfg.pack, color);
      } else if (packChanged || !pet3d.currentRig) {
        await pet3d.load(cfg.pack, color);
        if (pet) pet3d.setSize(pet.width, pet.height);
      } else if (color !== prevColor) {
        pet3d.setColor(color ?? getRig(m.model ?? '')?.defaultColor ?? 'default');
      }
    } catch (err) {
      // no WebGL (blocklisted GPU, VM without a software renderer): say so and let main switch to a 2D pet (review M13)
      const detail = (err as Error)?.message ?? String(err);
      window.perch?.log(`3D pet unavailable: ${detail}`);
      window.perch?.webglFailed(detail);
      pet3d = null;
      is3d = false;
      pet3dCanvas.hidden = true;
      return;
    }
    pet3d.setCoat(coatOf(cfg, cfg.leadId ?? cfg.settings.pets[0]?.id ?? ''));
    pet3d.setWear(performance.now() < leadHatUntil ? { ...wearOf(cfg, cfg.leadId ?? cfg.settings.pets[0]?.id ?? ''), head: 'party-hat' } : wearOf(cfg, cfg.leadId ?? cfg.settings.pets[0]?.id ?? ''));
    applyGlow();
    is3d = true;
    petCanvas.hidden = true;
    pet3dCanvas.hidden = false;
    // the first snapshot can arrive while the rig is still loading (is3d false then), so size once it is in
    if (pet) pet3d.setSize(pet.width, pet.height);
    if (pet) pet3d.setPose({ anim: pet.anim, facing: pet.facing });
    applyMotionPrefs();
  } else {
    is3d = false;
    pet3dCanvas.hidden = true;
    petCanvas.hidden = false;
    // painted art (Codex pets) scales smoothly; pixel art stays crisp. Set once per pack, never per frame.
    petCanvas.style.imageRendering = m.smooth ? 'auto' : '';
    if (packChanged || !sprite.ready) sprite.load(m, cfg.pack.sheetUrl);
  }
  if (packChanged) {
    effects.clear();
    hideWrap();
  }
  if (!cfg.settings.speechBubbles && !userTurnOpen && !thinking) hideThread();
  syncCompanions(cfg, qualityChanged);
  scheduleRender(true, true); // a new rig, colour or quality: draw it and let its pose settle
}

// ---------- 3D render loop ----------
//
// The scheduler is in render-tiers.ts. At rest and asleep the loop draws NOTHING (the last frame stays on the
// transparent window); it wakes for a micro twitch (an update-only step that fires it, then two keyframes: the
// twitch's peak and its end), for a state change or a hover near the pet (a short settle window), and runs at a
// speed-driven rate while the pet travels, one frame per snapshot. It stops entirely when the pet is hidden,
// off-screen or paused.

let renderTimer: number | null = null;
let lastRender = 0; // last time the rig was stepped (drawn or update-only)
let renderDueAt = 0; // when the pending renderTimer fires (performance.now() clock)
let settleUntil = 0; // draw at the wake tier until this time (a state change, a hover)
const keyframes: number[] = []; // pending micro keyframe draw times, ascending
let frameSeq = 0; // increments per rendered frame (hit-test cache key)
let restFps = false; // the last step ran at a 0 fps tier (rest / asleep)
/** last drawn pet box x and gait phase: a travel frame that would move < 1 device px and no visible leg phase is skipped */
let drawnX = NaN;
let drawnGait = NaN;
let microDefsFor = '';
let microDefs: MicroDef[] = DEFAULT_MICROS;

function isLow(): boolean {
  return effectiveQuality(config?.settings.quality ?? 'high', config?.powerProfile) === 'low';
}

function travelling(): boolean {
  return !!pet && (pet.mode === 'walk' || pet.mode === 'run');
}

function interactingNow(): boolean {
  return (
    squishHeld ||
    squish > 0.005 ||
    rub.active ||
    petLevel > 0.01 ||
    effects.isAlive ||
    Math.abs(tumbleV) > 0.1 ||
    Math.abs(tumble % 360) > 1 ||
    chatOpen ||
    listening ||
    thinking ||
    lyreListening ||
    nowMs() < Math.max(lyreThinkingUntil, lyreSingingUntil) ||
    // a rig still easing into a pose the cursor asked for (the cockatoo bowing its head for a scratch)
    !!pet3d?.currentRig?.root.userData.settling
  );
}

/**
 * What this page is in the middle of, pulled by main (OverlayManager.busyFlags) before an automatic update restart:
 * a hand on the pet, Perch's own mic (voice chat, the lyrebird or cockatoo copying, then singing it back) and the chat.
 */
(window as unknown as { __perchBusy: () => { hold: boolean; mic: boolean; chat: boolean } }).__perchBusy = () => ({
  hold: squishHeld || rub.active,
  mic: listening || lyreListening || lyreHoldActive || nowMs() < Math.max(lyreThinkingUntil, lyreSingingUntil),
  chat: chatOpen || thinking,
});

function drawable(): boolean {
  return !!pet && petVisible && is3d && !document.hidden && !pet.paused;
}

function targetFps(now: number): number {
  if (!pet) return 0;
  const stride = strideFor(species(), pet.height);
  const fps = tierFps({
    visible: drawable(),
    paused: pet.paused,
    low: isLow(),
    mode: pet.mode,
    anim: pet.anim,
    moving: (petSpeed > 0 && now - lastSnapAt < 250) || gaitShown < gait, // any translation gets a travel rate
    interacting: interactingNow(),
    settled: pet3d?.springSettled ?? true,
    speedPx: travelling() ? petSpeed : undefined,
    cyclesPerS: stride > 0 ? petSpeed / stride : 0,
    profile: config?.powerProfile,
  });
  // battery / Low Power Mode cap every non-zero tier (src/shared/power.ts); 0 stays 0
  return capFps(fps, config?.powerProfile);
}

/** The species' micro list with the power profile's rate scale (fewer twitches, fewer wake-ups on battery). */
function currentMicroDefs(): MicroDef[] {
  const key = `${species()}|${config?.powerProfile ?? 'normal'}`;
  if (key !== microDefsFor) {
    microDefsFor = key;
    microDefs = scaleMicros(getSpecies(species())?.micro ?? DEFAULT_MICROS, config?.powerProfile);
  }
  return microDefs;
}

function microCtx(): MicroCtx {
  return { asleep: pet?.mode === 'sleep', reducedMotion: reducedMotion(), busyBody: pet?.mode === 'drag' || pet?.mode === 'fall' };
}

function loopInput(now: number): LoopInput {
  return {
    now,
    fps: targetFps(now),
    drawable: drawable(),
    settleUntil,
    wakeFps: isLow() ? FPS.wakeLow : FPS.wake,
    keyframes,
    microAt: nextMicroAt(now, micro, currentMicroDefs(), microCtx()),
  };
}

/**
 * Wake the loop. `urgent` draws right now (press ack within one frame); `settle` draws through the settle window
 * (a new anim or size: the rig's pose eases need ~1 s), else a short hover-length window.
 */
function scheduleRender(urgent = false, settle = false): void {
  const now = performance.now();
  settleUntil = Math.max(settleUntil, now + (settle ? SETTLE_MS : HOVER_MS));
  const want = nextWake(loopInput(now));
  if (want === null) return;
  // a pending wake-up later than what is needed now is brought forward
  if (renderTimer !== null && (urgent || renderDueAt > want + 20)) {
    clearTimeout(renderTimer);
    renderTimer = null;
  }
  if (renderTimer === null) tick3d();
}

function tick3d(): void {
  renderTimer = null;
  const now = performance.now();
  const step = planStep(loopInput(now));
  const fps = targetFps(now);
  restFps = fps === 0;
  let draw = step.draw;
  // a travel frame that moves the pet < 1 device px with no visible leg phase change is skipped (still scheduled)
  if (draw && travelling() && !interactingNow() && Number.isFinite(drawnX)) {
    const dpr = window.devicePixelRatio || 1;
    if (Math.abs(petRect.x - drawnX) * dpr < 1 && Math.abs(stepGaitShown(gaitShown, gait) - drawnGait) < 0.05) draw = false;
  }
  if (draw || step.update) {
    // dt: the real gap. At a 0 fps tier the rig is at rest (spring still), so a long gap is safe and keyframes
    // land on the twitch's real peak and end; while moving it is clamped (no jumps after a hitch)
    const gap = lastRender ? (now - lastRender) / 1000 : 1 / 30;
    const dt = Math.min(restFps ? 0.6 : 0.1, gap);
    lastRender = now;
    frame3d(dt, now, draw);
  }
  while (keyframes.length && keyframes[0] <= step.consumedUpTo) keyframes.shift();
  const after = performance.now();
  const want = nextWake(loopInput(after));
  if (want === null) {
    lastRender = 0;
    return;
  }
  // travelling: one frame per snapshot (applyPet draws it); this timer is the fallback when a snapshot is late
  const delay = Math.max(1, want - after) * (travelling() && fps > 0 && !interactingNow() ? 1.5 : 1);
  renderDueAt = after + delay;
  renderTimer = window.setTimeout(tick3d, delay);
}

/** A companion just drew: a lead twitch keyframe due within 150 ms draws in the same task (one presented frame). */
function leadPiggyback(now: number): void {
  if (renderTimer === null || !keyframes.length || keyframes[0] > now + COALESCE_MS || !drawable()) return;
  clearTimeout(renderTimer);
  renderTimer = null;
  keyframes[0] = now;
  tick3d();
}

const glanceOut = { x: 0, y: 0 };
const poseOut: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: null, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: microFired, gait: 0, speed: 0, cheeks: 0, asleep: false };
let gait = 0;
let gaitShown = 0;
let petSpeed = 0;
let lastSnapAt = 0;
/** PERCH_DEBUG=1 probe (read over CDP): what the overlay received and what it drew. */
let dbg: { snaps: unknown[]; frames: unknown[] } | null = null;

/**
 * Step the rig and (with `draw`) present a frame. An update-only step (draw false) fires a due micro at rest without
 * presenting anything: it must not touch the DOM either (any style change presents a frame).
 */
function frame3d(dt: number, now: number, draw = true): void {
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
  // a headpat holds the petted look (eyes closed, leaning into the hand) for as long as main plays it
  const patted = pet?.reaction === 'headpat';
  const petTarget = Math.max(rub.active ? rub.intensity : 0, patted ? 0.95 : 0);
  petLevel = approach(petLevel, petTarget, petTarget > 0 ? 8 : 2, dt);
  if (petTarget === 0 && petLevel < 0.01) petLevel = 0;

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
    if (dist < GLANCE_RADIUS_PX && dist > 1) {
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
  const due = dueMicros(micro, currentMicroDefs(), now, { asleep, reducedMotion: rm, busyBody }, Math.random);
  micro = due.state;
  microFired.length = 0;
  for (const id of due.fire) microFired.push(id);
  // at rest a twitch draws two keyframes, its peak and its end (a glance with no cursor nearby changes nothing)
  if (restFps) {
    for (const id of microFired) {
      if (id === 'glance' && !glance) continue;
      for (const off of microKeyframes(id, species(), pet.tempo ?? 1)) keyframes.push(now + off);
    }
    keyframes.sort((a, b) => a - b);
  }

  poseOut.anim = listening || lyreListening ? 'listen' : thinking || nowMs() < lyreThinkingUntil ? 'think' : nowMs() < lyreSingingUntil ? 'reach' : pet.anim;
  poseOut.facing = pet.facing;
  poseOut.glance = glance;
  poseOut.squish = squish;
  poseOut.squishPoint = squishHeld ? squishPoint : null;
  poseOut.pet = petLevel;
  poseOut.asleep = sleepsThrough(pet?.reaction);
  poseOut.breath = breath;
  poseOut.dizzy = pet.anim === 'dizzy' ? 1 : 0;
  poseOut.tempo = pet.tempo ?? 1;
  // the drawn phase follows the distance-driven one per rendered frame, a quarter cycle at most (no aliasing)
  gaitShown = stepGaitShown(gaitShown, gait);
  poseOut.gait = gaitShown;
  poseOut.speed = petSpeed;
  poseOut.cheeks = pet.cheeks ?? 0;
  pet3d.setPose(poseOut);
  if (Math.abs(tumble) > 0.5 && !activeTransform) pet3d.setTransform({ rotate: tumble });
  else if (!activeTransform) pet3d.setTransform(null);
  // the rig must draw when its canvas was resized (a resize clears the WebGL buffer: at 0 fps the pet would vanish)
  const drew = pet3d.frame(dt, draw);
  if (dbg) dbg.frames.push({ t: Math.round(now), anim: poseOut.anim, gait: Math.round(gaitShown * 100) / 100, legs: pet3d.debugLegs(), fps: targetFps(now), drew, settle: now < settleUntil, micro: microFired.join(','), ms: Math.round((performance.now() - now) * 100) / 100 });
  if (!drew) return;
  frameSeq++;
  // one presented frame for every pet: a companion twitch keyframe due soon draws now, with this one
  for (const c of companions.values()) c.piggyback(now);
  if (!zzzEl.hidden) setZzzLadder(); // a drawn frame: the Zzz follows the head while the sleep pose settles
  drawnX = petRect.x;
  drawnGait = gaitShown;
  applyPetWrap();
  if (!noteEl.hidden) placeCarriedNote();
  // hover hit test right after the render, while the buffer is still valid: one readPixels per frame at most, and
  // only when the pointer is over the pet box (review M15)
  const lx = lastPointer.x - petRect.x;
  const ly = lastPointer.y - petRect.y;
  const dr = petDrawRect();
  if (!gestures.isDown && lastPointer.x >= dr.x - 3 && lastPointer.y >= dr.y - 3 && lastPointer.x <= dr.x + dr.width + 3 && lastPointer.y <= dr.y + dr.height + 3) {
    hitCache.x = lastPointer.x;
    hitCache.y = lastPointer.y;
    hitCache.seq = frameSeq;
    hitCache.hit = pet3d.hitPixel(lx, ly, false);
  }
  // the tail tracks the projected head through hops, flips and walks
  if (!threadEl.hidden) positionThread();
}

/** Push reduced-motion to the 3D layers (squash ×0.5 and no spins happen in the rigs; particles cap at 3). */
function applyMotionPrefs(): void {
  const rm = reducedMotion();
  document.body.classList.toggle('rm', rm);
  pet3d?.setReducedMotion(rm);
  for (const c of companions.values()) c.setReducedMotion(rm);
  effects.setParticleCap(rm ? 3 : Infinity);
}
motionQuery.addEventListener('change', applyMotionPrefs);

let breatheStart = 0;
let thinking = false;
let activeTransform: PetTransform | null = null;

// ---------- chat thread: optional "sent" bubble + the pet's reply ----------
//
// One thread at a time. The pet bubble carries an iMessage-style tail whose tip
// sits at the pet's head anchor; the whole thread is clamped inside the work area.

type Tail = 'bl' | 'br' | 'tl' | 'tr';
const BUBBLE_MARGIN = 8;
const TAIL_TIP = 7; // the tail tip sticks this far out of the bubble edge
const HEAD_GAP = 10; // tail tip to head anchor
let threadTimer: number | null = null;
let threadLeaveTimer: number | null = null;
let threadHover = false;
let threadDeadline = 0;
let threadRemainingMs = 0;
let threadSize = { w: 0, h: 0 };
let threadTail: Tail = 'bl';
/** a sent bubble is waiting for the pet's reply */
let userTurnOpen = false;
/** that open turn came from the mic (drives conversation mode) */
let userTurnVoice = false;

function displayMs(text: string): number {
  return Math.min(7000, Math.max(2500, 1500 + 60 * text.length));
}

function petName(): string {
  const id = config?.pack.manifest.id ?? '';
  return config?.settings.petNames[id] ?? getSpecies(species())?.defaultName ?? config?.pack.manifest.name ?? 'Pet';
}

function petColour(): string {
  const sp = getSpecies(species());
  const id = config?.pack.manifest.id ?? '';
  const choice = config?.settings.petColors[id];
  // a custom colour (menu-den) shows its derived body colour, as the rig does
  if (choice && typeof choice === 'object' && 'custom' in choice) return derivePalette(species(), choice.custom).base;
  const preset = choice ?? sp?.defaultColor;
  const cols = sp?.colors ?? [];
  return (cols.find((c) => c.id === preset) ?? cols[0])?.body ?? '#9a9a9a';
}

function refreshSender(): void {
  senderDot.style.background = petColour();
  senderName.textContent = petName();
}

/** Head anchor in window CSS px: the rig's projected head for 3D pets, the top-centre of the box for sprites. */
function headAnchor(): { x: number; y: number } {
  if (is3d && pet3d) {
    const a = pet3d.headAnchor();
    return { x: petRect.x + a.x, y: petRect.y + a.y };
  }
  return { x: petRect.x + petRect.width / 2, y: petRect.y };
}

/** Where the speech bubble's tail points: above the head, ears and hat included (3D); the box's top-centre (sprites). */
function bubbleAnchor(): { x: number; y: number } {
  if (is3d && pet3d) {
    const a = pet3d.bubbleAnchor();
    return { x: petRect.x + a.x, y: petRect.y + a.y };
  }
  return headAnchor();
}

/** Work-area box in window coordinates (the window covers the whole display, incl. the menu bar). */
function workBox(): { left: number; top: number; right: number; bottom: number } {
  const W = viewW();
  const H = viewH();
  if (!init) return { left: 0, top: 0, right: W, bottom: H };
  const ox = init.workArea.x - init.bounds.x;
  const oy = init.workArea.y - init.bounds.y;
  return { left: Math.max(0, ox), top: Math.max(0, oy), right: Math.min(W, ox + init.workArea.width), bottom: Math.min(H, oy + init.workArea.height) };
}

/**
 * The season decoration along the bottom of the work area (season-edge.ts): drawn once per change, then static. When
 * snow first appears a short, light snowfall settles onto it (not under reduced motion, Low quality or battery).
 */
/** A glTF pet's `glow*` parts (a reindeer's nose) brighten at night or in dark mode (src/shared/gltf-extras.ts). */
function applyGlow(): void {
  if (!pet3d || !config) return;
  pet3d.setGlow(glowBoost(config.darkTheme, new Date().getHours()));
}
// night starts and ends on the hour: look once a minute (cheap; a change redraws once)
setInterval(() => {
  if (!pet3d || !config) return;
  const before = pet3d.glow;
  applyGlow();
  if (pet3d.glow !== before) scheduleRender(true);
}, 60_000);

function applySeasonEdge(): void {
  const kind = config?.season?.edge ?? null;
  const before = seasonEdge.kind;
  const box = workBox();
  seasonEdge.apply(kind, box, window.devicePixelRatio || 1);
  if (!edgeHasSnow(kind) || edgeHasSnow(before) || reducedMotion() || isLow() || !init) return;
  const w = box.right - box.left;
  for (let i = 0; i < 36; i++) {
    effects.spawn({
      kind: 'puff',
      x: box.left + Math.random() * w,
      y: box.bottom - 260 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 20,
      vy: 50 + Math.random() * 40,
      ttlMs: 4200 + Math.random() * 1200,
      size: 2 + Math.random() * 2,
      color: '#ffffff',
      wobble: 10,
      delayMs: Math.random() * 1500,
    });
  }
}

/** Measure the thread at its natural width, then pin the width so clamping near an edge never re-wraps the text. */
function measureThread(): void {
  threadEl.style.width = '';
  threadEl.style.left = '0px';
  threadEl.style.top = '0px';
  // offsetWidth is rounded down; +1 keeps a max-content line from re-wrapping once the width is pinned
  const w = threadEl.offsetWidth + 1;
  threadEl.style.width = `${w}px`;
  threadSize = { w, h: threadEl.offsetHeight };
}

function setTail(t: Tail): void {
  if (threadTail === t && threadEl.classList.contains(`tail-${t}`)) return;
  threadEl.classList.remove('tail-bl', 'tail-br', 'tail-tl', 'tail-tr');
  threadEl.classList.add(`tail-${t}`);
  threadTail = t;
}

function positionThread(): void {
  if (threadEl.hidden || !threadSize.w) return;
  const box = workBox();
  const leftMin = box.left + BUBBLE_MARGIN;
  const rightMax = box.right - BUBBLE_MARGIN;
  const topMin = box.top + BUBBLE_MARGIN;
  const bottomMax = box.bottom - BUBBLE_MARGIN;
  const head = bubbleAnchor();
  const { w, h } = threadSize;
  // the bubble grows away from the nearer screen edge; the tail is on the corner nearest the pet
  const toLeft = head.x > viewW() / 2;
  let left = toLeft ? head.x + TAIL_TIP - w : head.x - TAIL_TIP;
  let top = head.y - HEAD_GAP - h;
  let tail: Tail = toLeft ? 'br' : 'bl';
  if (top < topMin) {
    // no room above: beside the pet with the bottom corner at head height, else below with a top tail
    const sideLeft = toLeft ? petRect.x - 4 - w : petRect.x + petRect.width + 4;
    if (sideLeft >= leftMin && sideLeft + w <= rightMax) {
      left = sideLeft;
      top = head.y + 10 - h;
    } else {
      top = petRect.y + petRect.height + HEAD_GAP;
      tail = toLeft ? 'tr' : 'tl';
    }
  }
  left = Math.round(Math.min(rightMax - w, Math.max(leftMin, left)));
  top = Math.round(Math.min(bottomMax - h, Math.max(topMin, top)));
  // never over a companion's head: lift the bubble clear of any companion it would cover (when there is room)
  for (const c of companions.values()) {
    const r = c.rect;
    if (!c.visible || left >= r.x + r.width || left + w <= r.x || top >= r.y + r.height || top + h <= r.y) continue;
    const lifted = Math.round(r.y - 6 - h);
    if (lifted >= topMin) top = Math.min(top, lifted);
  }
  setTail(tail);
  threadEl.style.left = `${left}px`;
  threadEl.style.top = `${top}px`;
}

function presentThread(): void {
  if (threadLeaveTimer !== null) {
    clearTimeout(threadLeaveTimer);
    threadLeaveTimer = null;
  }
  const entering = threadEl.hidden || threadEl.classList.contains('leave');
  threadEl.classList.remove('leave');
  threadEl.hidden = false;
  measureThread();
  positionThread();
  if (entering) {
    threadEl.classList.remove('show');
    void threadEl.offsetWidth; // restart the spring
    threadEl.classList.add('show');
  }
  scheduleShape();
}

function armThreadTimer(ms: number): void {
  if (threadTimer !== null) clearTimeout(threadTimer);
  threadTimer = null;
  threadRemainingMs = ms;
  threadDeadline = performance.now() + ms;
  if (!threadHover) threadTimer = window.setTimeout(onThreadTimeout, ms);
}

function onThreadTimeout(): void {
  threadTimer = null;
  if (threadHover || askId) return;
  hideThread();
}

function finishHideThread(): void {
  threadLeaveTimer = null;
  threadEl.hidden = true;
  threadEl.classList.remove('leave', 'show');
  msgUserEl.hidden = true;
  msgPetEl.hidden = true;
  bubbleEl.textContent = '';
  bubbleEl.classList.remove('typing', 'swap');
  bubbleUserEl.classList.remove('listening');
  scheduleShape();
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
}

function hideThread(immediate = false): void {
  if (threadTimer !== null) clearTimeout(threadTimer);
  threadTimer = null;
  userTurnOpen = false;
  if (threadEl.hidden) return;
  if (immediate || threadEl.classList.contains('leave')) {
    if (threadLeaveTimer !== null) clearTimeout(threadLeaveTimer);
    finishHideThread();
    return;
  }
  threadEl.classList.remove('show');
  threadEl.classList.add('leave');
  threadLeaveTimer = window.setTimeout(finishHideThread, 220);
}

function typingDots(): HTMLElement {
  const d = document.createElement('span');
  d.className = 'dots';
  for (let i = 0; i < 3; i++) d.appendChild(document.createElement('i'));
  return d;
}

/** The pet's bubble: text or the typing indicator. Replaces any current pet bubble with a quick crossfade. */
function showPetMessage(text: string, ms: number, typing = false): void {
  refreshSender();
  const replacing = !threadEl.hidden && !threadEl.classList.contains('leave') && !msgPetEl.hidden;
  if (typing) {
    delete bubbleEl.dataset.tap;
    bubbleEl.replaceChildren(typingDots());
    bubbleEl.classList.remove('ask');
    bubbleEl.classList.add('typing');
  } else {
    bubbleEl.textContent = text;
    bubbleEl.classList.remove('typing', 'ask');
    delete bubbleEl.dataset.tap;
    // a reply closes the open turn but keeps the sent bubble on screen; an unrelated line drops a stale one
    if (!userTurnOpen) msgUserEl.hidden = true;
    userTurnOpen = false;
  }
  msgPetEl.hidden = false;
  if (replacing) {
    bubbleEl.classList.remove('swap');
    void bubbleEl.offsetWidth;
    bubbleEl.classList.add('swap');
  }
  presentThread();
  armThreadTimer(ms);
}

/** The user's "sent" bubble (typed or spoken). Starts a new turn: the previous reply goes away. */
function showUserMessage(text: string, voice: boolean, listeningState = false): void {
  bubbleUserEl.replaceChildren();
  if (voice) {
    const m = document.createElement('span');
    m.className = 'mic';
    m.textContent = '🎤';
    bubbleUserEl.appendChild(m);
  }
  bubbleUserEl.appendChild(document.createTextNode(text));
  bubbleUserEl.classList.toggle('listening', listeningState);
  msgUserEl.hidden = false;
  msgPetEl.hidden = true;
  bubbleEl.classList.remove('typing');
  userTurnOpen = !listeningState;
  userTurnVoice = voice;
  presentThread();
  // safety net if no reply ever arrives
  armThreadTimer(listeningState ? 20000 : 12000);
}

/** One-tap choices under the pet's line (a break offer): the pick goes to main, the bubble closes. */
function addChoices(choices: { id: string; label: string }[]): void {
  const row = document.createElement('div');
  row.className = 'choices';
  for (const ch of choices.slice(0, 3)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = ch.label;
    b.dataset.choice = ch.id;
    row.appendChild(b);
  }
  bubbleEl.appendChild(row);
  measureThread();
  positionThread();
  scheduleShape();
}

// ---------- agent permission bubble (opt-in hooks, src/main/agents) ----------
// Plain text only (textContent). Stays up until main clears it: answered here, answered in the terminal, or gone.
let askId: string | null = null;
/** when the current request appeared (performance.now()) and the press waiting for its release */
let askShownAt = 0;
let askPress: AskPress | null = null;

function askLine(cls: string, text: string, tag = 'div'): HTMLElement {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function showAsk(view: AskView | null): void {
  if (!view) {
    if (!askId) return;
    askId = null;
    if (bubbleEl.classList.contains('ask')) hideThread();
    return;
  }
  if (askId !== view.id) {
    askShownAt = performance.now();
    askPress = null;
  }
  askId = view.id;
  for (const c of companions.values()) c.hideBubble();
  refreshSender();
  const parts: HTMLElement[] = [askLine('ask-title', view.title)];
  if (view.detail) parts.push(askLine('ask-detail', view.detail, 'code'));
  if (view.where) parts.push(askLine('ask-where', view.where));
  if (view.more > 0) parts.push(askLine('ask-more', view.more === 1 ? '1 more waiting' : `${view.more} more waiting`));
  const row = document.createElement('div');
  row.className = 'choices ask-actions';
  for (const [id, label] of [['deny', 'Deny'], ['allow', 'Allow']] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `ask-${id}`;
    b.textContent = label;
    b.dataset.ask = id;
    row.appendChild(b);
  }
  parts.push(row);
  bubbleEl.replaceChildren(...parts);
  bubbleEl.classList.remove('typing');
  bubbleEl.classList.add('ask');
  msgUserEl.hidden = true;
  userTurnOpen = false;
  msgPetEl.hidden = false;
  presentThread();
  if (threadTimer !== null) clearTimeout(threadTimer);
  threadTimer = null;
  scheduleShape();
  scheduleRender();
}

/** Allow / Deny under the pointer, by position (the pet's canvas can sit over the bubble's tail). */
function askButtonAt(x: number, y: number): HTMLButtonElement | null {
  if (!askId) return null;
  for (const b of bubbleEl.querySelectorAll<HTMLButtonElement>('button[data-ask]')) {
    const r = rectOf(b);
    if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return b;
  }
  return null;
}

/** Trick / local lines: a plain pet bubble (respects the speech-bubbles setting unless forced). */
function showBubble(text: string, ms: number, force = false): void {
  if (!force && !config?.settings.speechBubbles) return;
  showPetMessage(text, ms);
}

/**
 * The break-offer button under the pointer, found by position: the pet's canvas can overlap the bubble (the pet
 * stands at the bubble's tail), so the click's DOM target is the canvas, not the button.
 */
function choiceAt(x: number, y: number): HTMLButtonElement | null {
  for (const b of bubbleEl.querySelectorAll<HTMLButtonElement>('button[data-choice]')) {
    const r = rectOf(b);
    if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return b;
  }
  return null;
}

function threadHit(x: number, y: number): boolean {
  if (threadEl.hidden || threadEl.classList.contains('leave')) return false;
  const r = rectOf(threadEl);
  return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4;
}

threadEl.addEventListener('mouseenter', () => {
  threadHover = true;
  if (threadTimer !== null) {
    clearTimeout(threadTimer);
    threadTimer = null;
    threadRemainingMs = Math.max(900, threadDeadline - performance.now());
  }
});
threadEl.addEventListener('mouseleave', () => {
  threadHover = false;
  if (threadEl.hidden || threadTimer !== null || threadRemainingMs <= 0) return;
  threadDeadline = performance.now() + threadRemainingMs;
  threadTimer = window.setTimeout(onThreadTimeout, threadRemainingMs);
});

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
  const head = headAnchor();
  const cx = head.x;
  const top = head.y - 14;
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
  hideThread(true);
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
  const box = workBox();
  const half = helpEl.offsetWidth / 2 + BUBBLE_MARGIN;
  const x = Math.min(box.right - half, Math.max(box.left + half, headAnchor().x));
  helpEl.style.left = `${x}px`;
  helpEl.style.top = `${Math.min(box.bottom - BUBBLE_MARGIN, Math.max(box.top + BUBBLE_MARGIN + helpEl.offsetHeight, headAnchor().y - HEAD_GAP))}px`;
  // clicks only over the panel (it is in hitTest), never the whole display
  updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
}

function hideHelp(): void {
  if (helpEl.hidden) return;
  helpEl.hidden = true;
  updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
}

$('help-ok').addEventListener('click', hideHelp);
$('help-find').addEventListener('click', () => {
  perch.openHelp();
  hideHelp();
});

/** The pet says something: bubble + optional voice + action. */
function say(msg: SayMessage): void {
  if (msg.petId) {
    const c = companions.get(msg.petId);
    const text = msg.text.trim();
    if (!c || !text || !config?.settings.speechBubbles) return;
    // one pet talks at a time (banter turns): the other pets' plain lines step aside; a chat reply or an offer stays
    for (const o of companions.values()) if (o !== c) o.hideBubble();
    if (!threadEl.hidden && !userTurnOpen && !thinking && !chatOpen && !bubbleEl.querySelector('.choices')) hideThread(true);
    c.say(text, msg.emoji);
    if (msg.emoji?.length) floatEmoji(msg.emoji);
    const mode = config?.settings.voiceMode ?? 'off';
    if (mode === 'speak') speak(text, c.species);
    else if (mode === 'gibberish') petVoice(c.species);
    scheduleShape();
    return;
  }
  thinking = !!msg.thinking;
  if (msg.help) {
    thinking = false;
    showHelp(msg);
    scheduleRender();
    return;
  }
  if (askId) {
    // the permission bubble stays put until it is answered; other lead lines are dropped meanwhile
    if (msg.sound) playSound(msg.sound);
    return;
  }
  if (msg.thinking) {
    showPetMessage('', 10000, true);
    scheduleRender();
    return;
  }
  const text = msg.text.trim();
  if (text) {
    for (const c of companions.values()) c.hideBubble();
    // conversation mode: a reply to a spoken turn re-opens the mic for one short follow-up window
    const spokenTurn = userTurnOpen && userTurnVoice;
    showPetMessage(text, msg.choices?.length ? 60_000 : displayMs(text));
    if (msg.choices?.length) addChoices(msg.choices);
    // the support hint: a tap on this bubble opens the support page (main checks it), not the chat
    if (msg.tap) bubbleEl.dataset.tap = msg.tap;
    if (msg.emoji?.length) floatEmoji(msg.emoji);
    const mode = config?.settings.voiceMode ?? 'off';
    if (mode === 'speak') speak(text, species());
    else if (mode === 'gibberish') petVoice(species());
    if (spokenTurn) maybeFollowUp();
  } else if (bubbleEl.classList.contains('typing')) {
    hideThread();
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
      const r = rectOf(b);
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
  const r = rectOf(wrapEl);
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

// ---------- tricks ----------

function makeContext(seed: number, extra: { food?: TrickMessage['food']; dropX?: number } = {}, who?: CompanionView): TrickContext {
  const info = who ? companionInfo(who) : petInfo();
  const sp = who ? who.species : species();
  return {
    food: extra.food,
    dropX: extra.dropX,
    consume: (mode) => effects.consumeBall(mode),
    pet: info,
    view: { width: viewW(), height: viewH() },
    scale: pet?.scale ?? 1,
    quips: config?.quips ?? [],
    rng: seededRng(seed),
    species: sp,
    mouth: { x: info.cx + info.facing * info.width * 0.32, y: info.y + info.height * 0.42 },
    spawn: (p) => effects.spawn(p),
    sticker: (s) => effects.sticker(s),
    ball: (b, onLand) => effects.throwBall(b, onLand),
    bubble: (text, ms) => (who ? who.say(text) : showBubble(text, ms)),
    petTransform: (ms, fn) => (who ? who.impulse(0.08) : effects.petTransform(ms, fn)),
    shake: (ms, amp) => effects.shake(ms, amp),
    after: (ms, fn) => effects.after(ms, fn),
    fetchTarget: (x) => perch.fetchTarget(toGlobal(x, 0).x, who?.info.petId),
    sound: (id) => playSound(voiced(id, sp)),
    bubbleWrap: (spec) => showWrap(spec),
    disco: (on) => (who ? undefined : pet3d?.setDisco(on)),
    runTrick: (id) => runTrick(id, Math.random(), {}, who),
  };
}

function companionInfo(c: CompanionView): PetRectInfo {
  const r = c.rect;
  return { x: r.x, y: r.y, width: r.width, height: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, feetY: r.y + r.height, facing: c.snap?.facing ?? 1 };
}

/** How long the birthday party hat stays on (the trick, the line over it and a little after). */
const PARTY_HAT_MS = 9000;
let leadHatUntil = 0;
function partyHat(who: CompanionView | undefined, ms: number): void {
  if (who) return who.partyHat(ms);
  if (!pet3d || !config) return;
  leadHatUntil = performance.now() + ms;
  pet3d.setWear({ ...leadWear(), head: 'party-hat' });
  scheduleRender(true);
  setTimeout(() => {
    if (performance.now() < leadHatUntil - 5) return;
    pet3d?.setWear(leadWear());
    scheduleRender(true);
  }, ms);
}
function leadWear(): Wear {
  return config ? wearOf(config, config.leadId ?? config.settings.pets[0]?.id ?? '') : {};
}

function runTrick(id: string, seed: number, extra: { food?: TrickMessage['food']; dropX?: number } = {}, who?: CompanionView): void {
  const trick = getTrick(id);
  if (!trick || (who ? !who.visible : !petVisible)) return;
  if (id === 'breathe' && !who) breatheStart = performance.now();
  // a pet's own day: a party hat for the party (never written to the wardrobe), a soft glow for a remembered pet
  if (id === 'birthday' || id === 'gotcha') partyHat(who, PARTY_HAT_MS);
  else if (id === 'remembrance') {
    if (who) who.softGlow();
    else pet3d?.softGlow();
  }
  try {
    trick.run(makeContext(seed, extra, who));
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
  shakeOffset = shake;
  applyStage();
};
/**
 * The window covers the whole display only while the full-screen layer has something on it (particles, stickers,
 * the ball, a shake); pet-sized otherwise, including during a backflip. Linux keeps the old rule (any live effect),
 * because its click-through shape is the whole window while that is true.
 */
let fullRequested = false;
function syncFull(): void {
  const want = init?.platform === 'linux' ? effects.isAlive : effects.needsLayer;
  if (want === fullRequested) return;
  fullRequested = want;
  perch.effectsActive(want);
}
effects.onLayerChange = () => syncFull();
effects.onAliveChange = () => {
  syncFull();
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
  const dr = petDrawRect();
  if (x < dr.x - pad || x > dr.x + dr.width + pad || y < dr.y - pad || y > dr.y + dr.height + pad) return false;
  if (is3d) {
    if (!pet3d) return true;
    // same frame and the pointer barely moved: the per-frame sample is good enough (≤ 33 ms old)
    if (hitCache.seq === frameSeq && Math.abs(hitCache.x - x) < 12 && Math.abs(hitCache.y - y) < 12) return hitCache.hit;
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
  if (threadHit(x, y)) return 'ui';
  if (!helpEl.hidden) {
    const r = rectOf(helpEl);
    if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'ui';
  }
  if (chatOpen) {
    const r = rectOf(chatEl);
    if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return 'ui';
  }
  if (wrapHit(x, y)) return 'ui';
  for (const c of companions.values()) {
    const b = c.bubbleRect();
    if (b && x >= b.x - 4 && x <= b.x + b.width + 4 && y >= b.y - 4 && y <= b.y + b.height + 4) return 'ui';
  }
  if (toyHit(x, y)) return 'object';
  if (effects.isAlive && effects.hitObject(x, y)) return 'object';
  if (petAt(x, y)) return 'pet';
  return null;
}

/** The pointer reached a pet: open the audio output and decode its sounds before the grab, tap or throw. */
function warmAudio(): void {
  if (!soundsOn()) return;
  sfx.warm();
  clips.preload([species(), ...[...companions.values()].map((c) => c.species), 'land', 'toys']);
}

function setInteractive(v: boolean): void {
  if (interactive === v) return;
  interactive = v;
  if (v) warmAudio();
  if (init?.platform === 'linux') return;
  perch.setInteractive(v);
  if (v) {
    lastShapeJson = ''; // main's watchdog needs the current regions now
    scheduleShape();
  }
}

/**
 * Clicks are taken only while the pointer is over the pet, a bubble, the compose field, the help panel or an effect
 * object, compose open or not: everywhere else the window stays click-through so the app beneath gets the click.
 */
function updateHover(x: number, y: number): ReturnType<typeof hitTest> {
  if (gestures.isDown) return null;
  const hit = hitTest(x, y);
  setInteractive(hit !== null);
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
  feedStroke(x, y, now);
}

/** The stroke zones for the lead: around its projected head on a 3D pet, box fractions otherwise. */
function leadZones(): ReturnType<typeof boxZones> {
  if (is3d && pet3d) return headZones(petRect.width, petRect.height, pet3d.headAnchor().y);
  return boxZones(petRect.width, petRect.height);
}

/** A headpat or belly rub on the lead (only observes hover: never changes what takes clicks). */
function feedStroke(x: number, y: number, now: number): void {
  const r = strokeStep(stroke, x - petRect.x, y - petRect.y, now, leadZones);
  stroke = r.state;
  if (!r.fired) return;
  const g = toGlobal(x, y);
  perch.gesture({ type: r.fired, x: g.x, y: g.y });
  scheduleRender(true);
}

function endRub(x: number, y: number): void {
  stroke = endStroke(stroke);
  if (rub.lastT < 0 && !rub.active) return;
  const was = rub.active;
  rub = defaultRubState();
  syncRub(was, x, y);
}

/**
 * Report what the window must hold besides the pet (throttled): how far the bubble, chat field, help panel and bubble
 * wrap reach past the pet box, so main grows the pet-sized window to fit them (src/main/overlay-frame.ts); and the
 * clickable rects (window-local): on Linux the window shape, on mac/win the click-through watchdog's map (sent only
 * while the window takes clicks, which is the only time the watchdog looks at them).
 */
function scheduleShape(): void {
  if (shapeTimer !== null) return;
  shapeTimer = window.setTimeout(() => {
    shapeTimer = null;
    syncExtents();
    // macOS needs the map all the time (main's pointer rescue); Windows only while the window takes clicks
    if (init?.platform === 'win32' && !interactive) return;
    const rects: Rect[] = [];
    const hits: Rect[] = [];
    const core = (r: Rect, k: number): Rect => ({ x: r.x + r.width * k, y: r.y + r.height * k, width: r.width * (1 - 2 * k), height: r.height * (1 - 2 * k) });
    if (petVisible) hits.push(core(petRect, 0.15));
    if (petVisible) {
      const pad = 8;
      const dr = petDrawRect();
      rects.push({ x: dr.x - pad, y: dr.y - pad - 48, width: dr.width + pad * 2, height: dr.height + pad * 2 + 72 });
    }
    for (const el of [threadEl, wrapEl, chatEl, captionEl, helpEl]) {
      if (el.hidden) continue;
      const r = rectOf(el);
      rects.push({ x: r.left - 4, y: r.top - 4, width: r.width + 8, height: r.height + 16 });
      hits.push({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
    rects.push(...effects.interactiveRects());
    for (const c of companions.values()) {
      if (!c.visible) continue;
      const dr = c.drawRect();
      rects.push({ x: dr.x - 8, y: dr.y - 56, width: dr.width + 16, height: dr.height + 88 });
      hits.push(core(dr, 0.25));
      const b = c.bubbleRect();
      if (b) {
        rects.push({ x: b.x - 4, y: b.y - 4, width: b.width + 8, height: b.height + 8 });
        hits.push({ ...b });
      }
    }
    if (!toyEl.hidden) {
      const r = rectOf(toyEl);
      rects.push({ x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16 });
      hits.push({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
    for (const r of [...rects, ...hits]) {
      r.x -= frame.x; // setShape is window-local
      r.y -= frame.y;
    }
    const json = JSON.stringify([rects, hits]);
    if (json !== lastShapeJson) {
      lastShapeJson = json;
      perch.setShape({ full: false, rects, hits });
    }
  }, 50);
}

/** Extents are rounded up to this step so a bubble that moves a little does not resize the window every frame. */
const EXTENT_STEP = 32;
let lastExtentsJson = 'null';
function syncExtents(): void {
  let ext: { left: number; top: number; right: number; bottom: number } | null = null;
  for (const el of [threadEl, chatEl, helpEl, wrapEl]) {
    if (el.hidden) continue;
    const r = rectOf(el);
    const q = (v: number) => Math.ceil(Math.max(0, v + 12) / EXTENT_STEP) * EXTENT_STEP;
    // the entrance spring scales the bubble from its tail; its laid-out size is what must fit
    const w = Math.max(r.width, (el as HTMLElement).offsetWidth);
    const h = Math.max(r.height, (el as HTMLElement).offsetHeight);
    ext ??= { left: 0, top: 0, right: 0, bottom: 0 };
    ext.left = Math.max(ext.left, q(petRect.x - r.left));
    ext.top = Math.max(ext.top, q(petRect.y - r.top));
    ext.right = Math.max(ext.right, q(r.left + w - (petRect.x + petRect.width)));
    ext.bottom = Math.max(ext.bottom, q(r.top + h - (petRect.y + petRect.height)));
  }
  const json = JSON.stringify(ext);
  if (json === lastExtentsJson) return;
  lastExtentsJson = json;
  perch.setExtents(ext);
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
    // "Copy me" from the menu is listening: a tap on the bird means "that's all"
    if (lyreListening && !lyreHoldActive) {
      void lyreFinish();
      return;
    }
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
    // the lyrebird with "copy your voice" on: holding it is push-to-talk instead of a squish
    if (lyreCopyOn() && !listening) {
      void lyreStartListening('hold');
      return;
    }
    squishHeld = true;
    squishPoint = { x: ((x - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((y - petRect.y) / petRect.height) * 2 };
    const g = toGlobal(x, y);
    perch.gesture({ type: 'squishStart', x: g.x, y: g.y });
    scheduleRender(true);
  },
  onLongPressEnd(x, y, heldMs) {
    if (lyreHoldActive) {
      void lyreFinish(); // let go: it sings back what it heard
      return;
    }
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
    hideThread();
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
    // ragdoll tumble proportional to the throw (no spin under reduced motion, §7.3); the lyrebird does not spin: it
    // bursts into frantic wing beats and planes down (its rig, lyrebird.ts)
    tumbleV = reducedMotion() || species() === 'lyrebird' ? 0 : Math.max(-900, Math.min(900, vx * 0.9));
    updateHover(x, y);
    scheduleRender();
  },
});

// main compares these with its own cursor samples: the macOS pointer rescue polls slowly while the overlay hears the
// pointer (click-through.ts missedMove), and on every platform a page that stops hearing it is rebuilt (visitStep)
let pointerSeenAt = -Infinity;
window.addEventListener('mousemove', (e) => {
  const now = performance.now();
  if (shouldReportPointer(now, pointerSeenAt)) {
    pointerSeenAt = now;
    perch.pointerSeen();
  }
  const x = ptX(e);
  const y = ptY(e);
  lastPointer.x = x;
  lastPointer.y = y;
  if (gestures.isDown) return;
  updateHover(x, y); // pixel-accurate: grab cursor + click-through only
  // hover rub over the pet RECT (button up) feeds the RubDetector (§6): crossing transparent gaps
  // between ears/legs must not wipe the reversal history; its own 700 ms gap ends a stopped rub
  const pad = 6;
  const inRect = petVisible && x >= petRect.x - pad && x <= petRect.x + petRect.width + pad && y >= petRect.y - pad && y <= petRect.y + petRect.height + pad;
  // the rub belongs to the topmost pet whose box the pointer is in (hover-router.ts)
  const inBox = (r: Rect) => x >= r.x - pad && x <= r.x + r.width + pad && y >= r.y - pad && y <= r.y + r.height + pad;
  let owner: 'lead' | CompanionView | null = null;
  for (const p of petsTopFirst()) {
    if (p === 'lead' ? petVisible && inBox(petRect) && !pet?.paused : p.visible && inBox(p.rect)) {
      owner = p;
      break;
    }
  }
  for (const c of companions.values()) {
    if (c === owner) c.feedRub(x, y, now);
    else c.endRub();
    const r = c.rect;
    if (c.visible && c.snap?.mode !== 'sleep' && Math.hypot(x - (r.x + r.width / 2), y - (r.y + r.height * 0.4)) < GLANCE_RADIUS_PX) c.schedule();
  }
  if (owner === 'lead' && inRect) feedRub(x, y, now);
  else endRub(x, y);
  // at rest the loop draws nothing: a move wakes it only where the glance can follow (near the pet), for a moment
  if (is3d && petVisible && pet?.mode !== 'sleep' && Math.hypot(x - (petRect.x + petRect.width / 2), y - (petRect.y + petRect.height * 0.4)) < GLANCE_RADIUS_PX) scheduleRender();
});

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const x = ptX(e);
  const y = ptY(e);
  const askBtn = askButtonAt(x, y);
  if (askBtn && askId && threadHit(x, y)) {
    // the only way a request is ever answered: a press and release on Allow or Deny (answered on pointerup below);
    // presses in the first moment after the request appeared don't count
    e.preventDefault();
    const now = performance.now();
    askPress = now - askShownAt >= ASK_ARM_MS ? { id: askId, which: askBtn.dataset.ask === 'allow' ? 'allow' : 'deny', at: now } : null;
    return;
  }
  if (askId && threadHit(x, y)) {
    // a tap on the request itself does nothing (no chat, no dismiss)
    e.preventDefault();
    return;
  }
  const choice = choiceAt(x, y);
  if (choice && threadHit(x, y)) {
    e.preventDefault();
    perch.choice(choice.dataset.choice ?? '');
    hideThread();
    return;
  }
  if (threadHit(x, y) && bubbleEl.dataset.tap && !msgPetEl.hidden) {
    e.preventDefault();
    perch.bubbleTap(bubbleEl.dataset.tap);
    delete bubbleEl.dataset.tap;
    hideThread();
    return;
  }
  if (threadHit(x, y)) {
    // the bubble is a message: tap to dismiss and answer
    e.preventDefault();
    hideThread();
    if (!chatOpen) openChat();
    else focusChat();
    return;
  }
  // a conversation-mode follow-up window closes on a click anywhere else
  if (listening && followUp && !overPet(x, y) && hitTest(x, y) !== 'ui') cancelListening();
  if (chatOpen && hitTest(x, y) === 'ui') return;
  if (wrapHit(x, y)) return;
  if (toyHit(x, y)) {
    e.preventDefault();
    const g = toGlobal(x, y);
    toyDown = { samples: [{ x: g.x, y: g.y, t: performance.now() }] };
    perch.toy({ type: 'grab', x: g.x, y: g.y });
    return;
  }
  // in-window routing: the topmost pet under the pointer owns it (hover-router.ts)
  const top = petAt(x, y);
  if (top && top !== 'lead' && !top.snap?.paused) {
    e.preventDefault();
    if (chatOpen) closeChat();
    companionDown = top;
    top.pointerDown(x, y);
    return;
  }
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

/**
 * Drop every gesture in progress: the lead's, a companion's and a held toy. Called whenever the release can no longer
 * reach this window (main forced click-through, a dialog, blur, a cancelled pointer). Without it a missed pointerup
 * left the pet glued to the cursor, and because the pet was always under the pointer the window kept taking clicks.
 */
function cancelAllGestures(): void {
  if (toyDown) {
    const last = toyDown.samples[toyDown.samples.length - 1];
    perch.toy({ type: 'release', x: last.x, y: last.y, vx: 0, vy: 0 });
    toyDown = null;
  }
  if (companionDown) {
    companionDown.gestures.cancel();
    companionDown = null;
  }
  if (gestures.isDown) gestures.cancel();
  petWrap.classList.remove('grabbing');
}

/** A gesture is held but no button is down: the release happened where this window could not see it. */
function anyGestureDown(): boolean {
  return !!toyDown || !!companionDown || gestures.isDown;
}

window.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && (e.buttons & 1) === 0 && anyGestureDown()) {
    cancelAllGestures();
    return;
  }
  if (toyDown) {
    const g = toGlobal(ptX(e), ptY(e));
    toyDown.samples.push({ x: g.x, y: g.y, t: performance.now() });
    if (toyDown.samples.length > 6) toyDown.samples.shift();
    perch.toy({ type: 'move', x: g.x, y: g.y });
    return;
  }
  if (companionDown) {
    companionDown.gestures.pointerMove(ptX(e), ptY(e));
    return;
  }
  if (!gestures.isDown) return;
  if (gestures.isLongPressed) {
    // while squishing, moving the pointer moves the squish point (never a drag)
    if (squishHeld) squishPoint = { x: ((ptX(e) - petRect.x) / petRect.width) * 2 - 1, y: 1 - ((ptY(e) - petRect.y) / petRect.height) * 2 };
    return;
  }
  gestures.pointerMove(ptX(e), ptY(e));
});

window.addEventListener('pointerup', (e) => {
  if (toyDown) {
    const s0 = toyDown.samples[0];
    const s1 = toyDown.samples[toyDown.samples.length - 1];
    const dt = Math.max(16, s1.t - s0.t) / 1000;
    const g = toGlobal(ptX(e), ptY(e));
    perch.toy({ type: 'release', x: g.x, y: g.y, vx: (s1.x - s0.x) / dt, vy: (s1.y - s0.y) / dt });
    toyDown = null;
    return;
  }
  if (companionDown) {
    companionDown.gestures.pointerUp(ptX(e), ptY(e));
    const c = companionDown;
    window.setTimeout(() => {
      if (companionDown === c && !c.gestures.isDown) companionDown = null;
    }, 150);
    return;
  }
  if (gestures.isDown) gestures.pointerUp(ptX(e), ptY(e));
});

window.addEventListener('pointercancel', () => cancelAllGestures());
window.addEventListener('blur', () => {
  if (gestures.isDragging || gestures.isLongPressed || toyDown || companionDown) cancelAllGestures();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelAllGestures();
});
window.addEventListener('contextmenu', (e) => e.preventDefault());
// shown again (unpaused, back from shy, a display wake): draw at once, the last frame may be gone
document.addEventListener('visibilitychange', () => scheduleRender(true, true));

// ---------- chat: voice-first compose field ----------
//
// Empty field → mic button (tap: listen until 1.5 s of silence or a second tap;
// hold: push-to-talk, slide left to cancel). With text → send arrow. While
// listening the field becomes a strip with live level bars, "Listening…" and ✕.

/** the field was opened only to listen (shortcut / conversation-mode follow-up) and closes once the capture ends */
let chatForVoice = false;

function positionChat(): void {
  if (chatEl.hidden) return;
  const box = workBox();
  const half = chatEl.offsetWidth / 2 || 120;
  const x = Math.min(box.right - half - BUBBLE_MARGIN, Math.max(box.left + half + BUBBLE_MARGIN, petRect.x + petRect.width / 2));
  const h = chatEl.offsetHeight || 40;
  let top = petRect.y + petRect.height + 10;
  if (top + h > box.bottom - BUBBLE_MARGIN) top = Math.max(box.top + BUBBLE_MARGIN, petRect.y - h - 10);
  chatEl.style.left = `${x}px`;
  chatEl.style.top = `${top}px`;
}

function syncChatButtons(): void {
  const empty = !chatInput.value.trim();
  chatForm.classList.toggle('empty', empty);
  chatSend.disabled = empty;
}

function submitChat(): void {
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  syncChatButtons();
  hideChatNote();
  showUserMessage(text, false);
  perch.chat(text);
  // the field closes after a send so it doesn't cover the pet's reply; open it again to keep chatting
  closeChat();
}

/** Show the field. `focus` = keyboard mode; otherwise it stays unfocused (listening). */
function openChat(focus = true): void {
  if (!petVisible) return;
  chatOpen = true;
  chatEl.hidden = false;
  chatInput.value = '';
  syncChatButtons();
  hideChatNote();
  positionChat();
  chatOpenedAt = performance.now();
  armChatIdle(true);
  if (focus) focusChat();
  else perch.setCompose(true, false);
  updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
  scheduleRender();
}

/** Keyboard into the field: main makes the window focusable and key for as long as the compose is open. */
function focusChat(): void {
  perch.setCompose(true, true);
  chatInput.focus();
}

function closeChat(): void {
  if (listening) cancelListening();
  const was = chatOpen;
  chatOpen = false;
  armChatIdle(false);
  chatForVoice = false;
  chatEl.hidden = true;
  hideChatNote();
  updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
  // main drops key focus and forces click-through unless the cursor is on the pet
  if (was) perch.setCompose(false, false);
}

/**
 * A click outside the pet, bubble and compose lands in another app (the window is click-through there) and takes key
 * focus away: that closes the compose. A blur right after opening is the menu or shortcut that opened it handing focus
 * back: ask for it again instead.
 */
let chatOpenedAt = 0;
window.addEventListener('blur', () => {
  if (!chatOpen || listening || starting || chatForVoice) return;
  if (performance.now() - chatOpenedAt < 600) {
    focusChat();
    return;
  }
  closeChat();
});

/**
 * The field never lingers: an empty field closes after 8 s without focus (opened by a tap on a bubble, or the
 * focus went elsewhere without a blur), or 30 s focused but untouched. Typing, listening or a pending dialog keeps it.
 */
const CHAT_IDLE_UNFOCUSED_MS = 8000;
const CHAT_IDLE_FOCUSED_MS = 30000;
let chatTouchedAt = 0;
chatInput.addEventListener('input', () => (chatTouchedAt = performance.now()));
let chatIdleTimer: ReturnType<typeof setInterval> | null = null;
/** runs only while the field is open (no idle wakeups otherwise) */
function armChatIdle(on: boolean): void {
  if (chatIdleTimer) clearInterval(chatIdleTimer);
  chatIdleTimer = on ? setInterval(chatIdleCheck, 1000) : null;
}
function chatIdleCheck(): void {
  if (!chatOpen || listening || starting || chatInput.value.trim()) return;
  const since = performance.now() - Math.max(chatOpenedAt, chatTouchedAt);
  const focused = document.hasFocus() && document.activeElement === chatInput;
  if (since > (focused ? CHAT_IDLE_FOCUSED_MS : CHAT_IDLE_UNFOCUSED_MS)) closeChat();
}

/** Tray "Talk to…" / double-tap-hold: keyboard, or straight into listening per the chatOpensWith setting. */
function toggleChat(): void {
  if (chatOpen) {
    closeChat();
    return;
  }
  const voice = config?.settings.chatOpensWith === 'voice' && !!config.settings.micEnabled;
  openChat(!voice);
  if (voice) void startListening();
}

/**
 * The mic is off: "Turn on mic" asks main to turn it on directly (macOS permission, the consent dialog, the shortcut).
 * The note stays up until the config comes back with the mic on, so a cancelled dialog leaves it there.
 */
let micEnablePending = false;
function showMicOffNote(): void {
  showChatNote('Voice chat is off.', 'Turn on mic', () => {
    micEnablePending = true;
    perch.enableMic();
    showMicOffNote();
  });
}

function showChatNote(text: string, action: string | null, onAction: (() => void) | null): void {
  chatNoteText.textContent = text;
  chatNoteAction.hidden = !action;
  chatNoteAction.textContent = action ?? '';
  chatNoteHandler = onAction;
  chatNote.hidden = false;
  positionChat();
  scheduleShape();
}
let chatNoteHandler: (() => void) | null = null;
function hideChatNote(): void {
  if (chatNote.hidden) return;
  chatNote.hidden = true;
  chatNoteHandler = null;
  scheduleShape();
}
chatNoteAction.addEventListener('click', () => {
  const fn = chatNoteHandler;
  hideChatNote();
  fn?.();
});

/** The field's listening state (strip + stop button). */
function setFieldListening(on: boolean): void {
  chatForm.classList.toggle('listening', on);
  if (!on) {
    chatForm.classList.remove('ptt', 'slide-cancel');
    chatListenLabel.textContent = 'Listening…';
    for (const bar of waveBars) bar.style.transform = 'scaleY(0.15)';
  }
  scheduleShape();
}

// level bars: a short history of mic levels, newest on the right
const waveBars = Array.from(chatWave.children) as HTMLElement[];
const waveHistory = new Array<number>(waveBars.length).fill(0);
function pushLevel(lvl: number): void {
  waveHistory.shift();
  waveHistory.push(lvl);
  for (let i = 0; i < waveBars.length; i++) waveBars[i].style.transform = `scaleY(${(0.15 + waveHistory[i] * 0.85).toFixed(3)})`;
}

/** Tap on the mic: start listening (or explain why it can't). */
function tapMic(): void {
  if (listening) {
    void stopListening();
    return;
  }
  if (!config?.settings.micEnabled) {
    showMicOffNote();
    return;
  }
  void startListening();
}

// mic button: tap vs hold (push-to-talk), slide left while holding to cancel
const HOLD_MS = 350;
const SLIDE_CANCEL_PX = 56;
let micHoldTimer: number | null = null;
let micPtt = false;
let micDownX = 0;
let micPointerId = -1;
chatMic.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  micDownX = e.clientX;
  micPointerId = e.pointerId;
  micPtt = false;
  try {
    chatMic.setPointerCapture(e.pointerId);
  } catch {
    /* synthetic events have no capturable pointer */
  }
  if (micHoldTimer !== null) clearTimeout(micHoldTimer);
  micHoldTimer = window.setTimeout(() => {
    micHoldTimer = null;
    if (listening || !config?.settings.micEnabled) return;
    micPtt = true;
    chatForm.classList.add('ptt');
    chatListenLabel.textContent = 'Listening… release to send';
    void startListening({ maxMs: 20000, silenceMs: 60000 });
  }, HOLD_MS);
});
chatMic.addEventListener('pointermove', (e) => {
  if (!micPtt || e.pointerId !== micPointerId) return;
  chatForm.classList.toggle('slide-cancel', e.clientX < micDownX - SLIDE_CANCEL_PX);
});
chatMic.addEventListener('pointerup', (e) => {
  if (e.pointerId !== micPointerId) return;
  if (micHoldTimer !== null) {
    clearTimeout(micHoldTimer);
    micHoldTimer = null;
    tapMic();
    return;
  }
  if (micPtt) {
    micPtt = false;
    if (chatForm.classList.contains('slide-cancel')) cancelListening();
    else void stopListening();
  }
});
chatMic.addEventListener('pointercancel', () => {
  if (micHoldTimer !== null) clearTimeout(micHoldTimer);
  micHoldTimer = null;
  if (micPtt) {
    micPtt = false;
    cancelListening();
  }
});
chatCancel.addEventListener('click', () => cancelListening());

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeChat();
  }
});
chatInput.addEventListener('input', syncChatButtons);
// a click into a field opened unfocused (voice mode) switches to typing: the window must become key for that
chatInput.addEventListener('pointerdown', () => {
  if (chatOpen) perch.setCompose(true, true);
});
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submitChat();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && listening && e.target !== chatInput) cancelListening();
});

// ---------- voice (local Whisper) ----------

/** Conversation mode: after a reply to a spoken turn the mic re-opens for at most this long. */
const FOLLOW_UP_MS = 6000;
/** the current capture is a conversation-mode follow-up window */
let followUp = false;
let followUpTimer: number | null = null;

/** a capture is being set up (model load / permission prompt): cancel must still reach the mic (review H5) */
let starting = false;

async function startListening(limits: { maxMs?: number; silenceMs?: number } = {}): Promise<void> {
  if (listening || starting || !config?.settings.micEnabled) return;
  starting = true;
  if (!chatOpen) {
    chatForVoice = true;
    openChat(false);
  }
  hideChatNote();
  try {
    if (!stt) {
      stt = new Stt({
        model: config.settings.whisperModel,
        wasmBaseUrl: new URL('../ort/', location.href).href, // bundled runtime, never a CDN (review H4)
        onProgress: (p) => perch.sttProgress(p),
        onLevel: pushLevel,
        onAutoStop: (text) => finishListening(text),
      });
      chatListenLabel.textContent = 'Loading speech model…';
      setFieldListening(true);
      try {
        await stt.preload();
      } catch (err) {
        stt = null; // a failed download must not be reused as "loaded" (review M10)
        throw err;
      }
      chatListenLabel.textContent = 'Listening…';
    }
    if (!starting) return; // cancelled during the model load
    listening = true;
    setFieldListening(true);
    if (followUp) {
      // the reply stays on screen; the glow says "still listening"
      petWrap.classList.add('listening-glow');
      if (followUpTimer !== null) clearTimeout(followUpTimer);
      followUpTimer = window.setTimeout(() => void stopListening(), FOLLOW_UP_MS);
    }
    await stt.start(limits);
    scheduleRender();
  } catch (err) {
    listening = false;
    starting = false;
    endFollowUp();
    setFieldListening(false);
    const name = (err as Error).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      showChatNote('Mic access was denied. Allow Perch under System Settings → Privacy & Security → Microphone.', 'Retry', () => void startListening());
    } else if (name === 'NotFoundError') {
      showChatNote('No microphone found.', null, null);
    } else {
      showChatNote(`Mic: ${(err as Error).message}`, 'Retry', () => void startListening());
    }
    perch.log(`stt start failed: ${(err as Error).message}`);
    return;
  }
  starting = false;
}

function maybeFollowUp(): void {
  if (!config?.settings.micEnabled || !config.settings.conversationMode || listening || (chatOpen && !chatForVoice)) return;
  followUp = true;
  void startListening({ maxMs: FOLLOW_UP_MS, silenceMs: 1200 });
}

function endFollowUp(): void {
  followUp = false;
  if (followUpTimer !== null) clearTimeout(followUpTimer);
  followUpTimer = null;
  petWrap.classList.remove('listening-glow');
}

async function stopListening(): Promise<void> {
  if (starting && stt) {
    // stop during setup: abort the pending start so the mic never opens (review H5)
    starting = false;
    stt.stop().catch(() => undefined);
    settleField();
    scheduleRender();
    return;
  }
  if (!listening || !stt) return;
  chatListenLabel.textContent = 'Transcribing…';
  try {
    finishListening(await stt.stop());
  } catch (err) {
    perch.log(`stt stop failed: ${(err as Error).message}`); // review M10: never leave "Transcribing…" stuck
    finishListening('');
  }
}

/** Capture ended: the field returns to keyboard mode, or closes if it was opened only to listen. */
function settleField(): void {
  setFieldListening(false);
  if (chatForVoice) {
    chatForVoice = false;
    chatOpen = false;
    chatEl.hidden = true;
    hideChatNote();
    updateHover(lastPointer.x, lastPointer.y);
    scheduleShape();
    perch.setCompose(false, false);
  }
}

function finishListening(text: string): void {
  if (!listening) return;
  listening = false;
  const wasFollowUp = followUp;
  endFollowUp();
  const t = text.trim();
  if (t) {
    // the transcript becomes the sent bubble right away; the pet's dots and reply follow
    showUserMessage(t, true);
    perch.voiceText(t);
    settleField();
  } else if (wasFollowUp) {
    // a silent follow-up ends the chain; the reply keeps its own timer
    settleField();
  } else {
    setFieldListening(false);
    showChatNote("Didn't catch that.", 'Try again', () => void startListening());
    if (chatForVoice) focusChat();
  }
  scheduleRender();
}

/** Abandon the current capture (Esc, ✕, slide-cancel, click elsewhere, main's cancel): nothing is sent. */
function cancelListening(): void {
  if (!stt || (!listening && !starting)) return;
  listening = false;
  starting = false;
  endFollowUp();
  stt.stop().catch(() => undefined);
  settleField();
  scheduleRender();
}

// ---------- IPC ----------

/** Viewers' guest pets (guests.ts): made only in the stream window, the first time a guest arrives. */
let guestLayer: GuestLayer | null = null;
let streamInputBlocked = false;
perch.onInit((i, cfg, snap) => {
  init = i;
  // the streamer window (src/main/stream/window.ts): a view only, on chroma green or transparent
  if (i.stream) {
    document.documentElement.classList.add('perch-stream');
    document.documentElement.dataset.streamBg = i.stream.background;
    if (!streamInputBlocked) {
      streamInputBlocked = true;
      // viewers watch, they do not touch: no gesture, hover or key ever starts in this window
      for (const t of ['mousemove', 'pointerdown', 'pointermove', 'pointerup', 'keydown', 'wheel'] as const) window.addEventListener(t, (e) => e.stopPropagation(), true);
    }
  }
  stage.style.width = `${i.bounds.width}px`;
  stage.style.height = `${i.bounds.height}px`;
  if (i.frame) {
    frame = { x: -1, y: -1, width: 0, height: 0 }; // force a re-apply
    applyFrame(i.frame);
  }
  if (i.debug) {
    (window as unknown as { __perchDebug: typeof dbg }).__perchDebug = dbg = { snaps: [], frames: [] };
    (window as unknown as { __perchFx: () => unknown }).__perchFx = () => ({ renderer: effects.hasRenderer, alive: effects.isAlive, layer: effects.needsLayer, frame });
    (window as unknown as { __perchPets: () => unknown }).__perchPets = () => ({
      lead: { rect: petRect, visible: petVisible, z: pet?.z ?? 1, bubble: threadEl.hidden ? null : rectOf(threadEl) },
      companions: [...companions.values()].map((c) => ({ id: c.info.petId, species: c.species, rect: c.rect, visible: c.visible, z: c.snap?.z ?? 1, bubble: c.bubbleRect(), mode: c.snap?.mode })),
      play,
    });
  }
  effects.resize();
  guestLayer?.resize();
  if (i.debug && i.stream) (window as unknown as { __perchGuests: () => unknown }).__perchGuests = () => guestLayer?.debug() ?? { frames: 0, renderer: false, guests: [] };
  pet3d?.setPixelRatio(window.devicePixelRatio || 1);
  for (const c of companions.values()) c.setPixelRatio(window.devicePixelRatio || 1);
  void applyConfig(cfg).then(() => applyPet(snap));
  applyPet(snap);
  if (i.demo) perch.log(`overlay ready on display ${i.displayId} (${i.bounds.width}x${i.bounds.height})`);
});
perch.onConfig((cfg) => void applyConfig(cfg).then(() => guestLayer?.resize())); // a new size for the pet moves the guests' ground
// the frame first, in the same task: the window and the pet move in the same paint
perch.onPet((snap, f) => {
  applyFrame(f);
  applyPet(snap);
});
perch.onFrame((f) => {
  applyFrame(f);
  scheduleShape();
});
perch.onTrick((msg) => {
  // 'consume' is not a trick: the pet reached the treat, remove the puck the way main decided
  if (msg.id === 'consume') {
    effects.consumeBall(msg.consume ?? 'eat');
    return;
  }
  const who = msg.petId ? companions.get(msg.petId) : undefined;
  if (msg.petId && !who) return;
  runTrick(msg.id, msg.seed, { food: msg.food, dropX: msg.dropX }, who);
});
perch.onCompanion((snap) => {
  const c = snap.petId ? companions.get(snap.petId) : undefined;
  if (c) c.apply(snap);
  else if (snap.petId) pendingCompanion.set(snap.petId, snap);
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
  scheduleShape();
});
perch.onGuests((msg) => {
  // the stream window only: a desktop overlay never draws a guest, whatever it is sent
  if (!init?.stream) return;
  if (!guestLayer) {
    if (!msg?.guests?.length) return;
    guestLayer = new GuestLayer({ stage, before: petWrap, view: () => ({ width: viewW(), height: viewH() }), leadBoxHeight: () => petRect.height, onGreen: () => init?.stream?.background !== 'transparent', low: () => isLow(), reducedMotion: () => reducedMotion() });
  }
  guestLayer.apply(msg);
});
perch.onPlay((v) => applyPlay(v));
perch.onTint((hex) => pet3d?.setTint(hex));
perch.onClearEffects(() => {
  effects.clear();
  clips.stopAll();
  pet3d?.setDisco(false); // party lights must not survive a clear (review L16)
  thinking = false; // nor hold the fast render loop (review L19)
  hideThread();
  hideWrap();
  cancelSpeech();
  for (const c of companions.values()) c.hideBubble();
});
perch.onSay((msg) => say(msg));
perch.onAsk((view) => showAsk(view));
window.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !askPress) return;
  const press = askPress;
  askPress = null;
  const btn = askButtonAt(ptX(e), ptY(e));
  const which = btn ? (btn.dataset.ask === 'allow' ? 'allow' : 'deny') : null;
  const answer = askClick(press, { id: askId, which }, askShownAt);
  if (!answer || !askId) return;
  perch.askAnswer(askId, answer);
  askId = null;
  hideThread();
});
perch.onChatOpen(toggleChat);
perch.onListen((msg) => {
  if (msg.op === 'start') {
    if (listening && followUp) endFollowUp(); // the shortcut takes over a follow-up window
    else void startListening();
  } else if (msg.op === 'stop') void stopListening();
  else cancelListening();
});
perch.onSfx((id) => playSound(id));

// ---------- the lyrebird: copy your voice (push-to-talk), learned phrases ----------
// Privacy: the recording is a local variable in lyreFinish and is dropped when it returns; the mic tracks are stopped
// the moment listening ends (release, the 5 s cap, a pause in "Copy me", the setting going off, the pet changing).

// the system voices load lazily: start now, so a learned phrase can be spoken the first time
warmVoices();
function lyreCopyOn(): boolean {
  // the lyrebird's or the cockatoo's own switch (src/shared/voice-profiles.ts)
  return !!config && copyVoiceOn(species(), config.settings);
}

const lyreBadge = document.getElementById('lyre-mic');
function lyreBadgeShow(on: boolean, level = 0): void {
  if (!lyreBadge) return;
  lyreBadge.hidden = !on;
  if (!on) return;
  const head = bubbleAnchor();
  lyreBadge.style.left = `${Math.round(head.x)}px`;
  lyreBadge.style.top = `${Math.round(head.y - 6)}px`;
  lyreBadge.style.setProperty('--level', String(Math.min(1, Math.max(0, level))));
}

async function lyreStartListening(mode: 'hold' | 'menu'): Promise<void> {
  if (lyreListening || listening || !lyreCopyOn()) return;
  const rec = new MicRecorder({
    maxMs: MAX_RECORD_MS,
    silenceStopMs: mode === 'menu' ? 1300 : undefined,
    onLevel: (l) => lyreBadgeShow(true, l),
    onAutoStop: () => void lyreFinish(),
  });
  lyreRec = rec;
  lyreListening = true;
  lyreHoldActive = mode === 'hold';
  lyreBadgeShow(true);
  const g = toGlobal(petRect.x + petRect.width / 2, petRect.y + petRect.height);
  perch.gesture({ type: 'lyreHold', x: g.x, y: g.y, value: MAX_RECORD_MS + 1500 });
  scheduleRender(true);
  try {
    await rec.start();
  } catch (err) {
    if (lyreRec === rec) lyreRec = null;
    lyreListening = false;
    lyreHoldActive = false;
    lyreBadgeShow(false);
    perch.lyreMic(micProblemFor(err instanceof MicError ? err.errorName : (err as { name?: string })?.name));
    scheduleRender(true);
    return;
  }
  // let go (or turned off) before the mic even opened: close it again at once
  if (lyreRec !== rec) rec.cancel();
}

async function lyreFinish(): Promise<void> {
  const rec = lyreRec;
  lyreRec = null;
  if (!rec || !lyreListening) return;
  lyreListening = false;
  lyreHoldActive = false;
  lyreBadgeShow(false);
  const heard = await rec.stop();
  lyreThinkingUntil = nowMs() + REPLY_DELAY_MS;
  scheduleRender(true);
  const voice = heard ? await renderMimicVoice(species(), heard, { birdiness: config?.settings.lyreBirdiness }).catch((err) => (console.warn('[perch mimic] render failed', err), null)) : null;
  if (!voice) {
    lyreThinkingUntil = 0;
    showBubble(HEARD_NOTHING, 3500, true);
    return;
  }
  if (!soundsOn()) {
    lyreThinkingUntil = 0;
    showBubble('My sounds are off, so I can only mouth it. Turn sounds on to hear me.', 4000, true);
    return;
  }
  const wait = Math.max(0, lyreThinkingUntil - nowMs());
  const g = toGlobal(petRect.x + petRect.width / 2, petRect.y + petRect.height);
  perch.gesture({ type: 'lyreHold', x: g.x, y: g.y, value: wait + voice.buffer.duration * 1000 + 300 });
  window.setTimeout(() => {
    const ctx = audioContext();
    const src = ctx.createBufferSource();
    src.buffer = voice.buffer;
    const gain = ctx.createGain();
    gain.gain.value = Math.min(1, 0.9 * sfx.volume);
    src.connect(gain).connect(ctx.destination);
    trackSource(src);
    src.start();
    lyreSingingUntil = nowMs() + voice.buffer.duration * 1000;
    scheduleRender(true);
  }, wait);
}

/** Play a rendered bird song (a learned phrase) at the pet's volume. */
function playBirdsong(song: { samples: Float32Array; sampleRate: number }): void {
  const ctx = audioContext();
  const buf = ctx.createBuffer(1, Math.max(1, song.samples.length), song.sampleRate);
  buf.copyToChannel(song.samples as Float32Array<ArrayBuffer>, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const gain = ctx.createGain();
  gain.gain.value = Math.min(1, 0.9 * sfx.volume);
  src.connect(gain).connect(ctx.destination);
  trackSource(src);
  src.start();
}

/** The mic must close when the feature goes off, the pet changes, or the overlay pauses. */
function lyreCancel(): void {
  if (!lyreRec) return;
  lyreRec.cancel();
  lyreRec = null;
  lyreListening = false;
  lyreHoldActive = false;
  lyreBadgeShow(false);
  scheduleRender(true);
}

perch.onLyre((cmd) => {
  if (cmd.type === 'listen') void lyreStartListening('menu');
  else if (cmd.type === 'checkMic') {
    void hasMicrophone().then((ok) => {
      if (!ok) perch.lyreMic('no-mic');
    });
  } else if (cmd.type === 'say' && typeof cmd.text === 'string' && soundsOn()) {
    lyreSingingUntil = nowMs() + 2600;
    scheduleRender(true);
    void sayInVoice(species(), cmd.text.slice(0, 80), {
      play: (song) => playBirdsong(song),
      phraseAudio: (t) => perch.lyrePhraseAudio(t),
      birdiness: config?.settings.lyreBirdiness,
      volume: sfx.volume,
      chirp: (id) => playSound(id),
    })
      .then((said) => {
        if (said) {
          lyreSingingUntil = nowMs() + said.ms;
          scheduleRender(true);
        } else petVoice(species());
      })
      .catch((err) => (console.warn('[perch mimic] phrase failed', err), petVoice(species())));
  }
});
// a native dialog is up (src/main/dialog-yield.ts): main made the window click-through; close the compose and the mic
// note so nothing takes focus back, and when it closes re-run the hit test so clicks come back only over the pet
// main forced click-through (watchdog, display change, compose closed away from the pet): the next mousemove re-tests
perch.onForceIgnore(() => {
  interactive = false;
  // the window is click-through now: a release can never arrive, so drop whatever is held
  cancelAllGestures();
  petWrap.classList.remove('grab');
});
// main's pointer rescue (macOS had stopped sending pointer moves): the window takes clicks now; keep the flag in step so
// the next real mousemove re-runs the hit test and hands clicks back if the pointer isn't on anything
perch.onForceInteractive((at) => {
  interactive = true;
  warmAudio();
  if (at) resyncHover(at);
});
// main's self-heal: the cursor has rested on a pet while the window stayed click-through
perch.onRehit((at) => resyncHover(at));

/**
 * Main took (or kept) a decision about clicks from its own cursor sample: re-run the hit test there with a fresh pixel
 * read and report the answer even if `interactive` already says so. setInteractive skips a repeat, so a report that
 * crossed main's in flight would otherwise leave the two disagreeing until the cursor left the pet.
 */
function resyncHover(at: { x: number; y: number }): void {
  if (anyGestureDown() || init?.platform === 'linux') return;
  const p = toLocal(at.x, at.y);
  lastPointer.x = p.x;
  lastPointer.y = p.y;
  hitCache.seq = -1; // read the pixel again, the cached frame may be stale
  const hit = hitTest(p.x, p.y);
  interactive = hit === null; // force setInteractive to send whatever the answer is
  setInteractive(hit !== null);
  petWrap.classList.toggle('grab', hit === 'pet');
}
perch.onDialog((open) => {
  if (open) {
    cancelAllGestures();
    if (chatOpen) closeChat();
    hideChatNote();
    interactive = false;
  } else {
    updateHover(lastPointer.x, lastPointer.y);
  }
});

sprite.setFrameListener(() => {
  if (interactive && !gestures.isDown) updateHover(lastPointer.x, lastPointer.y);
});

// nothing in the overlay should fail silently (review M13)
window.addEventListener('unhandledrejection', (e) => window.perch?.log(`unhandled rejection: ${(e.reason as Error)?.stack ?? String(e.reason)}`));
window.addEventListener('error', (e) => window.perch?.log(`error: ${e.message} (${e.filename}:${e.lineno})`));
