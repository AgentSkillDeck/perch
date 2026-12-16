/**
 * The household (design/multi-pet/SPEC.md §2.1, A.1–A.3; design/attention/SPEC.md §6): one per app, it owns what
 * must exist once whatever the number of pets — the interruption budget, the user's activity, the voice lane, the
 * bubble lane, the social director and its JointRun, the attention ladder, games and break offers, shy — and one
 * PetController per pet. The lead (pets[0]) is the controller the rest of main talks to; the household rides on the
 * lead's tick (no timer of its own), so a resting household adds no wake-ups.
 *
 * Everything that decides is pure and tested (src/shared/household, src/shared/attention); this file only feeds
 * those functions the live state and applies their actions to the pets.
 */
import { seekerBias } from '../shared/behaviour/temperament.js';
import { app, screen } from 'electron';
import type { PlayView, ToyMessage } from '../shared/ipc.js';
import { CARRIED_NOTE_PX, errandSteps } from '../shared/notes.js';
import { effectiveBreakReminders, LEAD_PET_ID, MAX_PETS_NOW, type PetInstance, type Settings } from '../shared/settings.js';
import { defaultBudget, refill, type BudgetState, type Gates } from '../shared/behaviour/budget.js';
import { defaultActivity, type ActivityState } from '../shared/behaviour/activity.js';
import type { Personality } from '../shared/behaviour/vocab.js';
import { getSpecies, type SpeciesDef } from '../shared/species/index.js';
import { emptyLane, releaseLoop as laneReleaseLoop, requestVoice, tidyLane, type LaneState, type VoiceKind, type VoicePriority } from '../shared/household/voice-lane.js';
import { canShowUnprompted, emptyBubbleLane, showUnprompted, type BubbleLane } from '../shared/household/bubble-layout.js';
import { decide, emptyDirectorMemory, ENABLED_PHASE, groupRole, introductionDue, jointDef, pairGame, pairMemory, pickSpecial, playTogether as planPlayTogether, recordJointEnd, recordJointStart, recordMoment, recordPick, sanitizeDirectorMemory, sitGap, type DirectorCtx, type DirectorMemory, type JointCandidate } from '../shared/household/director.js';
import { runBall } from '../shared/household/activities.js';
import { animForSpecies } from '../shared/household/anim-for.js';
import { friendliness, temperOf } from '../shared/household/chemistry.js';
import { foodReaction } from '../shared/household/feed-plan.js';
import { SOCIAL } from '../shared/household/social-generated.js';
import { interruptJoint, startJoint, stepJoint, type JointAction, type JointRun, type PetActionOut, type StepResult } from '../shared/household/joint.js';
import { canStartJoint, spendForJoint, tryBanterToken } from '../shared/household/budget-joint.js';
import { clampToFloor, distanceWidths, type Floor, type World, type WorldPet } from '../shared/household/world.js';
import { keepApart, spreadApart } from '../shared/household/keep-apart.js';
import { zRank } from '../shared/household/zorder.js';
import { feedAll } from '../shared/household/feed-plan.js';
import { fillExchange, markExchangeUsed, pairSpecies, pickExchange, turnMs, type BanterContext, type ExchangeUse } from '../shared/pair-lines.js';
import { PAIR_LINES } from '../shared/household/social-generated.js';
import { hardGatesOpen, mayInterrupt, type InterruptCtx } from '../shared/attention/gates.js';
import { idleLadder, ladderBlocksJoints, respondLadder, stepLadder, type LadderEffect, type LadderState, type ResponseKind, type SeekerPet } from '../shared/attention/ladder.js';
import { canStartTug, findHidden, grabToy, laserAllowed, laserInput, moveToy, releaseTug, startFetch, startHide, startLaser, startTug, stepFetch, stepHide, stepLaser, stepTug, throwToy, tugAllowed, tugPull, type FetchGame, type Game, type GameAction, type GameCtx, type GameEnd, type GamePet, type GameStep } from '../shared/attention/games.js';
import { makeToy, toyKindFor, type Toy, type ToyFloor } from '../shared/attention/toy.js';
import { initialRefresh, refreshPlan, respondRefresh, stepRefresh, type RefreshState } from '../shared/attention/refresh.js';
import { pickPlayLine, playPool, type PlayLineUse, type PlayTrigger } from '../shared/attention/lines.js';
import { ATTENTION } from '../shared/attention/generated.js';
import { adoptPet, applyPetsAction, type AdoptRequest, type AdoptResult, type PetsAction, type PetsResult } from '../shared/household/pets-actions.js';
import { newPetId } from '../shared/household/ids.js';
import { canHost, pickLine, startVisit, stepVisit, VISIT_BYE, VISIT_HELLO, type HostResult, type Visit, type VisitAction, type VisitEvent } from '../shared/friends/visit.js';
import { cardWear, type PetCard } from '../shared/friends/card.js';
import type { Brain } from './brain/index.js';
import type { Helplines } from './brain/helplines.js';
import type { BehaviourStore } from './behaviour-store.js';
import type { OverlayManager } from './overlay-manager.js';
import type { PackManager } from './packs.js';
import { PetController } from './pet-controller.js';
import { pickAnswer, startles } from '../shared/household/answer.js';
import type { SettingsStore } from './settings-store.js';

const FAST_MS = 33;
/** a joint behaviour, a game or a queued script is stepped at least this often */
const SCRIPT_TICK_MS = 100;
/** a floor hit slower than this (px/s) is a little rattle, not a bounce worth a sound */
const BOUNCE_SOUND_MIN = 220;
/** PERCH_ATTENTION_FAST=1 (CDP proofs): every attention and refresh timer runs 60× faster */
const FAST_ATTENTION = process.env.PERCH_ATTENTION_FAST === '1';
const TIME_SCALE = FAST_ATTENTION ? 60 : 1;
/** a queued script step that never completes is dropped after this long */
const STEP_TIMEOUT_MS = 12_000;

/** a ball game's ball in the air is stepped at the fast rate (like the fetch toy) */
const BALL_TICK_MS = 33;
/** a pat this long on one pet, and another may wiggle in (social.json userTriggered.jealousy) */
const JEALOUS_AFTER_MS = 4000;
/** a lull in rub samples this long ends the pat */
const PAT_GAP_MS = 1500;
/** A hover rub with no news for this long is treated as over (a lost rubEnd). */
const PETTING_STALE_MS = 15_000;
/** the ball pulls everyone in at most this often */
const BALL_PULL_GAP_MS = 20_000;
/** a new pet walks in, then the others look over */
const WELCOME_DELAY_MS = 1800;
/** social.json userTriggered.jealousy.line.chance: a third of wiggle-ins get a pair line */
const JEALOUS_LINE_CHANCE = 0.33;

const DEFAULT_PERSONALITY: Personality = { energy: 0.5, sociability: 0.5, curiosity: 0.5, independence: 0.5, playfulness: 0.5 } as unknown as Personality;

type Step =
  | { type: 'goTo'; x: number; run: boolean }
  | { type: 'face'; dir: 1 | -1 }
  | { type: 'anim'; anim: string; holdMs: number }
  | { type: 'say'; trigger: PlayTrigger }
  | { type: 'call'; fn: () => void }
  /** fly a path (show-off); done once the pet has landed */
  | { type: 'fly'; path: { x: number; y: number }[]; anim: string; calm: string };

interface Queue {
  steps: Step[];
  /** the step in progress started at (ms) */
  startedAt: number;
  inFlight: boolean;
}

export interface HouseholdDeps {
  store: SettingsStore;
  packs: PackManager;
  overlays: OverlayManager;
  brain: Brain;
  demo: boolean;
  bstore: BehaviourStore;
  helplines?: Helplines;
  /** a pets:* change the menus must see (popover avatar row, Den Pets pane) */
  onPetsChanged?: () => void;
}

/** What the Den shows about the visitor. */
export interface VisitorInfo {
  name: string;
  species: string;
  bio: string;
  leaving: boolean;
}

export class Household {
  leadId: string;
  lead!: PetController;
  private readonly comps = new Map<string, PetController>();
  budget: BudgetState = defaultBudget(Date.now());
  activity: ActivityState = defaultActivity(Date.now());
  private lane: LaneState = emptyLane();
  /** call and answer (household/answer.ts): each pet's last answer, and the household's */
  private answeredAt = new Map<string, number>();
  private houseAnsweredAt = 0;
  private bubbles: BubbleLane = emptyBubbleLane();
  private director: DirectorMemory = emptyDirectorMemory();
  private run: { run: JointRun; cand: JointCandidate } | null = null;
  private readonly queues = new Map<string, Queue>();
  private ladder: LadderState = idleLadder();
  private game: Game | null = null;
  /** a toy on the floor outside a game (ladder step 5): grabbing it starts fetch or tug */
  private looseToy: Toy | null = null;
  private refresh: RefreshState;
  private lastPlayJson = 'null';
  /** "Deliver a note": the note a pet carries in its mouth during the errand (src/main/notes.ts) */
  private carriedNote: { petId: string; color: string } | null = null;
  /** the errand on its way: if its script is cut short (a grab clears the queue), the note is put down at once */
  private noteErrand: { petId: string; dropped: () => void } | null = null;
  private lastTouchAt = Date.now();
  private lastTouched: Record<string, number> = {};
  private dragged: string | null = null;
  private banterMem: Record<string, { recent: string[]; use: Record<string, ExchangeUse> }> = {};
  private playMem: { recent: string[]; use: Record<string, PlayLineUse> } = { recent: [], use: {} };
  private lastTickAt = Date.now();
  private attentionAt = 0;
  private fsPolledAt = 0;
  /** the fullscreen watch's re-check (index.ts), every 5 s on the lead's tick: an event that never came cannot stick */
  pollFullscreen: (() => void) | null = null;
  /** CDP proofs: the attention gates count as open (activity 'present') until then */
  private debugOpenUntil = 0;
  private directorCheckAt = 0;
  private debugJointAt = 0;
  private debugJointN = 0;
  private laserCursor: { x: number; y: number } | null = null;
  private fullscreen = false;
  private shyReturnTimers: NodeJS.Timeout[] = [];
  private banterTimers: NodeJS.Timeout[] = [];
  private readonly t0 = Date.now();
  /** a visiting pet from a pet card (src/shared/friends): its controller sits in `comps`, its entry only here */
  private readonly guests = new Map<string, PetInstance>();
  private visit: Visit | null = null;
  private visitCard: PetCard | null = null;
  /** the joint the visit started is running */
  private visitRun = false;
  /** where the visitor is walking (in or out): re-issued until it is there (a new pet lands first, and a fall drops a walk) */
  private visitWalk: { x: number; tries: number } | null = null;
  /** a visitor arrived, changed phase or left (the Den's "Visiting now" row; set by src/main/friends.ts) */
  onVisitChanged: (() => void) | null = null;
  /** pets watching the joint behaviour in progress (they cheer at its resolution) */
  private spectators: string[] = [];
  /** the pat in progress (jealousy) */
  private petting: { id: string; since: number; last: number; rolled: boolean; rub: boolean } | null = null;
  private jealousAt: Record<string, number> = {};
  private jealousTimes: number[] = [];
  private lastThrowGameAt = 0;
  private lastBallPullAt = 0;
  private feedingAllUntil = 0;
  /** new pets the others should look over at */
  private welcomes: { id: string; at: number }[] = [];

  constructor(private readonly deps: HouseholdDeps) {
    const s = deps.store.get();
    this.leadId = s.pets[0]?.id ?? LEAD_PET_ID;
    this.refresh = initialRefresh(this.vnow(Date.now()));
    this.restore();
    deps.store.onChange((settings, keys) => {
      if (keys.includes('pets')) this.syncPets(settings);
      if (keys.includes('paused') && settings.paused) this.visitEvent({ type: 'interrupt' }, Date.now()); // the visitor leaves at once
    });
  }

  // ---------------------------------------------------------------- lifecycle

  /** The lead controller (pets[0]). Created first, so main can wire it before the companions exist. */
  createLead(): PetController {
    const d = this.deps;
    this.lead = new PetController(d.store, d.packs, d.overlays, d.brain, d.demo, { petId: this.leadId, household: this, bstore: d.bstore, helplines: d.helplines });
    return this.lead;
  }

  /** Create the other pets (call before lead.start(): the perf hook keeps the controller started last). */
  startCompanions(): void {
    this.syncPets(this.deps.store.get(), true);
  }

  all(): PetController[] {
    return [this.lead, ...this.comps.values()];
  }

  pet(id: string): PetController | null {
    if (id === this.lead.petId) return this.lead;
    return this.comps.get(id) ?? null;
  }

  companions(): PetController[] {
    return [...this.comps.values()];
  }

  /** The household's own pets (no visitor): menus, the cap and pets:* actions. */
  residents(): PetController[] {
    return this.all().filter((pc) => !this.guests.has(pc.petId));
  }

  isGuest(id: string): boolean {
    return this.guests.has(id);
  }

  /** settings.pets changed: create and dispose controllers to match. The lead stays pets[0]'s controller. */
  private syncPets(s: Settings, initial = false): void {
    const ids = s.pets.map((p) => p.id);
    if (ids.length === 0) return;
    if (this.lead && !ids.includes(this.lead.petId)) {
      // the lead was removed: the next pet becomes the lead, adopting its live companion state
      const next = ids[0];
      const comp = this.comps.get(next);
      const where = comp ? comp.stateView() : null;
      if (comp) {
        comp.dispose();
        this.comps.delete(next);
      }
      this.lead.adopt(next, where ? { x: where.x, y: where.y, displayId: where.displayId } : null);
      this.leadId = next;
    } else if (this.lead && ids[0] !== this.lead.petId) {
      this.leadId = this.lead.petId; // reordered: the running lead keeps its jobs until the next launch
    }
    for (const [id, pc] of this.comps) {
      if (!ids.includes(id) && !this.guests.has(id)) {
        this.endRunFor(id);
        pc.dispose();
        this.comps.delete(id);
        this.deps.overlays.removeCompanion(id);
      }
    }
    for (const p of s.pets) {
      if (p.id === this.leadId || this.comps.has(p.id)) continue;
      const pc = new PetController(this.deps.store, this.deps.packs, this.deps.overlays, this.deps.brain, this.deps.demo, {
        petId: p.id,
        household: this,
        bstore: this.deps.bstore,
        helplines: this.deps.helplines,
        spawn: p.position ? undefined : this.spawnPoint(),
      });
      this.comps.set(p.id, pc);
      // started now: at launch this runs before the lead's start(), so the lead is the controller started last
      // (the perf hook's perf.pc)
      pc.start();
      // a pet added now (not at launch): the others look over once it has walked in
      if (!initial) this.welcomes.push({ id: p.id, at: Date.now() + WELCOME_DELAY_MS });
    }
    this.deps.bstore.prune([...s.pets, ...s.petsAway].map((p) => p.id));
    this.deps.overlays.broadcastConfig(this.lead.config());
    for (const pc of this.all()) pc.republish();
    this.deps.onPetsChanged?.();
  }

  /** A new pet walks in beside the lead, on the lead's display, 2.5 boxes away (inside the walls). */
  private spawnPoint(): { x: number; displayId: number } | undefined {
    if (!this.lead) return undefined;
    const st = this.lead.stateView();
    const d = this.deps.overlays.displays().find((x) => x.id === st.displayId);
    const w = this.lead.dims().width;
    if (!d) return undefined;
    const left = d.workArea.x + w;
    const right = d.workArea.x + d.workArea.width - w;
    const dir = st.x + 2.5 * w * 2 < right ? 1 : -1;
    const x = Math.min(right, Math.max(left, st.x + dir * 2.5 * w * 2));
    // with three or four pets, the next one never lands on top of one already there
    const here = this.all().filter((pc) => pc.stateView().displayId === d.id).map((pc) => ({ x: pc.stateView().x, width: pc.dims().width, displayId: d.id }));
    const floors = { [d.id]: { left: d.workArea.x, right: d.workArea.x + d.workArea.width, y: d.workArea.y + d.workArea.height } };
    return { x: keepApart(x, { x, width: w, displayId: d.id }, here, floors), displayId: d.id };
  }

  /** Apply a validated pets:* action (popover, Den, tray). */
  petsAction(a: PetsAction): PetsResult {
    const s = this.deps.store.get();
    const r = applyPetsAction(s, a, Date.now(), Math.random, (id) => getSpecies(id)?.defaultName ?? '');
    if (r.ok) this.deps.store.update({ pets: r.settings.pets, petsAway: r.settings.petsAway, petId: r.settings.petId, petPosition: r.settings.petPosition, petColors: r.settings.petColors, petNames: r.settings.petNames });
    return r;
  }

  /** "Make one like my pet" (src/main/my-pet.ts): add / swap / reuse and dress in one write, the same keys as petsAction. */
  adopt(req: AdoptRequest): AdoptResult {
    const s = this.deps.store.get();
    const r = adoptPet(s, req, Date.now(), Math.random, (id) => getSpecies(id)?.defaultName ?? '');
    if (r.ok) this.deps.store.update({ pets: r.settings.pets, petsAway: r.settings.petsAway, petId: r.settings.petId, petPosition: r.settings.petPosition, petColors: r.settings.petColors, petNames: r.settings.petNames });
    return r;
  }

  savePosition(id: string, pos: { x: number; y: number; displayId: number }): void {
    const s = this.deps.store.get();
    const i = s.pets.findIndex((p) => p.id === id);
    if (i < 0) return;
    const cur = s.pets[i].position;
    if (cur && cur.x === pos.x && cur.y === pos.y && cur.displayId === pos.displayId) return;
    const pets = s.pets.map((p) => (p.id === id ? { ...p, position: pos } : p));
    this.deps.store.update(i === 0 ? { pets, petPosition: pos } : { pets });
  }

  private restore(): void {
    const h = this.deps.bstore.household();
    const now = Date.now();
    const b = h?.budget as Partial<BudgetState> | null | undefined;
    if (b && b.tokens && typeof b.updatedAt === 'number') this.budget = refill({ ...defaultBudget(now), ...b, updatedAt: Math.min(b.updatedAt, now) } as BudgetState, now);
    // behaviour-state.json is untrusted and older files lack newer fields: repair every pair row
    if (h?.director && typeof h.director === 'object') this.director = sanitizeDirectorMemory(h.director, now);
  }

  private persist(now: number): void {
    this.deps.bstore.saveHousehold({ budget: this.budget, director: this.director }, now);
  }

  stop(): void {
    if (this.visit) this.removeGuest(this.visit.guestId);
    for (const t of [...this.shyReturnTimers, ...this.banterTimers]) clearTimeout(t);
    for (const pc of this.comps.values()) pc.stop();
    this.persist(Date.now());
  }

  // ---------------------------------------------------------------- per-pet queries from controllers

  /** A joint behaviour, a game or a queued household script owns this pet. */
  holds(id: string): boolean {
    if (this.run?.run.pets.includes(id)) return true;
    if (this.game && this.game.petId === id) return true;
    const q = this.queues.get(id);
    return !!q && q.steps.length > 0;
  }

  /** The lead's cursor sample (one for the household). */
  cursor(): { x: number; y: number } | null {
    return this.lead?.cursorSample() ?? null;
  }

  /** Draw order: the front pet gets z 2. */
  zIndexOf(id: string): number {
    if (this.comps.size === 0) return 0;
    const front = this.run ? Object.entries(this.run.run.roles).filter(([, r]) => /chaser|leader|front|it/.test(r)).map(([p]) => p) : [];
    const order = zRank({ pets: [this.leadId, ...this.comps.keys()], dragged: this.dragged, pointer: null, front, lastInteraction: this.lastTouched });
    return order[0] === id ? 2 : 1;
  }

  /** May an unprompted bubble start now? One unprompted bubble household-wide (SPEC §2.5). */
  mayBubble(now: number): boolean {
    return canShowUnprompted(this.bubbles, now);
  }

  noteBubble(id: string, text: string, now: number): void {
    this.bubbles = showUnprompted(this.bubbles, id, Math.max(2500, 60 * text.length), now);
  }

  /** The voice lane: ms to wait before playing, or null = dropped. */
  voice(id: string, kind: VoiceKind, priority: VoicePriority, clip: string): number | null {
    const now = Date.now();
    this.lane = tidyLane(this.lane, now);
    const g = requestVoice(this.lane, { petId: id, kind, priority, clip, durMs: kind === 'vocal' ? 900 : 400 }, now);
    this.lane = g.state;
    if (g.preempted && g.preempted !== id) {
      const cut = this.pet(g.preempted);
      cut?.stopVoice();
    }
    if (g.play) this.afterVoice(id, kind, clip, now, g.delayMs);
    return g.play ? g.delayMs : null;
  }

  /** Play together, call and answer: another pet may answer this call, and an alarm thump makes the others look up. */
  private afterVoice(id: string, kind: VoiceKind, sound: string, now: number, delayMs: number): void {
    const caller = this.pet(id);
    const others = this.all().filter((p) => p.petId !== id);
    if (!caller || others.length === 0) return;
    if (startles(sound)) {
      for (const p of others) setTimeout(() => p.lookUp(), delayMs + 250 + Math.round(Math.random() * 300));
      return;
    }
    const listeners = others.map((p) => ({ id: p.petId, species: p.species(), lastAnswerAt: this.answeredAt.get(p.petId) ?? 0 }));
    const a = pickAnswer({ id, species: caller.species() }, sound, kind === 'vocal', listeners, this.houseAnsweredAt, now, Math.random);
    if (!a) return;
    if (this.pet(a.id)?.answerCall(a.sfx, delayMs + a.delayMs)) {
      this.answeredAt.set(a.id, now);
      this.houseAnsweredAt = now;
    }
  }

  releaseLoop(id: string): void {
    this.lane = laneReleaseLoop(this.lane, id);
  }

  // ---------------------------------------------------------------- the world

  private floors(): Record<number, Floor> {
    const ds = this.deps.overlays.displays();
    const out: Record<number, Floor> = {};
    for (const d of ds) {
      const w = d.workArea;
      const touches = (o: (typeof ds)[number], side: 'left' | 'right') => {
        const b = o.bounds;
        const vert = Math.min(b.y + b.height, d.bounds.y + d.bounds.height) - Math.max(b.y, d.bounds.y) > 0;
        return vert && (side === 'left' ? Math.abs(b.x + b.width - d.bounds.x) < 2 : Math.abs(d.bounds.x + d.bounds.width - b.x) < 2);
      };
      out[d.id] = {
        left: w.x,
        right: w.x + w.width,
        y: w.y + w.height,
        sharedLeft: ds.some((o) => o.id !== d.id && touches(o, 'left')),
        sharedRight: ds.some((o) => o.id !== d.id && touches(o, 'right')),
      };
    }
    return out;
  }

  private worldPet(pc: PetController, now: number): WorldPet {
    const st = pc.stateView();
    const { width, height } = pc.dims();
    const sp: SpeciesDef | undefined = getSpecies(pc.species());
    return {
      id: pc.petId,
      species: pc.species(),
      name: pc.petName(),
      x: st.x,
      y: st.y,
      width,
      height,
      displayId: st.displayId,
      facing: st.facing,
      asleep: st.mode === 'sleep',
      available: pc.available(now) && !this.holds(pc.petId) && !pc.isShy(),
      needs: { ...pc.needsView() },
      personality: sp ? pc.personality(sp) : DEFAULT_PERSONALITY,
      mood: pc.mood(),
    };
  }

  private world(now: number): World {
    return { now, pets: this.all().map((pc) => this.worldPet(pc, now)), floors: this.floors() };
  }

  private gates(now: number): Gates {
    const s = this.deps.store.get();
    return { dnd: this.lead.dnd(now), quietHours: this.lead.quietHours(now), activity: this.activity.activity, sounds: s.sounds, speechBubbles: s.speechBubbles, invitesEnabled: true };
  }

  private interruptCtx(now: number): InterruptCtx {
    const s = this.deps.store.get();
    return {
      now,
      dnd: this.lead.dnd(now),
      quietHours: this.lead.quietHours(now),
      silentUntil: this.budget.silentUntil,
      shy: this.lead.isShy(),
      // streamer mode: the mic is on for the whole stream, which is not a meeting
      meeting: this.lead.isRecording() && !s.streamerMode,
      fullscreen: this.fullscreen,
      activity: this.activity.activity,
      paused: s.paused,
    };
  }

  /** The interrupt gates (full screen, meeting, quiet…) for a controller's temperament checks. */
  interruptState(now: number): InterruptCtx {
    return this.interruptCtx(now);
  }

  /**
   * Another pet is doing a big move (a flight, zoomies) or a moving joint behaviour runs: no second big move now, so
   * two pets never sweep the screen at once.
   */
  otherBigMove(id: string): boolean {
    if (this.run && jointDef(this.run.run.defId)?.tier === 'motion') return true;
    return this.all().some((pc) => pc.petId !== id && pc.bigMoveActive());
  }

  /** A fullscreen app is frontmost (the attention gates are closed). */
  isFullscreen(): boolean {
    return this.fullscreen;
  }

  /** The fullscreen detector's verdict (src/main/fullscreen.ts) feeds the attention gates. */
  setFullscreen(on: boolean): void {
    if (this.fullscreen === on) return;
    this.fullscreen = on;
    if (on) this.visitEvent({ type: 'interrupt' }, Date.now());
    if (on) this.interruptAll(false);
  }

  private directorCtx(now: number): DirectorCtx {
    const s = this.deps.store.get();
    return {
      now,
      social: s.social,
      reducedMotion: this.lead.reducedMotion(),
      travelAllowed: s.walkAround && !s.paused && !this.lead.dnd(now),
      activity: this.activity.activity,
      budget: this.budget,
      gates: this.gates(now),
      blocked: this.run !== null || this.game !== null || ladderBlocksJoints(this.ladder),
      fullscreen: this.fullscreen,
      meeting: this.lead.isRecording() && !s.streamerMode,
    };
  }

  // ---------------------------------------------------------------- the social director

  /** A pet is at a decision point with a solo pick: maybe a joint behaviour instead (SPEC §3.3). True = taken. */
  offerJoint(id: string, soloId: string, score: number, now: number): boolean {
    if (this.comps.size === 0 || this.deps.demo || this.visit) return false; // a visit drives its own joints
    const ctx = this.directorCtx(now);
    if (ctx.blocked || !ctx.social.enabled) return false;
    const world = this.world(now);
    const me = world.pets.find((p) => p.id === id);
    if (!me) return false;
    me.available = true; // it is at its decision point right now
    // two pets that have never met greet first (the introduction, no token), before any other joint behaviour
    const intro = introductionDue(world, this.director, { blocked: false, social: ctx.social, now });
    if (intro) return intro.pets.includes(id) ? this.startRun(intro, world, now) : false;
    const d = decide(id, [{ id: soloId, score }], world, this.director, ctx, Math.random);
    this.director = recordPick(this.director, id, d.kind === 'joint');
    if (d.kind !== 'joint') return false;
    return this.startRun(d.joint, world, now);
  }

  /** `free`: you started it (a throw at another pet): no interruption-budget token, like Play together's ask. */
  private startRun(c: JointCandidate, world: World, now: number, free = false): boolean {
    if (this.guests.size && !this.visitRun && c.pets.some((id) => this.guests.has(id))) return false; // only the visit pairs with a guest
    const def = jointDef(c.defId);
    if (!def) return false;
    if (!free && !canStartJoint(this.budget, def, this.gates(now), now, !!c.introduction)) return false;
    const r = startJoint(c, world, now, Math.random, { reducedMotion: this.lead.reducedMotion() });
    if (!r.run) return false;
    if (!free) this.budget = spendForJoint(this.budget, def, now, !!c.introduction);
    this.director = recordJointStart(this.director, c, world, now);
    this.run = { run: r.run, cand: c };
    for (const id of c.pets) this.queues.delete(id);
    this.applyJoint(r, world, now);
    if (def.tier !== 'rest') this.spectate(c, world);
    this.kickAll();
    return true;
  }

  /**
   * The pets not in the run (a third or fourth pet) watch it: they turn to the action and cheer at the resolution.
   * Only awake, free pets near the action on its display.
   */
  private spectate(c: JointCandidate, world: World): void {
    const first = world.pets.find((p) => p.id === c.pets[0]);
    if (!first) return;
    this.spectators = world.pets.filter((p) => !c.pets.includes(p.id) && p.displayId === first.displayId && !p.asleep && p.available && distanceWidths(p, first) <= 10).map((p) => p.id);
    const players = world.pets.filter((p) => c.pets.includes(p.id));
    for (const id of this.spectators) {
      const pc = this.pet(id);
      const me = world.pets.find((p) => p.id === id);
      if (!pc || !me) continue;
      const steps: Step[] = [];
      // standing where the game will happen: back off to a ringside spot first (a box and a half clear)
      if (players.some((p) => distanceWidths(p, me) < 1.6)) {
        const x = keepApart(me.x, me, players, world.floors, 1.5);
        if (Math.abs(x - me.x) > 4) steps.push({ type: 'goTo', x, run: false });
      }
      steps.push({ type: 'call', fn: () => pc.face(first.x >= pc.stateView().x ? 1 : -1) }, { type: 'anim', anim: this.animFor(pc, 'stare'), holdMs: 1200 });
      this.enqueue(id, steps, true);
    }
  }

  private cheer(): void {
    const ids = this.spectators;
    this.spectators = [];
    ids.forEach((id, i) => {
      const pc = this.pet(id);
      if (!pc || pc.stateView().mode === 'sleep') return;
      this.enqueue(id, [{ type: 'anim', anim: this.animFor(pc, i % 2 ? 'hop' : 'happy'), holdMs: 700 }], false);
      if (i === 0) pc.jointVoice('excited');
    });
  }

  private stepRun(now: number): void {
    if (!this.run) return;
    const world = this.world(now);
    if (this.run.run.pets.some((id) => !world.pets.find((p) => p.id === id))) {
      this.run = null;
      return;
    }
    const r = stepJoint(this.run.run, world, now, Math.random);
    this.applyJoint(r, world, now);
  }

  /** The tick the run needs: the fast rate while its ball is in the air. */
  private runTickMs(): number {
    const b = runBall(this.run?.run ?? null);
    return b && !b.resting && !b.carriedBy ? BALL_TICK_MS : SCRIPT_TICK_MS;
  }

  private applyJoint(r: StepResult, world: World, now: number): void {
    const cur = this.run;
    for (const a of r.actions) this.jointAction(a, world);
    if (r.banter && cur) {
      this.banter(cur.run, now);
      this.cheer();
    }
    if (r.run && cur) this.run = { run: r.run, cand: cur.cand };
    if (r.end && cur) {
      this.director = recordJointEnd(this.director, cur.cand, world, now, r.end);
      this.run = null;
      this.cheer();
      this.spreadAfter(cur.cand.pets, world);
      this.persist(now);
    }
  }

  private jointAction(o: PetActionOut, world: World): void {
    const pc = this.pet(o.petId);
    if (!pc) return;
    const a: JointAction = o.action;
    // in order, per pet: a walk first, then the anims behind it (an anim right away would cancel the walk)
    switch (a.type) {
      case 'goTo':
        this.enqueue(o.petId, [{ type: 'goTo', x: clampToFloor(a.x, world.pets.find((p) => p.id === o.petId)!, world.floors), run: a.speed === 'run' }], true);
        break;
      case 'face': {
        const other = world.pets.find((p) => p.id === a.toward);
        if (other) this.enqueue(o.petId, [{ type: 'call', fn: () => pc.face(other.x >= pc.stateView().x ? 1 : -1) }], false);
        break;
      }
      case 'anim':
        this.enqueue(o.petId, [{ type: 'anim', anim: this.animFor(pc, a.anim), holdMs: a.holdMs }], false);
        break;
      case 'fx':
        this.enqueue(o.petId, [{ type: 'call', fn: () => pc.effect(a.trick) }], false);
        break;
      case 'fly':
        this.enqueue(o.petId, [{ type: 'fly', path: a.path, anim: a.anim, calm: a.calm }], false);
        break;
      case 'voice':
        // at the beat, in the pet's own voice (through the voice lane, so two never talk over each other)
        pc.jointVoice(a.cue);
        break;
      case 'mimic':
        if (a.sfx) pc.mimicSfx(a.sfx);
        else pc.mimicVoice(a.species);
        break;
      case 'sfx':
        pc.jointSfx(a.id);
        break;
      case 'nap':
        this.enqueue(o.petId, [{ type: 'call', fn: () => pc.nap() }], false);
        break;
      case 'release':
        break;
      default:
        // lookAt, sync, suppress, squash, gaitStyle: rig flavour the overlay does not draw yet (Phase 2+)
        break;
    }
  }

  /** After a run: pets left overlapping (a scuffle ends nose to nose) step aside, after their last beat. */
  private spreadAfter(ids: readonly string[], world: World): void {
    // the run's pets first, then anyone watching who ended up in the way
    const rest = world.pets.map((p) => p.id).filter((id) => !ids.includes(id));
    const moves = spreadApart([...ids, ...rest], world.pets, world.floors, this.dragged ? [this.dragged] : []);
    for (const [id, x] of Object.entries(moves)) this.enqueue(id, [{ type: 'goTo', x, run: false }], false);
  }

  /** A pet interrupted (dragged, tapped mid-run): the run ends gracefully for everyone. */
  private endRunFor(id: string, graceful = true): void {
    if (!this.run || !this.run.run.pets.includes(id)) return;
    const now = Date.now();
    const world = this.world(now);
    if (!world.pets.find((p) => p.id === id)) {
      this.run = null;
      return;
    }
    const r = interruptJoint(this.run.run, id, world, graceful);
    this.applyJoint(r, world, now);
    this.run = null;
    this.spectators = [];
  }

  /** Pair banter at the run's natural pause: one bubble token for the whole exchange (SPEC §4). */
  private banter(run: JointRun, now: number): void {
    const [a, b] = run.pets.map((id) => this.pet(id));
    if (!a || !b) return;
    const def = jointDef(run.defId);
    const ctxMap: Record<string, BanterContext> = { greet: 'greet', play: 'play', contest: 'contest', mimic: 'mimic', rest: 'rest', contact: 'idle' };
    this.banterPair(a, b, ctxMap[def?.category ?? 'contact'] ?? 'idle', run.special, now);
  }

  private banterPair(a: PetController, b: PetController, context: BanterContext, special: string | null, now: number): void {
    const s = this.deps.store.get();
    if (!s.speechBubbles || !s.social.banter) return;
    const tok = tryBanterToken(this.budget, this.gates(now), now);
    if (!tok.ok) return;
    const key = pairSpecies(a.species(), b.species());
    const file = PAIR_LINES[key];
    const mem = this.banterMem[key] ?? { recent: [], use: {} };
    const ex = pickExchange(file, { context, special }, mem.recent, mem.use, Math.random);
    if (!ex || !file) return;
    this.budget = tok.budget;
    this.banterMem[key] = markExchangeUsed(mem.recent, mem.use, ex.id, now);
    const turns = fillExchange(ex, file, { id: a.petId, species: a.species(), name: a.petName() }, { id: b.petId, species: b.species(), name: b.petName() });
    let at = 0;
    for (const t of turns) {
      const speaker = this.pet(t.petId);
      const timer = setTimeout(() => {
        if (!speaker || speaker.isShy() || this.lead.dnd()) return;
        speaker.speak(t.text, undefined, t.emoji);
      }, at);
      this.banterTimers.push(timer);
      at += turnMs(t.text);
    }
    this.banterTimers = this.banterTimers.slice(-12);
  }

  /** "Play together" (popover, tray, Den, voice). */
  playTogether(focusId = this.leadId): void {
    const now = Date.now();
    const world = this.world(now);
    if (world.pets.length < 2) return;
    const ctx = { ...this.directorCtx(now), blocked: false, quietHours: this.lead.quietHours(now) };
    if (this.run) this.endRunFor(this.run.run.pets[0]);
    const r = planPlayTogether(focusId, world, this.director, ctx, Math.random);
    const focus = this.pet(focusId) ?? this.lead;
    if (r.kind === 'quiet') {
      focus.speak('Shh. Quiet hours. Tomorrow.', undefined);
      return;
    }
    if (r.kind === 'apart') {
      focus.hold('happy', 1200);
      this.playLine(focus, 'playApart', true);
      return;
    }
    if (r.kind !== 'joint') {
      for (const pc of this.all()) pc.hold('happy', 1200);
      return;
    }
    for (const id of r.wake) this.pet(id)?.wake();
    const w2 = this.world(now);
    for (const p of w2.pets) p.available = true;
    this.startRun(r.joint, w2, now);
  }

  /** "Feed everyone": each pet's favourite, 250 ms apart (feed-plan.ts). */
  feedAll(): void {
    this.feedingAllUntil = Date.now() + 3000;
    const world = this.world(Date.now());
    for (const d of feedAll(world.pets)) {
      const pc = this.pet(d.petId);
      if (!pc) continue;
      setTimeout(() => pc.feed(d.food), d.delayMs);
    }
  }

  // ---------------------------------------------------------------- play together with you (combos)

  /** May the others react to something you did with one pet right now (a look over, a wiggle in)? */
  private combosAllowed(now: number): boolean {
    const s = this.deps.store.get();
    return this.comps.size > 0 && !this.deps.demo && !this.visit && !s.paused && s.social.enabled && !this.lead.isShy() && !this.fullscreen && !this.lead.dnd(now);
  }

  /** Free pets on `of`'s display within `widths` boxes of it, nearest first (never the sleeping, held or busy). */
  private nearbyFree(of: WorldPet, world: World, widths: number, except: readonly string[] = []): WorldPet[] {
    return world.pets
      .filter((p) => p.id !== of.id && !except.includes(p.id) && p.displayId === of.displayId && !p.asleep && p.available && !this.guests.has(p.id) && distanceWidths(p, of) <= widths)
      .sort((a, b) => distanceWidths(a, of) - distanceWidths(b, of));
  }

  /** Others turn to look at `at` (a throw landing, a new pet): stare, then a reaction. One of them makes a sound. */
  private lookOver(watchers: readonly WorldPet[], at: WorldPet, then: string, cue: 'boop' | 'hello' | 'excited'): void {
    watchers.forEach((w, i) => {
      const pc = this.pet(w.id);
      if (!pc) return;
      this.enqueue(w.id, [{ type: 'call', fn: () => pc.face(at.x >= pc.stateView().x ? 1 : -1) }, { type: 'anim', anim: this.animFor(pc, 'stare'), holdMs: 800 }, { type: 'anim', anim: this.animFor(pc, then), holdMs: 700 }], true);
      if (i === 0) pc.jointVoice(cue);
    });
  }

  /**
   * You threw a pet and it landed. Pets nearby look over; one it landed right next to (2.5 boxes) may take it as an
   * invitation: a play game for that pair starts at once (tag, a scuffle, a pounce, the ball game). At most one such
   * game every throwHitCooldownMs, and cooldowns and gates still apply.
   */
  onThrowLanded(id: string, now: number): void {
    if (!this.combosAllowed(now)) return;
    const world = this.world(now);
    const me = world.pets.find((p) => p.id === id);
    if (!me) return;
    const near = this.nearbyFree(me, world, 6);
    if (near.length === 0) return;
    const first = near[0];
    if (!this.run && !this.game && distanceWidths(first, me) <= 2.5 && now - this.lastThrowGameAt >= SOCIAL.limits.throwHitCooldownMs) {
      const c = pairGame(first.id, id, world, this.director, { ...this.directorCtx(now), blocked: false }, Math.random);
      if (c) {
        for (const p of world.pets) if (p.id === id || p.id === first.id) p.available = true;
        if (this.startRun(c, world, now, true)) {
          this.lastThrowGameAt = now;
          this.lookOver(near.slice(1), me, 'happy', 'excited');
          return;
        }
      }
    }
    this.lookOver(near, me, 'happy', 'boop');
  }

  /**
   * You fed one pet: the others smell it and come over (up to three, from within 10 boxes), sit beside it and look
   * hopeful. One that likes the food and gets on with the eater is given a bite (a chomp, hearts both ways, and their
   * friendship grows); the rest sit politely. "Feed everyone" skips this: everyone has their own.
   */
  onFed(id: string, food: string, now: number): void {
    if (now < this.feedingAllUntil || !this.combosAllowed(now) || this.run?.run.pets.includes(id)) return;
    const world = this.world(now);
    const fed = world.pets.find((p) => p.id === id);
    if (!fed) return;
    const come = this.nearbyFree(fed, world, 10).slice(0, 3);
    const reach: Record<number, number> = { [-1]: fed.x - fed.width / 2, [1]: fed.x + fed.width / 2 };
    come.forEach((o, i) => {
      const pc = this.pet(o.id);
      if (!pc) return;
      let side = o.x < fed.x ? -1 : 1;
      const f = world.floors[o.displayId];
      const want = (sd: number) => reach[sd] + sd * (o.width / 2 + 0.3 * o.width);
      if (f && (want(side) - o.width / 2 < f.left || want(side) + o.width / 2 > f.right)) side = -side;
      const x = clampToFloor(want(side), o, world.floors);
      reach[side] = x + side * (o.width / 2);
      const likes = foodReaction(o.species, food);
      const pal = friendliness(pairMemory(this.director, fed, o, now).rel);
      const shares = (likes === 'fav' || likes === 'ok') && (pal >= 0.35 || Math.random() < 0.5);
      const steps: Step[] = [
        { type: 'goTo', x, run: temperOf(o.species).chaser >= 1.2 },
        { type: 'call', fn: () => pc.face(fed.x >= pc.stateView().x ? 1 : -1) },
        { type: 'anim', anim: this.animFor(pc, 'stare'), holdMs: 2200 },
      ];
      if (i === 0) steps.splice(1, 0, { type: 'call', fn: () => pc.jointVoice('call') });
      if (shares) {
        steps.push(
          { type: 'anim', anim: this.animFor(pc, 'chomp'), holdMs: 900 },
          {
            type: 'call',
            fn: () => {
              pc.effect('hearts');
              this.pet(id)?.effect('hearts');
              pc.jointVoice('content');
              const w2 = this.world(Date.now());
              const a = w2.pets.find((p) => p.id === id);
              const b = w2.pets.find((p) => p.id === o.id);
              if (a && b) this.director = recordMoment(this.director, a, b, Date.now(), 0.02);
            },
          },
        );
      } else steps.push({ type: 'anim', anim: this.animFor(pc, 'sit'), holdMs: 900 });
      this.enqueue(o.id, steps, true);
    });
  }

  /**
   * The ball pulls everyone in: when you throw the fetch ball (or a fetch game starts), the other awake pets on that
   * display come over too, the keen chasers at a run, and watch it, delighted. At most once every 20 s.
   */
  private ballPull(toyX: number, displayId: number, playerId: string, now: number): void {
    if (!this.combosAllowed(now) || now - this.lastBallPullAt < BALL_PULL_GAP_MS || this.run) return;
    const world = this.world(now);
    const player = world.pets.find((p) => p.id === playerId);
    if (!player || player.displayId !== displayId) return;
    const come = this.nearbyFree(player, world, 14, [playerId]);
    if (come.length === 0) return;
    this.lastBallPullAt = now;
    const others = world.pets.filter((p) => p.id !== playerId);
    come.forEach((o, i) => {
      const pc = this.pet(o.id);
      if (!pc) return;
      const side = o.x < toyX ? -1 : 1;
      const x = keepApart(toyX + side * (o.width * (1.4 + i)), o, [player, ...others.filter((p) => p.id !== o.id)], world.floors, 0.25);
      const keen = temperOf(o.species).chaser >= 1.2;
      this.enqueue(o.id, [{ type: 'goTo', x, run: keen }, { type: 'call', fn: () => pc.face(toyX >= pc.stateView().x ? 1 : -1) }, { type: 'anim', anim: this.animFor(pc, 'stare'), holdMs: 1500 }, { type: 'anim', anim: this.animFor(pc, keen ? 'hop' : 'happy'), holdMs: 700 }], true);
      if (i === 0) pc.jointVoice('excited');
    });
  }

  /**
   * Jealousy (social.json userTriggered.jealousy): you have been petting one pet for 4 s; another, awake and free
   * within 7 boxes, may trot over and wiggle in on the cursor side, leaning in; the petted one shuffles over a little
   * with a small shrug, and your hand now pets both. Never a push, never a sulk. 60 % chance, at most 3 an hour, 10 min
   * per jealous pet; off with the jealousy setting.
   */
  /** On a petting touch and on the 2 s director tick: 4 s into a petting session, roll for jealousy once. */
  private checkJealous(now: number): void {
    const p = this.petting;
    if (!p || p.rolled) return;
    const live = now - p.last <= (p.rub ? PETTING_STALE_MS : PAT_GAP_MS);
    if (!live) {
      this.petting = null;
      return;
    }
    if (now - p.since < JEALOUS_AFTER_MS) return;
    p.rolled = true;
    this.maybeJealous(p.id, now);
  }

  private maybeJealous(id: string, now: number): void {
    const s = this.deps.store.get();
    const J = SOCIAL.userTriggered.jealousy;
    if (!s.social.jealousy || !this.combosAllowed(now) || this.run || this.game) return;
    this.jealousTimes = this.jealousTimes.filter((t) => now - t < 3_600_000);
    if (this.jealousTimes.length >= (J.maxPerHour ?? 3) || Math.random() >= (J.chance ?? 0.6)) return;
    const world = this.world(now);
    const a = world.pets.find((p) => p.id === id);
    if (!a || a.asleep) return;
    const cands = this.nearbyFree(a, world, 7).filter((b) => now - (this.jealousAt[b.id] ?? 0) >= (J.cooldownMsPerPet ?? 600_000));
    // the closest friend is the most put out
    cands.sort((x, y) => friendliness(pairMemory(this.director, a, y, now).rel) - friendliness(pairMemory(this.director, a, x, now).rel));
    const b = cands[0];
    const pb = b && this.pet(b.id);
    const pa = this.pet(id);
    if (!b || !pb || !pa) return;
    this.jealousAt[b.id] = now;
    this.jealousTimes.push(now);
    const c = this.cursor();
    const side = c && c.x < a.x ? -1 : 1;
    const rm = this.lead.reducedMotion();
    const steps: Step[] = [];
    if (!rm) steps.push({ type: 'goTo', x: clampToFloor(a.x + side * (a.width / 2 + b.width / 2 + 2), b, world.floors), run: false });
    steps.push({ type: 'call', fn: () => pb.face(a.x >= pb.stateView().x ? 1 : -1) }, { type: 'call', fn: () => pb.jointVoice('call') }, { type: 'anim', anim: this.animFor(pb, 'reach'), holdMs: 1400 });
    this.enqueue(b.id, steps, true);
    // the petted pet shuffles over a little to make room (they end up shoulder to shoulder), with a small shrug
    if (!rm) this.enqueue(id, [{ type: 'goTo', x: clampToFloor(a.x - side * 24, a, world.floors), run: false }, { type: 'anim', anim: this.animFor(pa, 'shrug'), holdMs: 600 }], true);
    this.director = recordMoment(this.director, a, b, now, 0.01);
    if (Math.random() < JEALOUS_LINE_CHANCE) this.banterPair(pa, pb, 'jealous', null, now);
  }

  // ---------------------------------------------------------------- touches

  /**
   * Every gesture on a pet reaches the household first. Returns true when the household consumed it (a hiding pet
   * found). A touch answers the attention ladder, interrupts a joint behaviour or game the pet is in, and counts as
   * interaction for "the user has not touched any pet for a while".
   */
  onTouch(id: string, kind: string, now: number): boolean {
    if (kind === 'rubEnd' || kind === 'dragStart') this.petting = null;
    if (kind === 'rub' || kind === 'pet' || kind === 'headpat' || kind === 'bellyRub') {
      // a hover rub only reports when its intensity changes, so a rub lasts until rubEnd; strokes need PAT_GAP_MS
      const p = this.petting;
      const gap = kind === 'rub' && p?.rub ? PETTING_STALE_MS : PAT_GAP_MS;
      if (!p || p.id !== id || now - p.last > gap) this.petting = { id, since: now, last: now, rolled: false, rub: kind === 'rub' };
      else {
        p.last = now;
        p.rub ||= kind === 'rub';
      }
      this.checkJealous(now);
    }
    if (kind === 'press' || kind === 'rubEnd' || kind === 'longPressEnd' || kind === 'dragMove' || kind === 'chatOpen') return false;
    this.lastTouchAt = now;
    this.lastTouched[id] = now;
    if (kind === 'dragStart') this.dragged = id;
    if (kind === 'dragEnd') this.dragged = null;
    if (this.game?.kind === 'hide' && this.game.petId === id && (kind === 'tap' || kind === 'doubleTap')) {
      this.game = findHidden(this.game, now);
      return true;
    }
    const resp: ResponseKind | null = kind === 'tap' || kind === 'doubleTap' ? 'tap' : kind === 'rub' || kind === 'pet' || kind === 'headpat' || kind === 'bellyRub' ? 'pet' : kind === 'dragStart' ? 'drag' : null;
    if (resp) this.answerLadder(id, resp, now);
    if (kind === 'dragStart' || kind === 'squishStart' || kind === 'longPress') {
      this.endRunFor(id);
      if (this.game?.petId === id && this.game.kind !== 'tug') this.endGame({ reason: 'interrupted', effects: {}, line: null });
      this.queues.delete(id);
    }
    return false;
  }

  private answerLadder(id: string, kind: ResponseKind, now: number): void {
    if (this.ladder.phase === 'idle' || this.ladder.phase === 'cooldown') return;
    const s = this.deps.store.get();
    const r = respondLadder(this.ladder, id, kind, s.attention, this.vnow(now));
    this.ladder = r.state;
    for (const e of r.effects) this.ladderEffect(e);
  }

  // ---------------------------------------------------------------- the tick (on the lead's)

  /** One household step. Returns the tick the household needs next (null: whatever the lead wants). */
  tick(now: number): number | null {
    const dtMs = Math.min(250, now - this.lastTickAt);
    this.lastTickAt = now;
    this.budget = refill(this.budget, now);
    const s = this.deps.store.get();
    if (this.visit && (s.paused || this.lead.isShy() || this.fullscreen)) this.visitEvent({ type: 'interrupt' }, now);
    if (s.paused || this.lead.isShy()) return null;
    let want: number | null = null;
    if (this.visit) {
      this.stepVisitTick(now);
      want = SCRIPT_TICK_MS;
    }

    // the social director: the first meeting greet, then whatever the pets' own decision points offer
    if (this.comps.size > 0 && !this.deps.demo && !this.visit && now - this.directorCheckAt > 2000) {
      this.directorCheckAt = now;
      this.welcomeNew(now);
      this.unstick(now);
      this.checkJealous(now);
      if (!this.run && s.social.enabled) {
        const world = this.world(now);
        const intro = introductionDue(world, this.director, { blocked: this.directorCtx(now).blocked, social: s.social, now });
        if (intro) this.startRun(intro, world, now);
      }
      // dev only: PERCH_DEBUG_JOINT=<id>[,<id>…] starts those joint behaviours in turn, ~every 20 s (pair play proofs)
      const dbg = process.env.PERCH_DEBUG_JOINT;
      if (dbg && !app.isPackaged && !this.run && now - this.debugJointAt > 20_000) {
        const ids = dbg.split(',').filter(Boolean);
        const [id, n] = (ids[this.debugJointN % ids.length] ?? '').split(':');
        if (id && this.all().every((pc) => !pc.busy() && pc.stateView().mode !== 'sleep') && this.debugJoint(id, { pets: n ? Number(n) : 2 })) {
          this.debugJointAt = now;
          this.debugJointN++;
        }
      }
    }
    if (this.run) {
      this.stepRun(now);
      want = this.runTickMs();
    }

    // attention ladder (one seeker at a time) and break offers
    // the ladder and break timers are minutes long: one step a second is plenty (no extra work per 4 Hz tick)
    if ((!this.deps.demo || FAST_ATTENTION || this.debugOpenUntil > now) && now - this.attentionAt >= 1000) {
      this.attentionAt = now;
      this.stepAttention(now);
      this.stepBreaks(now);
    }
    if (now - this.fsPolledAt >= 5000) {
      this.fsPolledAt = now;
      this.pollFullscreen?.();
    }

    // games
    if (this.game) {
      this.stepGame(now, dtMs);
      want = Math.min(want ?? FAST_MS, this.gameTickMs());
    }

    // queued script steps
    if (this.pumpQueues(now)) want = Math.min(want ?? SCRIPT_TICK_MS, SCRIPT_TICK_MS);
    // a note errand whose script was cut short (the pet was grabbed, another script replaced it): put the note down now
    if (this.noteErrand && !this.queues.has(this.noteErrand.petId)) this.noteErrand.dropped();
    if (this.visit) want = Math.min(want ?? SCRIPT_TICK_MS, SCRIPT_TICK_MS);
    this.publishPlay();
    if (now % 60_000 < 260) this.persist(now);
    return want;
  }

  /**
   * No pets stuck overlapping: every 2 s (the director check, no timer of its own) a pet standing or sitting on top of
   * another (a spawn, a landing, a walk that ended there) steps aside to the nearest free spot. Pets in a joint
   * behaviour, a game, a script, held or asleep never move; an awake pet steps off a sleeping one.
   */
  private unstick(now: number): void {
    const world = this.world(now);
    const loose = world.pets.filter((p) => {
      const pc = this.pet(p.id);
      const m = pc?.stateView().mode;
      return !!pc && !p.asleep && !this.holds(p.id) && this.dragged !== p.id && (m === 'idle' || m === 'sit');
    });
    if (loose.length === 0) return;
    const ids = loose.map((p) => p.id);
    const fixed = world.pets.filter((p) => !ids.includes(p.id)).map((p) => p.id);
    const moves = spreadApart(ids, world.pets, world.floors, fixed);
    for (const [id, x] of Object.entries(moves)) this.enqueue(id, [{ type: 'goTo', x, run: false }], true);
  }

  /** A pet was just added: once it has walked in, the others look over at it and say hello (the greet follows). */
  private welcomeNew(now: number): void {
    if (this.welcomes.length === 0) return;
    const due = this.welcomes.filter((w) => now >= w.at);
    this.welcomes = this.welcomes.filter((w) => now < w.at && now - w.at < 60_000);
    if (!this.combosAllowed(now)) return;
    const world = this.world(now);
    for (const w of due) {
      const p = world.pets.find((x) => x.id === w.id);
      if (p) this.lookOver(this.nearbyFree(p, world, 20), p, 'happy', 'hello');
    }
  }

  /** The household clock for the attention and refresh timers (60× in PERCH_ATTENTION_FAST mode). */
  private vnow(now: number): number {
    return TIME_SCALE === 1 ? now : this.t0 + (now - this.t0) * TIME_SCALE;
  }

  private stepAttention(now: number): void {
    const s = this.deps.store.get();
    const v = this.vnow(now);
    const world = this.world(now);
    const pets: SeekerPet[] = world.pets.filter((p) => !this.guests.has(p.id)).map((p) => ({ id: p.id, species: p.species, needs: p.needs, mood: p.mood, asleep: p.asleep, available: p.available, x: p.x, width: p.width, displayId: p.displayId, bias: seekerBias(p.species, s.temperament) }));
    const c = this.cursor();
    let cursor: { x: number; displayId: number } | null = null;
    if (c) {
      try {
        cursor = { x: c.x, displayId: screen.getDisplayNearestPoint(c).id };
      } catch {
        cursor = null;
      }
    }
    const open = this.debugOpenUntil > now;
    const ictx = { ...this.interruptCtx(now), now: v, ...(open ? { activity: 'present' as const, fullscreen: false, meeting: false } : {}) };
    const budget = FAST_ATTENTION || open ? { ...defaultBudget(v), updatedAt: v } : this.budget;
    const r = stepLadder(
      this.ladder,
      {
        now: v,
        level: s.attention,
        pets,
        sinceInteractionMs: (now - this.lastTouchAt) * TIME_SCALE,
        gatesOpen: hardGatesOpen(ictx),
        activity: ictx.activity,
        budget,
        budgetGates: this.gates(now),
        sounds: s.sounds,
        reducedMotion: this.lead.reducedMotion(),
        cursor,
        floors: world.floors,
      },
      Math.random,
    );
    this.ladder = r.state;
    if (!FAST_ATTENTION && !open) this.budget = r.budget;
    for (const e of r.effects) this.ladderEffect(e);
  }

  /** The user came back (the lead's activity poll): sleeping companions wake with the lead (not in quiet hours). */
  onUserReturn(now: number): void {
    if (this.lead.quietHours(now)) return;
    for (const pc of this.comps.values()) if (pc.stateView().mode === 'sleep') pc.wake();
  }

  /** Debug/CDP: offer a break now (gates and timers skipped). */
  debugRefreshOffer(): boolean {
    const now = Date.now();
    this.refresh = { ...this.refresh, sessionStart: this.vnow(now) - 24 * 3600_000, offer: null, retryAt: null, lastOffered: {} };
    const before = this.refresh;
    const r = stepRefresh(this.refresh, {
      now: this.vnow(now),
      idleSec: 30,
      enabled: true,
      intervalMin: 1,
      gatesOpen: true,
      activity: 'present',
      budget: { ...defaultBudget(now), updatedAt: now },
      budgetGates: { ...this.gates(now), activity: 'present', dnd: false, quietHours: false },
      petAsleep: false,
    });
    this.refresh = r.state;
    for (const ev of r.events) {
      if (ev.type !== 'offer') continue;
      const line = this.pickLine(this.lead, ev.line);
      this.lead.offer(line?.say ?? 'Break? Stretch with me for a bit.', line?.emoji, [
        { id: 'refresh:accept', label: ev.button },
        { id: 'refresh:decline', label: ev.declineButton },
      ]);
      return true;
    }
    void before;
    return false;
  }

  /** Debug/CDP: treat the attention gates as open (user present, no meeting) for `ms`. */
  debugOpenGates(ms: number): void {
    this.debugOpenUntil = Date.now() + Math.max(0, Math.min(600_000, ms));
  }

  private ladderEffect(e: LadderEffect): void {
    const pc = this.pet(e.petId);
    if (!pc) return;
    switch (e.type) {
      case 'step': {
        const steps: Step[] = [];
        if (e.targetX !== null) steps.push({ type: 'goTo', x: e.targetX, run: false });
        if (e.faceDir !== null) steps.push({ type: 'face', dir: e.faceDir });
        if (e.toy) steps.push({ type: 'call', fn: () => this.dropToy(pc) });
        if (e.anim !== 'walk' && e.holdMs > 0) steps.push({ type: 'anim', anim: this.animFor(pc, e.anim, e.fallback), holdMs: e.holdMs });
        if (e.then) steps.push({ type: 'anim', anim: this.animFor(pc, e.then), holdMs: 1200 });
        if (e.sound) steps.unshift({ type: 'call', fn: () => pc.callSound(e.sound!) });
        if (e.line) steps.splice(Math.min(1, steps.length), 0, { type: 'say', trigger: e.line });
        this.enqueue(pc.petId, steps, true);
        break;
      }
      case 'delighted': {
        this.queues.delete(pc.petId);
        pc.applyNeeds(e.effects);
        pc.hold(this.animFor(pc, e.anim), e.holdMs);
        if (e.hearts > 0) pc.effect('hearts');
        this.playLine(pc, e.line, true);
        if (e.startFetch) this.startGame('fetch', pc.petId);
        break;
      }
      case 'sulk':
        this.enqueue(pc.petId, [{ type: 'anim', anim: this.animFor(pc, e.anim), holdMs: e.holdMs }, ...(e.line ? [{ type: 'say' as const, trigger: e.line }] : [])], true);
        break;
      case 'forgive':
        this.enqueue(pc.petId, [{ type: 'anim', anim: this.animFor(pc, e.anim), holdMs: e.holdMs }, { type: 'say', trigger: e.line }], false);
        break;
      case 'end':
        if (this.looseToy && !this.game) this.looseToy = null;
        break;
    }
  }

  /** Step 5: the toy lands beside the pet, on its own display. */
  private dropToy(pc: PetController): void {
    const st = pc.stateView();
    const floor = this.floors()[st.displayId];
    if (!floor) return;
    this.looseToy = makeToy(toyKindFor(pc.species()), st.x + st.facing * pc.dims().width * 0.7, floor, st.displayId, Math.max(0.6, pc.dims().height / 80));
  }

  private stepBreaks(now: number): void {
    const s = this.deps.store.get();
    const v = this.vnow(now);
    let idleSec = 0;
    try {
      idleSec = this.lead.systemIdleSec();
    } catch {
      idleSec = 0;
    }
    const r = stepRefresh(this.refresh, {
      now: v,
      idleSec: idleSec * TIME_SCALE,
      enabled: effectiveBreakReminders(s),
      intervalMin: s.stretchIntervalMinutes,
      gatesOpen: mayInterrupt({ ...this.interruptCtx(now), now: v }),
      activity: this.activity.activity,
      budget: FAST_ATTENTION ? { ...defaultBudget(v), updatedAt: v } : this.budget,
      budgetGates: this.gates(now),
      petAsleep: this.lead.stateView().mode === 'sleep',
    });
    this.refresh = r.state;
    if (!FAST_ATTENTION) this.budget = r.budget;
    for (const ev of r.events) {
      if (ev.type !== 'offer') continue;
      const line = this.pickLine(this.lead, ev.line);
      const text = line?.say ?? 'Break? Stretch with me for a bit.';
      this.lead.offer(text, line?.emoji, [
        { id: 'refresh:accept', label: ev.button },
        { id: 'refresh:decline', label: ev.declineButton },
      ]);
    }
  }

  /** The user answered a break offer (one tap in the bubble). */
  onChoice(id: string): void {
    if (id !== 'refresh:accept' && id !== 'refresh:decline') return;
    const now = Date.now();
    const r = respondRefresh(this.refresh, id === 'refresh:accept' ? 'accept' : 'decline', this.vnow(now));
    this.refresh = r.state;
    const pc = this.lead;
    if (r.line) this.playLine(pc, r.line, true);
    if (!r.kind || id !== 'refresh:accept') return;
    pc.applyNeeds(ATTENTION.refresh.acceptEffects);
    const plan = refreshPlan(r.kind, pc.reducedMotion());
    if (plan.trick) pc.startTrick(plan.trick);
    else if (plan.anim) pc.hold(this.animFor(pc, plan.anim), plan.durationMs);
    if (plan.game === 'fetch') this.startGame('fetch', pc.petId);
  }

  // ---------------------------------------------------------------- games

  /** Start a game from the menus (Play section) or a refresh / ladder answer. */
  /**
   * "Deliver a note" (src/main/notes.ts): the pet walks to the edge of its screen, picks the note up, walks back and
   * drops it. False when it can't go (no such pet, paused, hiding): the note is then simply put down.
   */
  deliverNoteErrand(petId: string, plan: { edgeX: number; dropX: number }, hooks: { picked(): void; dropped(): void }): boolean {
    const pc = this.pet(petId);
    if (!pc || this.deps.store.get().paused || pc.isShy()) return false;
    const errand = {
      petId,
      dropped: () => {
        if (this.noteErrand === errand) this.noteErrand = null;
        hooks.dropped();
      },
    };
    const steps: Step[] = errandSteps(plan).map((e): Step => {
      if (e.type === 'goTo') return { type: 'goTo', x: e.x, run: false };
      if (e.type === 'anim') return { type: 'anim', anim: this.animFor(pc, e.anim), holdMs: e.holdMs };
      return { type: 'call', fn: e.type === 'picked' ? hooks.picked : errand.dropped };
    });
    this.noteErrand = errand;
    this.enqueue(petId, steps, true);
    return true;
  }

  /** The note in a pet's mouth during the errand (null: put away). */
  carryNote(v: { petId: string; color: string } | null): void {
    this.carriedNote = v;
    this.publishPlay();
  }

  startGame(kind: 'fetch' | 'laser' | 'tug' | 'hide', petId?: string): boolean {
    const now = Date.now();
    const pc = (petId && this.pet(petId)) || this.pickPlayer(kind);
    if (!pc) return false;
    const s = this.deps.store.get();
    if (s.paused || pc.isShy() || this.lead.quietHours(now)) return false;
    if (kind === 'laser' && !laserAllowed(pc.species())) return false;
    if (kind === 'tug' && !tugAllowed(pc.species())) return false;
    if (this.game) this.endGame({ reason: 'interrupted', effects: {}, line: null });
    this.endRunFor(pc.petId);
    if (pc.stateView().mode === 'sleep') pc.wake();
    this.queues.delete(pc.petId);
    const gp = this.gamePet(pc);
    const floor = this.floors()[gp.displayId];
    if (!floor) return false;
    switch (kind) {
      case 'fetch': {
        const toy = this.looseToy && this.looseToy.displayId === gp.displayId ? this.looseToy : undefined;
        const scale = Math.max(0.6, pc.dims().height / 80);
        this.game = startFetch(gp, floor, now, toy ?? makeToy(toyKindFor(pc.species()), gp.x + gp.facing * gp.width, floor, gp.displayId, scale));
        this.looseToy = null;
        this.ballPull(this.game.kind === 'fetch' ? this.game.toy.x : gp.x, gp.displayId, pc.petId, now);
        break;
      }
      case 'laser':
        this.game = startLaser(pc.petId, 'toggle', now, Math.random);
        break;
      case 'tug': {
        // a rope toy right in front of the dog; press and hold it to pull (the overlay sends 'grab')
        const scale = Math.max(0.6, pc.dims().height / 80);
        this.looseToy = makeToy('ball', gp.x + gp.facing * gp.width * 0.9, floor, gp.displayId, scale);
        this.game = null;
        this.publishPlay();
        pc.hold('bow', 1500);
        PetController.historySink?.({ kind: 'game', species: pc.species() });
        return true;
      }
      case 'hide': {
        const st = startHide(gp, floor, now, pc.reducedMotion());
        this.game = st.game;
        this.applyGameActions(pc, st.actions);
        break;
      }
    }
    this.lead.kick();
    this.publishPlay();
    PetController.historySink?.({ kind: 'game', species: pc.species() });
    return true;
  }

  private pickPlayer(kind: string): PetController | null {
    const all = this.residents().filter((p) => !p.isShy());
    if (kind === 'laser') return all.find((p) => laserAllowed(p.species())) ?? null;
    if (kind === 'tug') return all.find((p) => tugAllowed(p.species())) ?? null;
    // the pet that most wants to play
    return all.sort((a, b) => b.needsView().boredom - a.needsView().boredom)[0] ?? null;
  }

  private gamePet(pc: PetController): GamePet {
    const st = pc.stateView();
    return { id: pc.petId, species: pc.species(), x: st.x, width: pc.dims().width, displayId: st.displayId, facing: st.facing };
  }

  private gameTickMs(): number {
    const g = this.game;
    if (!g) return SCRIPT_TICK_MS;
    if (g.kind === 'fetch') return g.toy.resting && !g.toy.held && !g.toy.carriedBy ? SCRIPT_TICK_MS : FAST_MS;
    if (g.kind === 'laser' || g.kind === 'tug') return FAST_MS;
    return SCRIPT_TICK_MS;
  }

  private stepGame(now: number, dtMs: number): void {
    const g = this.game;
    if (!g) return;
    const pc = this.pet(g.petId);
    if (!pc) {
      this.game = null;
      return;
    }
    const gp = this.gamePet(pc);
    const floor = this.floors()[gp.displayId];
    if (!floor) {
      this.endGame({ reason: 'interrupted', effects: {}, line: null });
      return;
    }
    let cursor: { x: number; y: number; displayId: number } | null = null;
    try {
      const p = g.kind === 'laser' ? screen.getCursorScreenPoint() : this.cursor();
      if (p) cursor = { x: p.x, y: p.y, displayId: screen.getDisplayNearestPoint(p).id };
    } catch {
      cursor = null;
    }
    const ctx: GameCtx = { now, dtMs, pet: gp, floor: floor as ToyFloor, cursor, reducedMotion: pc.reducedMotion() };
    let st: GameStep<Game>;
    switch (g.kind) {
      case 'fetch':
        st = stepFetch(g, ctx);
        break;
      case 'laser': {
        const dot = cursor && cursor.displayId === gp.displayId ? { x: cursor.x, y: Math.min(cursor.y, floor.y - 4) } : null;
        this.laserCursor = dot;
        st = stepLaser(laserInput(g, dot, now), ctx, Math.random);
        break;
      }
      case 'tug':
        st = stepTug(g, ctx);
        break;
      case 'hide':
        st = stepHide(g, ctx);
        break;
    }
    this.applyGameActions(pc, st.actions);
    // toy sounds: the ball thuds on every real floor hit, the moment it lands (not when it finally settles, which was
    // 1-2 s late); the pet pounces on the dot
    const next = st.game as Game | null;
    if (next?.kind === 'fetch' && (next.toy.impact ?? 0) >= BOUNCE_SOUND_MIN) pc.playToySound('bounce');
    if (g.kind === 'laser' && g.phase !== 'pounce' && next?.kind === 'laser' && next.phase === 'pounce') pc.playToySound('pounce');
    if (st.end) this.endGame(st.end, pc);
    else this.game = st.game;
  }

  private applyGameActions(pc: PetController, actions: readonly GameAction[]): void {
    const steps: Step[] = [];
    for (const a of actions) {
      if (a.type === 'goTo') {
        // the newest target wins: re-aim the walk now, drop anything queued behind the old one
        if (steps.length) this.enqueue(pc.petId, steps.splice(0), false);
        this.enqueue(pc.petId, [{ type: 'goTo', x: a.x, run: a.speed === 'run' }], true);
      } else if (a.type === 'face') {
        steps.push({ type: 'face', dir: a.x >= pc.stateView().x ? 1 : -1 });
      } else if (a.type === 'anim') {
        steps.push({ type: 'anim', anim: this.animFor(pc, a.anim), holdMs: a.holdMs });
      }
      // lookAt and wiggle: rig flavour, not drawn yet
    }
    if (steps.length) this.enqueue(pc.petId, steps, false);
  }

  private endGame(end: GameEnd, pc = this.game ? this.pet(this.game.petId) : null): void {
    const g = this.game;
    this.game = null;
    this.laserCursor = null;
    if (!g) return;
    if (pc) {
      pc.applyNeeds(end.effects);
      if (end.line) this.playLine(pc, end.line, true);
      this.answerLadder(pc.petId, 'game', Date.now());
    }
    this.publishPlay();
  }

  /** The user grabbed, moved or let go of the toy in the overlay (global DIP). */
  onToy(m: ToyMessage): void {
    const now = Date.now();
    this.lastTouchAt = now;
    let g = this.game;
    if (m.type === 'grab') {
      const loose = g?.kind === 'fetch' ? g.toy : this.looseToy;
      // a dog next to the toy: press-and-hold is tug
      const dog = loose ? this.all().find((p) => canStartTug(this.gamePet(p), loose.x)) : null;
      if (dog && (!g || g.kind !== 'fetch' || g.petId === dog.petId) && this.looseToy) {
        this.game = startTug(dog.petId, now);
        this.answerLadder(dog.petId, 'toyHold', now);
        dog.hold('tug', 30_000);
        this.publishPlay();
        return;
      }
      if (!g && this.looseToy) {
        const pc = this.nearestTo(this.looseToy);
        if (!pc) return;
        const floor = this.floors()[this.looseToy.displayId];
        if (!floor) return;
        g = startFetch(this.gamePet(pc), floor, now, this.looseToy);
        this.looseToy = null;
        this.answerLadder(pc.petId, 'toyHold', now);
      }
      if (g?.kind === 'fetch') this.game = grabToy(g, now);
    } else if (m.type === 'move') {
      if (g?.kind === 'fetch' && g.toy.held) {
        const floor = this.floors()[g.toy.displayId];
        if (floor) this.game = moveToy(g, m.x, m.y, floor);
      }
    } else if (m.type === 'release') {
      if (g?.kind === 'tug') {
        this.game = releaseTug(g);
      } else if (g?.kind === 'fetch' && g.toy.held) {
        this.game = throwToy(g, { vx: m.vx ?? 0, vy: m.vy ?? 0 }, now);
        this.answerLadder(g.petId, 'toyThrow', now);
        // where it is heading, roughly: everyone else comes to watch
        this.ballPull(g.toy.x + (m.vx ?? 0) * 0.6, g.toy.displayId, g.petId, now);
      }
    }
    this.lead.kick();
    this.publishPlay();
  }

  private nearestTo(t: Toy): PetController | null {
    let best: PetController | null = null;
    let d = Infinity;
    for (const pc of this.residents()) {
      const st = pc.stateView();
      if (st.displayId !== t.displayId || st.mode === 'sleep') continue;
      const dist = Math.abs(st.x - t.x);
      if (dist < d) [best, d] = [pc, dist];
    }
    return best;
  }

  private publishPlay(): void {
    let view: PlayView | null = null;
    const g = this.game;
    const toy = g?.kind === 'fetch' ? g.toy : (this.looseToy ?? runBall(this.run?.run ?? null));
    if (toy) {
      let x = toy.x;
      let y = toy.y;
      if (toy.carriedBy) {
        const pc = this.pet(toy.carriedBy);
        if (pc) {
          const st = pc.stateView();
          x = st.x + st.facing * pc.dims().width * 0.42;
          y = st.y - pc.dims().height * 0.32;
        }
      }
      view = { toy: { x: Math.round(x), y: Math.round(y), kind: toy.kind, displayId: toy.displayId, size: Math.round(toy.radius * 2), held: toy.held, carriedBy: toy.carriedBy ?? null }, laser: null };
    }
    if (g?.kind === 'tug' && this.looseToy) {
      const pc = this.pet(g.petId);
      const st = pc?.stateView();
      const off = tugPull(Date.now() - g.startedAt);
      if (st && pc) view = { toy: { x: Math.round(st.x + st.facing * (pc.dims().width * 0.6 + off)), y: Math.round(st.y - pc.dims().height * 0.3), kind: 'ball', displayId: st.displayId, size: Math.round(this.looseToy.radius * 2), held: true }, laser: null, tugPetId: g.petId };
    }
    if (g?.kind === 'laser' && this.laserCursor) {
      const pc = this.pet(g.petId);
      view = { toy: null, laser: { x: Math.round(this.laserCursor.x), y: Math.round(this.laserCursor.y), displayId: pc?.stateView().displayId ?? 0 } };
    }
    // "Deliver a note": the note in the pet's mouth (the overlay draws it at that pet's real mouth)
    const cn = this.carriedNote;
    const carrier = cn ? this.pet(cn.petId) : null;
    if (cn && carrier) {
      const st = carrier.stateView();
      const note = { petId: cn.petId, color: cn.color, displayId: st.displayId, x: Math.round(st.x), size: CARRIED_NOTE_PX };
      view = { ...(view ?? { toy: null, laser: null }), note };
    }
    const json = JSON.stringify(view);
    if (json === this.lastPlayJson) return;
    this.lastPlayJson = json;
    this.deps.overlays.sendPlay(view);
  }

  // ---------------------------------------------------------------- script queues

  private enqueue(id: string, steps: Step[], replace: boolean): void {
    if (steps.length === 0) return;
    const q = this.queues.get(id);
    if (!q || replace) this.queues.set(id, { steps: [...steps], startedAt: 0, inFlight: false });
    else q.steps.push(...steps);
    // start the first step now (same tick), the rest as the pet finishes each
    this.pumpQueues(Date.now());
    this.lead.kick();
  }

  /** Run queued steps: the next starts once the pet is no longer busy with the last. True while any are queued. */
  private pumpQueues(now: number): boolean {
    let live = false;
    for (const [id, q] of this.queues) {
      const pc = this.pet(id);
      if (!pc || q.steps.length === 0) {
        this.queues.delete(id);
        continue;
      }
      live = true;
      if (q.inFlight) {
        if (pc.busy() && now - q.startedAt < STEP_TIMEOUT_MS) continue;
        q.steps.shift();
        q.inFlight = false;
        if (q.steps.length === 0) {
          this.queues.delete(id);
          continue;
        }
      }
      const step = q.steps[0];
      q.startedAt = now;
      switch (step.type) {
        case 'goTo':
          pc.goTo(step.x, step.run);
          q.inFlight = true;
          break;
        case 'anim':
          pc.hold(step.anim, step.holdMs);
          q.inFlight = true;
          break;
        case 'face':
          pc.face(step.dir);
          q.steps.shift();
          break;
        case 'say':
          this.playLine(pc, step.trigger, false);
          q.steps.shift();
          break;
        case 'call':
          step.fn();
          q.steps.shift();
          break;
        case 'fly':
          pc.flyPath(step.path, step.anim, step.calm);
          q.inFlight = true;
          break;
      }
      if (q.steps.length === 0 && !q.inFlight) this.queues.delete(id);
    }
    return live;
  }

  /** A rig anim the species has, else a safe fallback (shared/household/anim-for.ts). */
  private animFor(pc: PetController, anim: string, fallback?: string | null): string {
    return animForSpecies(pc.species(), anim, fallback);
  }

  // ---------------------------------------------------------------- lines

  private pickLine(pc: PetController, trigger: PlayTrigger) {
    const s = this.deps.store.get();
    const others = this.all().filter((p) => p !== pc);
    return pickPlayLine(playPool(pc.species()), { trigger, bodyMood: pc.mood(), kidMode: s.kidMode }, this.playMem.recent, this.playMem.use, { name: pc.petName(), other: others[0]?.petName(), tap_count: 0, time_of_day: '' }, Math.random);
  }

  /** A play line (ladder, game, break): one bubble token unless `direct` (an answer to the user). */
  private playLine(pc: PetController, trigger: PlayTrigger, direct: boolean): void {
    const now = Date.now();
    const s = this.deps.store.get();
    if (!s.speechBubbles || this.lead.dnd(now) || this.lead.quietHours(now)) return;
    if (!direct && !this.mayBubble(now)) return;
    const line = this.pickLine(pc, trigger);
    if (!line) return;
    const prev = this.playMem.use[line.id] ?? { lastUsedAt: 0, usedCount: 0 };
    this.playMem = { recent: [...this.playMem.recent, line.id].slice(-24), use: { ...this.playMem.use, [line.id]: { lastUsedAt: now, usedCount: prev.usedCount + 1 } } };
    pc.speak(line.say, undefined, line.emoji);
    // a break offer from the lyrebird may come with one of its learned phrases
    if (trigger === 'refreshStretch' || trigger === 'refreshBreathe' || trigger === 'refreshPlay' || trigger === 'refreshWater') pc.lyreBreakPhrase();
  }

  // ---------------------------------------------------------------- visits (pet cards, src/shared/friends)

  /** The visitor, for the Den. */
  visitor(): VisitorInfo | null {
    if (!this.visit || !this.visitCard) return null;
    const pc = this.pet(this.visit.guestId);
    return { name: pc?.petName() ?? this.visitCard.name, species: this.visitCard.species, bio: this.visitCard.bio, leaving: ['wave', 'leave', 'gone'].includes(this.visit.phase) };
  }

  /** Can a guest come in right now? (One at a time; visitors do not count toward the pet cap.) */
  mayHost(guestName: string): HostResult {
    const s = this.deps.store.get();
    return canHost({ visiting: this.visit !== null, paused: s.paused, shy: this.lead.isShy(), fullscreen: this.fullscreen, pets: this.residents().length, maxOnScreen: MAX_PETS_NOW + 1 }, guestName);
  }

  /** A pet card's pet comes to visit: it walks in from the nearer screen edge beside the lead. */
  hostVisit(card: PetCard): HostResult {
    const ok = this.mayHost(card.name);
    if (!ok.ok) return ok;
    const s = this.deps.store.get();
    const id = newPetId(Math.random, [...s.pets, ...s.petsAway].map((p) => p.id).concat([...this.comps.keys()]));
    const inst: PetInstance = { id, species: card.species, color: card.color, name: card.name, size: null, position: null, addedAt: 0, wear: cardWear(card.accessories), ...(card.profile ? { profile: card.profile } : {}) };
    this.guests.set(id, inst);
    const d = this.deps;
    // no bstore: a memory-only store, so nothing about the visitor is saved
    const pc = new PetController(d.store, d.packs, d.overlays, d.brain, d.demo, { petId: id, household: this, helplines: d.helplines, spawn: this.edgePoint(), guest: inst });
    this.comps.set(id, pc);
    pc.start();
    this.visitCard = card;
    this.interruptAll(true);
    const now = Date.now();
    const st = startVisit(id, now, Math.random);
    this.visit = st.visit;
    this.applyVisit(st.actions, now);
    this.deps.overlays.broadcastConfig(this.lead.config());
    for (const p of this.all()) p.republish();
    this.lead.kick();
    this.deps.onPetsChanged?.();
    this.onVisitChanged?.();
    return ok;
  }

  /** "Say goodbye" in the Den: the visitor waves and walks out. */
  sendVisitorHome(): void {
    if (this.visit) this.visitEvent({ type: 'sendHome' }, Date.now());
  }

  /** Where a visitor comes in: the lead's display edge with more room. */
  private edgePoint(): { x: number; displayId: number } | undefined {
    const st = this.lead.stateView();
    const d = this.deps.overlays.displays().find((x) => x.id === st.displayId);
    if (!d) return undefined;
    const w = this.lead.dims().width;
    const left = d.workArea.x + w / 2;
    const right = d.workArea.x + d.workArea.width - w / 2;
    return { x: st.x - left > right - st.x ? left : right, displayId: d.id };
  }

  private stepVisitTick(now: number): void {
    const v = this.visit;
    if (!v) return;
    const pc = this.pet(v.guestId);
    if (!pc) {
      this.removeGuest(v.guestId);
      return;
    }
    // the walk in or out: done once the guest stands at its target (a few tries; the phase deadline backs it up)
    if ((v.phase === 'arrive' || v.phase === 'leave') && !this.queues.has(v.guestId) && !pc.busy()) {
      const st = pc.stateView();
      const w = this.visitWalk;
      if (!w || Math.abs(st.x - w.x) < 12 || w.tries >= 4) {
        this.visitWalk = null;
        this.visitEvent({ type: 'arrived' }, now);
        return;
      }
      if (st.mode !== 'fall' && st.mode !== 'drag') {
        w.tries++;
        const face = v.phase === 'arrive' ? () => pc.face(this.lead.stateView().x >= pc.stateView().x ? 1 : -1) : () => undefined;
        this.enqueue(v.guestId, [{ type: 'goTo', x: w.x, run: false }, { type: 'call', fn: face }], true);
      }
    }
    if (v.jointPending && this.visitRun && !this.run) {
      this.visitRun = false;
      this.visitEvent({ type: 'jointEnded' }, now);
      return;
    }
    this.visitEvent({ type: 'tick' }, now);
  }

  private visitEvent(ev: VisitEvent, now: number): void {
    if (!this.visit) return;
    const s = this.deps.store.get();
    const before = this.visit.phase;
    const r = stepVisit(this.visit, ev, now, { reducedMotion: this.lead.reducedMotion(), travelAllowed: s.walkAround && !s.paused });
    this.visit = r.visit;
    this.applyVisit(r.actions, now);
    if (this.visit && this.visit.phase !== before) this.onVisitChanged?.();
  }

  private applyVisit(actions: readonly VisitAction[], now: number): void {
    const v = this.visit;
    if (!v) return;
    const guest = this.pet(v.guestId);
    for (const a of actions) {
      if (a.type === 'remove') {
        this.removeGuest(v.guestId);
        return;
      }
      if (!guest) continue;
      const g = guest.stateView();
      const host = this.lead.stateView();
      const towardHost: 1 | -1 = host.x >= g.x ? 1 : -1;
      switch (a.type) {
        case 'walkIn': {
          // stop beside the lead, on the side the guest comes from
          const gap = (this.lead.dims().width + guest.dims().width) * 0.75;
          const world = this.world(now);
          const me = world.pets.find((p) => p.id === v.guestId);
          const x = host.x - towardHost * gap;
          this.visitWalk = { x: me ? clampToFloor(x, me, world.floors) : x, tries: 0 }; // walked by stepVisitTick
          break;
        }
        case 'startJoint': {
          this.visitRun = true;
          if (!this.jointBetween(a.defId, v.guestId, this.leadId, now)) {
            this.visitRun = false;
            this.visitEvent({ type: 'jointFailed' }, now);
            return;
          }
          break;
        }
        case 'hello':
          this.enqueue(v.guestId, [{ type: 'call', fn: () => guest.face(towardHost) }, { type: 'anim', anim: this.animFor(guest, 'wave'), holdMs: 1500 }], true);
          guest.speak(pickLine(VISIT_HELLO, Math.random));
          break;
        case 'wave':
          if (this.run?.run.pets.includes(v.guestId)) this.endRunFor(v.guestId);
          this.visitRun = false;
          this.enqueue(v.guestId, [{ type: 'call', fn: () => guest.face(towardHost) }, { type: 'anim', anim: this.animFor(guest, 'wave'), holdMs: 1800 }], true);
          guest.speak(pickLine(VISIT_BYE, Math.random));
          break;
        case 'walkOut': {
          const world = this.world(now);
          const f = world.floors[g.displayId];
          const half = guest.dims().width / 2;
          const x = f ? (g.x - f.left < f.right - g.x ? f.left + half : f.right - half) : g.x;
          if (this.run?.run.pets.includes(v.guestId)) this.endRunFor(v.guestId);
          this.visitWalk = { x, tries: 0 };
          this.queues.delete(v.guestId);
          break;
        }
      }
    }
  }

  /** A visit joint between the guest and the lead, outside the director (user-initiated, so no token gate). */
  private jointBetween(defId: string, a: string, b: string, now: number): boolean {
    const def = jointDef(defId);
    if (!def || this.run || this.game) return false;
    const pa = this.pet(a);
    const pb = this.pet(b);
    if (!pa || !pb || pb.isShy() || pa.isShy()) return false;
    if (pb.stateView().mode === 'sleep') pb.wake();
    const world = this.world(now);
    for (const p of world.pets) if (p.id === a || p.id === b) p.available = true;
    const roles = { [a]: def.roles[0].id, [b]: def.roles[1]?.id ?? def.roles[0].id };
    const c: JointCandidate = { defId, special: null, pets: [a, b], roles, score: 1, durationMs: def.durationMs[0], introduction: defId === 'greet' };
    return this.startRun(c, world, now);
  }

  /** The visit is over: the guest goes, and nothing about it stays (director memory pruned, no saved state). */
  private removeGuest(id: string): void {
    const pc = this.comps.get(id);
    if (this.run?.run.pets.includes(id)) this.endRunFor(id, false);
    this.queues.delete(id);
    if (pc) {
      pc.dispose();
      this.comps.delete(id);
      this.deps.overlays.removeCompanion(id);
    }
    this.guests.delete(id);
    this.visit = null;
    this.visitCard = null;
    this.visitRun = false;
    this.visitWalk = null;
    const pairs = Object.fromEntries(Object.entries(this.director.pairs).filter(([k]) => !k.split('|').includes(id)));
    const gain = { ...this.director.gain };
    delete gain[id];
    this.director = { ...this.director, pairs, gain };
    for (const k of Object.keys(this.lastTouched)) if (k === id) delete this.lastTouched[k];
    if (this.lead) {
      this.deps.overlays.broadcastConfig(this.lead.config());
      for (const p of this.all()) p.republish();
    }
    this.deps.onPetsChanged?.();
    this.onVisitChanged?.();
  }

  // ---------------------------------------------------------------- shy and interrupts

  hideShy(reason: 'camera' | 'screenShare' | null): void {
    this.visitEvent({ type: 'interrupt' }, Date.now()); // a visitor goes home rather than hide and come back
    for (const t of this.shyReturnTimers) clearTimeout(t);
    this.shyReturnTimers = [];
    this.interruptAll(true);
    for (const pc of this.comps.values()) pc.hideSelf(reason);
  }

  /** Back from shy: the companions follow the lead in, 400 ms apart (SPEC §3.8). */
  returnFromShy(): void {
    let delay = 400;
    for (const pc of this.comps.values()) {
      this.shyReturnTimers.push(setTimeout(() => pc.returnSelf(), delay));
      delay += 400;
    }
  }

  /** Stop every script: shy, DND, a fullscreen app. */
  interruptAll(silent: boolean): void {
    if (this.run) this.endRunFor(this.run.run.pets[0], !silent);
    if (this.game) this.endGame({ reason: 'interrupted', effects: {}, line: null });
    this.queues.clear();
    this.looseToy = null;
    for (const t of this.banterTimers) clearTimeout(t);
    this.banterTimers = [];
    this.publishPlay();
  }

  private kickAll(): void {
    for (const pc of this.all()) pc.kick();
  }

  /** CDP / perf probes: the household at a glance. */
  debugState(): Record<string, unknown> {
    return {
      lead: this.leadId,
      pets: this.all().map((p) => ({ id: p.petId, species: p.species(), mode: p.stateView().mode, x: Math.round(p.stateView().x), held: this.holds(p.petId) })),
      run: this.run ? { def: this.run.run.defId, special: this.run.run.special, phase: this.run.run.phase, pets: this.run.run.pets } : null,
      ladder: { phase: this.ladder.phase, step: (this.ladder as { step?: number }).step ?? null },
      game: this.game ? { kind: this.game.kind, pet: this.game.petId } : null,
      refresh: this.refresh.offer ? { kind: this.refresh.offer.kind } : null,
      play: JSON.parse(this.lastPlayJson) as unknown,
      fullscreen: this.fullscreen,
      budget: this.budget.tokens,
      visit: this.visit ? { phase: this.visit.phase, guest: this.visit.guestId, jointPending: this.visit.jointPending } : null,
    };
  }

  /**
   * Debug/CDP: start a joint behaviour by id (PERCH_DEBUG_JOINT=<id>[:<n>], the perf hook). `pets`: how many take part
   * (a group behaviour takes up to its max), or their ids, first the initiator; `special` forces one (or 'none').
   */
  debugJoint(defId: string, opts: { pets?: number | string[]; special?: string } = {}): boolean {
    const now = Date.now();
    const world = this.world(now);
    if (world.pets.length < 2) return false;
    const def = jointDef(defId);
    if (!def) return false;
    const chosen = Array.isArray(opts.pets) ? opts.pets.map((id) => world.pets.find((p) => p.id === id)).filter((p): p is WorldPet => !!p) : world.pets.slice(0, Math.max(2, Math.min(def.pets[1], opts.pets ?? 2)));
    if (chosen.length < 2) return false;
    const [a, b] = chosen;
    for (const p of world.pets) p.available = true;
    // the pair's special for this base, if any (chance forced: the proof wants it)
    const sp = opts.special === 'none' ? null : opts.special ? (SOCIAL.specials.find((x) => x.id === opts.special) ?? null) : pickSpecial(def, a, b, ENABLED_PHASE, () => 0);
    const ra = sp?.roles?.[a.species];
    const rb = sp?.roles?.[b.species];
    const roles: Record<string, string> = ra && rb && ra !== rb ? { [a.id]: ra, [b.id]: rb } : ra ? { [a.id]: ra, [b.id]: ra === def.roles[0].id ? (def.roles[1]?.id ?? ra) : def.roles[0].id } : rb ? { [b.id]: rb, [a.id]: rb === def.roles[0].id ? (def.roles[1]?.id ?? rb) : def.roles[0].id } : { [a.id]: def.roles[0].id, [b.id]: def.roles[1]?.id ?? def.roles[0].id };
    for (const e of chosen.slice(2)) roles[e.id] = groupRole(def);
    const c: JointCandidate = { defId, special: sp?.id ?? null, pets: chosen.map((p) => p.id), roles, score: 1, durationMs: def.durationMs[1] };
    if (this.run) this.endRunFor(this.run.run.pets[0]);
    this.budget = { ...this.budget, tokens: { ...this.budget.tokens, setPiece: Math.max(1, this.budget.tokens.setPiece ?? 0) } };
    return this.startRun(c, world, now, true); // a proof run: no token (debug only)
  }

  /** Debug/CDP: the attention ladder's seeker steps now (skip the waits). */
  debugLadderStep(): void {
    this.lastTouchAt = Date.now() - 3 * 3600_000;
    this.ladder = { ...this.ladder, nextAt: 0 } as LadderState;
  }

  /** keepApart for a wander target (exported for the controllers' chooser post-filter). */
  apart(id: string, x: number): number {
    if (this.comps.size === 0) return x;
    const world = this.world(Date.now());
    const me = world.pets.find((p) => p.id === id);
    if (!me) return x;
    // friends sit closer (director.ts sitGap): best pals snuggle up, new friends keep a polite gap
    return keepApart(x, me, world.pets.filter((p) => p.id !== id), world.floors, (o) => sitGap(this.director, id, o.id ?? ''));
  }
}
