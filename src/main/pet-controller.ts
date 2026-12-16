import { gridDelay } from '../shared/tick-grid.js';
import { app, powerMonitor, screen, shell, systemPreferences } from 'electron';
import type { GestureMessage, HelpMessage, PetSnapshot, Rect, RuntimeConfig, SayMessage, TrickMessage } from '../shared/ipc.js';
import { LEAD_PET_ID, type PetInstance, type Settings } from '../shared/settings.js';
import { POWER_LIMITS, effectiveQuality, type PowerProfile } from '../shared/power.js';
import { travelFps } from '../shared/travel.js';
import { strideFor } from '../shared/gait.js';
import { packVoiceFor, petBox } from '../shared/pet-format.js';
import type { HistoryEvent, HistoryKind } from '../shared/history.js';
import { SIZES, type PetSize } from '../shared/settings.js';
import {
  animationFor,
  apply,
  createPet,
  cursorOnDisplay,
  displaySetChanged,
  findDisplay,
  floorY,
  isActive,
  isFlying,
  perchable,
  planHop,
  reconcileDisplays,
  speedsFor,
  step,
  type DisplayInfo,
  type PetEnv,
  type PetState,
} from '../shared/state-machine.js';
import { ledgesFrom, type Ledge } from '../shared/perch-windows.js';
import { POLL_MS, RIDE_FAST_MS, RIDE_POLL_MS, windowWatch, type WindowSnapshot } from './window-watch.js';
import { ALL_TRICKS, getTrick, pickTrick, trickFits, type Trick } from '../shared/tricks/index.js';
import { canFly, cueTimes, FLY_TAKEOFF_CUE_MS, flyDurationMs, FLY_LANDING_TRICK, FLY_SOUNDS, planFlyTo, planShowFlight, type FlyLedge, type FlyPlan, type FlyingSpecies } from '../shared/behaviour/fly-trick.js';
import { describeIntent, type Intent } from '../shared/intents.js';
import type { BrainTurn } from '../shared/brain-types.js';
import type { Trigger, BodyMood, Sound } from '../shared/behaviour/vocab.js';
import { prepareChat } from '../shared/brain-pipeline.js';
import { crisisCopy } from '../shared/safety.js';
import { mapActionForReducedMotion } from '../shared/brain-schema.js';
import { isAction, SOUNDS } from '../shared/behaviour/vocab.js';
import { getSpecies, type SpeciesDef, type ReactionKey } from '../shared/species/index.js';
import { DEFAULT_NEEDS, INTERACTION_EFFECTS, applyNeedEffects, driftNeeds, restoreNeeds, scaleEffects, type Needs } from '../shared/behaviour/needs.js';
import { decayRuffle, deriveMood, tempoFor } from '../shared/behaviour/mood.js';
import { chooseBehaviour, emptyMemory, recordPick, IDLE_BEHAVIOUR, type ChooserMemory, type BehaviourPick } from '../shared/behaviour/chooser.js';
import { initialCursorSpar, stepCursorSpar, type CursorSparState } from '../shared/behaviour/cursor-spar.js';
import { can, defaultBudget, inQuietHours, refill, silence, spend, type BudgetState, type Gates } from '../shared/behaviour/budget.js';
import { revealMomentOk, revealParts } from '../shared/album.js';
import { classifyActivity, defaultActivity, returnGreeting, WELCOME_BACK_GAP_MS, type ActivityState } from '../shared/behaviour/activity.js';
import { fallGroundY } from '../shared/fall-shadow.js';
import { ARRIVAL_AFTER_READY_MS, ARRIVAL_GIVE_UP_MS, arrivalStartY, fitsHour, gesturesHintLine, INTRO_GESTURES_DELAY_MS, INTRO_HINT_AFTER_TAP_MS, INTRO_HINT_DELAY_MS, introAfterDrag, introLine, introStep, isNameQuestion, launchGreeting, nameReply, toysHintLine, type IntroStage } from '../shared/first-hello.js';
import { SLEEPY_PAT_GAP_MS, SLEEPY_RUB_DELAY_MS, sleepyPatFor, TOUCH_REACTION_GAP_MS, TOUCH_REACTIONS, TOUCH_SOUND_GAP_MS, type StrokeKind, type TouchReactionId } from '../shared/behaviour/touch.js';
import { defaultInteractionState, route, tickInteractions, WALK_AWAY_PX, type InteractionState, type ReactionOut } from '../shared/behaviour/interactions.js';
import { localDay, localMinutes } from '../shared/behaviour/clock.js';
import { BEHAVIOUR_FX, flightBounds, flightScale, flightSpec, isBigMove, mergeScoreMul, planFlight, temperScoreMul, type TemperCtx } from '../shared/behaviour/temperament.js';
import { COMA_NAP_MS, favouriteFor, foodFor, initialFeedState, routeFeed, type FeedOutcome, type FeedState } from '../shared/food.js';
import { allQuiet, summarizeAgents, type AgentEvent, type AgentSession } from '../shared/agents.js';
import type { AskView } from '../shared/agent-hooks.js';
import { EVENTS, isNewYearMidnight, PET_DAY_SETS, primarySets, resolveHemisphere, seasonalTrickIds, seasonView, type SeasonSet, type SeasonView } from '../shared/seasons/events.js';
import { pickSeasonLine, remembrancePool, seasonPool, type SeasonTrigger } from '../shared/seasons/lines.js';
import { gentleFor, personalityFor } from '../shared/my-pet/profile.js';
import { chooseMemoryLine, initialMemoryState, memorialSafe, memoriesPromptBlock, memoryLineCandidates, memoryTriggerFor, recordLine, type MemoryLineState } from '../shared/my-pet/memory-lines.js';
import type { Personality } from '../shared/behaviour/vocab.js';
import { Notification } from 'electron';
import type { PetMessage, WatchEvent } from '../shared/watch/types.js';
import type { Brain } from './brain/index.js';
import type { Helplines } from './brain/helplines.js';
import {
  BEHAVIOUR_LOOP, BEHAVIOUR_SFX, CLIP_FOR, DOG_PANT_CLIP, DOG_PANT_MS, OFFENDED_SFX, PETTING_LOOP,
  JOEY_PEEK_DELAY_MS, JOEY_SQUEAK, ROUGH_LANDING_IMPACT, TOY_CLIPS, clipFor, clipVoiceKind, joeySqueakOk,
  mutedHint, resolveReactionSfx, sfxGapOk, sfxIdFor, synthVoiceKind, treatClipFor, SPECIES_CALL, WELCOME_SFX, isDog, voiced,
} from '../shared/sound-map.js';
import { emptyFlavour, flavourScoreMul, isFlavour, recordFlavour, type FlavourMemory } from '../shared/behaviour/flavour.js';
import { MIMIC_DETUNE, MIMIC_FIRST_MS, MIMIC_GAP_MS, BREAK_PHRASE_CHANCE, phraseGap, copyable, mimicDue, mimicMessage, mimicPetClips, nextAt, pickMimic, type MimicPick } from '../shared/lyrebird/mimic.js';
import { pickPhrase } from '../shared/lyrebird/phrases.js';
import { micProblemBubble, micProblemDisables, type MicProblem } from '../shared/lyrebird/mic.js';
import { copyVoiceOn, phraseRateOf, phrasesOf, voiceProfile } from '../shared/voice-profiles.js';
import { cockatooAnim, CockatooTimers, HANG_SPEED_MUL, HANG_TRICK_ID, musicDanceDue, musicPlaying, planHang } from '../shared/cockatoo/behaviour.js';
import { senseAudio } from './cockatoo-music.js';
import { SPECIES_IDS } from '../shared/species/index.js';
import { BehaviourStore, type BehaviourPersist } from './behaviour-store.js';
import type { LoadedPack, PackManager } from './packs.js';
import type { OverlayManager } from './overlay-manager.js';
import type { SettingsStore } from './settings-store.js';
import type { Household } from './household.js';
import { CUE_REACTION, cueSfx, mimicCopy, type VoiceCue } from '../shared/household/joint-voice.js';
import type { VoicePriority } from '../shared/household/voice-lane.js';
import { focusFlag } from './focus-flag.js';

const FAST_TICK_MS = 33;
/** A drag that hears nothing for this long lost its release: drop the pet where it is so it never stays glued to the cursor. */
export const DRAG_STALE_MS = 20_000;
/** Feeding: eat where the pet stands if it has not reached the treat by now (the treat trick holds 5 s). */
const TREAT_FALLBACK_MS = 6000;
const SLOW_TICK_MS = 250;
/** asleep, paused or shy: nothing moves, so main ticks once a second (perf/REPORT.md offender 7) */
export const QUIET_TICK_MS = 1000;
/** Paused or shy: the pet is not drawn, nothing moves; unpause and returnFromShy reschedule at once. */
export const HIDDEN_TICK_MS = 5000;

/**
 * The fast tick follows the overlay's fps cap (src/shared/power.ts): stepping and pushing 30 snapshots a second to an
 * overlay that draws 12 only wakes the renderer for nothing.
 */
export function fastTickMs(profile: PowerProfile | undefined): number {
  const cap = POWER_LIMITS[profile ?? 'normal'].fpsCap;
  return cap === null ? FAST_TICK_MS : Math.max(FAST_TICK_MS, Math.round(1000 / cap));
}

/**
 * A quiet tick (SLOW_TICK_MS awake, QUIET_TICK_MS asleep) waits until the next multiple of its period on the wall
 * clock (shared/tick-grid.ts), at least a fifth of a period away, so the steady cadence is unchanged and two quiet
 * ticks never run back to back.
 */
export function quietTickDelay(now: number, periodMs: number): number {
  return gridDelay(now, periodMs, Math.round(periodMs / 5));
}

/** The main loop's next tick: 30 Hz while the pet moves (capped by the power profile), 4 Hz awake, 1 Hz asleep, every 5 s paused or shy. */
export function tickInterval(s: { paused: boolean; shy: boolean; asleep: boolean; active: boolean }, fastMs = FAST_TICK_MS): number {
  // paused or shy first: the pet is hidden, so a body still mid-fall does not need 30 Hz
  if (s.paused || s.shy) return HIDDEN_TICK_MS;
  if (s.active) return fastMs;
  if (s.asleep) return QUIET_TICK_MS;
  return SLOW_TICK_MS;
}
/**
 * While the pet walks or runs (not chasing the cursor), main ticks at the overlay's travel frame rate
 * (src/shared/travel.ts): the overlay draws one frame per snapshot, so a 10 Hz tick feeding an 8 fps walk would
 * only make the steps uneven.
 */
export function travelTickMs(fps: number): number {
  return Math.max(FAST_TICK_MS, Math.round(1000 / Math.max(1, fps)));
}
const DEMO_INTERVAL_MS = 3000;
/** The season tricks (hidden; offered while their event is on). */
const SEASON_TRICK_IDS: ReadonlySet<string> = new Set(seasonalTrickIds());
/** How often the lead checks whether a new day started or ended an event. */
const SEASON_CHECK_MS = 60_000;
const IDLE_POLL_MS = 5000;
const BATCH_POLL_MS = 30_000;
const CURSOR_POLITE_PX = 250;
const QUIET_WAKE_MS = 3000;
/** Echo's startled burst-flap (a hard tap) comes at most this often; between, a bonk is the usual alarm in place. */
export const LYRE_BURST_GAP_MS = 20_000;
const HISTORY_MAX = 6;
const HISTORY_MAX_KID = 4;
const RECENT_LINES = 8;

/** A petting loop never outlives a missed rubEnd. */
const PETTING_LOOP_MAX_MS = 20_000;
/** How long an agent must run before "still going" lines (the poller's own long-run threshold is 30 min). */
const AGENT_LINE_COOLDOWN_MS = 10 * 60_000;

/** Hamster cheek fill: 0..3 (design/species-additions §4.1). */
export const CHEEK_MAX = 3;
export const STASH_MAX = 4;

/** Trick ids that are "species flavour" reactions the old ambient() used; kept hidden for the demo. */
const DEMO_SKIP = new Set(['breathe', 'party']);
/** how many recent tricks a random pick avoids (tap, menu, chat) */
const RECENT_TRICKS = 4;

/**
 * Owns the pet's global state: runs the state machine on a timer, derives
 * needs/mood, runs the utility chooser and the interaction router, talks to the
 * brain, and broadcasts snapshots to the overlays. One PetState for v1.
 */
export class PetController {
  private state: PetState;
  private pack: LoadedPack;
  private timer: NodeJS.Timeout | null = null;
  private lastTick = Date.now();
  private lastSnapshotJson = '';
  /** the last few tricks (most recent last): a random pick never repeats them while others are left */
  private recentTricks: string[] = [];
  private cursor: { x: number; y: number } | null = null;
  private cursorSampledAt = 0;
  private cursorPrev: { x: number; y: number; at: number } | null = null;
  /** the layout at the last display change: what the pet's display looked like before it moved or resized */
  private lastDisplays: DisplayInfo[] = [];
  /** its screen went away: once it lands on the new one it walks in to here (reconcileDisplays' walkTo) */
  private walkIn: { x: number; displayId: number } | null = null;
  private suspended = false;
  private powerProfile: PowerProfile = 'normal';
  private demoTimer: NodeJS.Timeout | null = null;
  private demoIndex = 0;
  private positionSavedAt = 0;
  private history: BrainTurn[] = [];
  private recentSaid: string[] = [];
  /** "Make one like my pet": memory lines are a treat (src/shared/my-pet/memory-lines.ts) */
  private memoryLines: MemoryLineState = initialMemoryState();
  private stretchAt = Date.now();
  private chatBusy = false;
  private pendingChat: { text: string; source: 'message' | 'voice' } | null = null;

  // ---- behaviour (BEHAVIOUR_SPEC) ----
  private needs: Needs = { ...DEFAULT_NEEDS };
  private ruffle = 0;
  private memory: ChooserMemory = emptyMemory(localDay(Date.now()));
  /** the hourly cap on the species-sounds-2 flavour behaviours (behaviour/flavour.ts) */
  private flavour: FlavourMemory = emptyFlavour();
  private interactions: InteractionState = defaultInteractionState();
  /** one budget and one activity for the household (shared by every pet); local only without a household */
  private localBudget: BudgetState = defaultBudget(Date.now());
  private localActivity: ActivityState = defaultActivity(Date.now());
  private get budget(): BudgetState {
    return this.hh ? this.hh.budget : this.localBudget;
  }
  private set budget(b: BudgetState) {
    if (this.hh) this.hh.budget = b;
    else this.localBudget = b;
  }
  private get activity(): ActivityState {
    return this.hh ? this.hh.activity : this.localActivity;
  }
  private set activity(a: ActivityState) {
    if (this.hh) this.hh.activity = a;
    else this.localActivity = a;
  }
  /** this pet's household instance id (settings.pets[].id) */
  petId: string;
  private readonly hh: Household | null;
  private systemIdleMs: number | undefined;
  private idlePolledAt = 0;
  private batchPolledAt = 0;
  private sessionStart = Date.now();
  private awakeSince = Date.now();
  private lastMorningDay: string | null = null;
  /** season lines said lately (src/shared/seasons/lines.ts), and the season the overlay was last sent */
  private seasonRecent: string[] = [];
  private seasonKeySent: string | null = null;
  private seasonCheckedAt = 0;
  private lastWelcomeBackAt = 0;
  /** the first-run introduction (src/shared/first-hello.ts): only a brand-new lead pet starts at 'hello' */
  private intro: IntroStage = 'done';
  private introHintAt: number | null = null;
  private introCheckAt = 0;
  private readonly startedAt = Date.now();
  /** the first-run arrival: 'waiting' (not decided yet), 'holding' (lifted, waiting for its overlay), 'falling' */
  private arrival: 'waiting' | 'holding' | 'falling' | null = null;
  private arrivalReadyAt: number | null = null;
  /** while falling: the ground it will land on (global y), for the overlay's floor shadow */
  private fallGround: number | null = null;
  /** the name reply's "rename me in the Den" note: once a session */
  private nameNoteSaid = false;
  /** hamster: cheek fill 0..3 and stash pile size 0..4 (design/species-additions §4) */
  private cheekFill = 0;
  private stash = 0;
  private curiositySpikeAt = 0;
  /** Banjo's cursor shadow-box (shared/behaviour/cursor-spar.ts) */
  private cursorSpar: CursorSparState = initialCursorSpar();
  private cursorSparAt = 0;
  /** temperament: when the pet last ate (the hamster stuffs its cheeks after, the guinea pig wheeks when it has been a while) */
  private lastFedAt = Date.now();
  /** dev only (PERCH_DEBUG_TEMPER): how many forced so far (cycles the list) */
  private debugTemperN = 0;
  private debugTemperStaggered = false;
  /** dev only (PERCH_DEBUG_TEMPER=<behaviour id>): when to force that behaviour next */
  private debugTemperAt = Date.now() + 4000;
  private rubActiveSince: number | null = null;
  private quietNapTimer: NodeJS.Timeout | null = null;
  private comaTimer: NodeJS.Timeout | null = null;
  private loopTimer: NodeJS.Timeout | null = null;
  private activeLoop: string | null = null;
  /** when the last one-shot sfx went out: rapid taps never machine-gun clips (MIN_SFX_GAP_MS) */
  private lastSfxAt = 0;
  /** when the kangaroo's joey last squeaked (JOEY_SQUEAK_GAP_MS) */
  private lastJoeyAt = -Infinity;
  /** last dragStart/dragMove from the overlay: a drag with no word for DRAG_STALE_MS is dropped (lost release) */
  private lastDragAt = 0;
  /** between a dragStart and its dragEnd: a stray dragMove outside one must not re-grab the pet */
  private dragging = false;
  /** this pet's vocal clip waiting for its turn in the household voice lane */
  private queuedVocal: NodeJS.Timeout | null = null;
  private feedState: FeedState = initialFeedState();
  private pendingFeed: FeedOutcome | null = null;
  private agentSessions: AgentSession[] = [];
  private readonly liveNotes = new Set<Notification>();
  private agentLineAt = 0;
  private agentsSeen = false;
  /** privacy watch: hidden and silent while on camera / sharing the screen */
  private shy: { reason: string | null; homeX: number } | null = null;
  // "Perch on windows" (opt-in): hop timing, the window-fall landing sound, the brief fast poll while riding
  private nextHopAt = 0;
  private hopWalkUntil = 0;
  private hopDownAt = 0;
  private perchWasOn = false;
  private windowFall = false;
  /** a lyrebird flight ended and the bird is coming down the last hair: its landing gets a plik */
  private lyreLanding = false;
  /** a Fly trick is in the air (`ended`: it is coming down the last hair): its landing sound and crest pop */
  private flyLanding: { id: string; species: FlyingSpecies; until: number; ended: boolean } | null = null;
  /** the last startled burst (a hard tap): at most one per LYRE_BURST_GAP_MS */
  private lyreBurstAt = 0;
  private rideMovedAt = 0;
  private ledgeCache: { snap: WindowSnapshot; displays: DisplayInfo[]; ledges: Ledge[] } | null = null;
  private recording = false;
  private currentReaction: { key: string; until: number } | null = null;
  /** touch reactions (src/shared/behaviour/touch.ts): the last awake headpat or belly flop, and this nap's sleepy pats */
  private lastTouchReactionAt = -Infinity;
  private lastSleepyPatAt = -Infinity;
  /** when each touch reaction last made its sound */
  private touchSoundAt: Partial<Record<TouchReactionId, number>> = {};
  private sleepyPats = 0;
  /** a patted napping pet settles back to sleep when its stretch or roll is over */
  private renapTimer: NodeJS.Timeout | null = null;
  /** a rub just started on a napping pet: its sleepy reaction waits a beat for a headpat or belly rub to name it */
  private sleepyRubTimer: NodeJS.Timeout | null = null;
  private pendingThen: { key: string; at: number } | null = null;
  private readonly bstore: BehaviourStore;
  private helplines: Helplines | null = null;
  /** Den Home / popover: day stats and live-state pushes (src/main/menu). Optional; set by the menu wiring. */
  onStat: ((kind: 'tap' | 'treat' | 'trick' | 'breath') => void) | null = null;
  /** one petting session ended (a rub let go): counts toward the "500 pats and taps" milestone */
  onPetted: (() => void) | null = null;
  /** The daily diary (src/main/share): every controller in the household reports here. Counts and species only. */
  static historySink: ((ev: HistoryEvent) => void) | null = null;
  private hist(kind: HistoryKind, trick?: string): void {
    PetController.historySink?.({ kind, species: this.species(), trick });
  }

  constructor(
    private readonly store: SettingsStore,
    private readonly packs: PackManager,
    private readonly overlays: OverlayManager,
    private readonly brain: Brain,
    private readonly demo: boolean,
    opts: { behaviourFile?: string; helplines?: Helplines; petId?: string; household?: Household; bstore?: BehaviourStore; spawn?: { x: number; displayId: number }; guest?: PetInstance } = {},
  ) {
    const s = store.get();
    this.guest = opts.guest ?? null;
    this.petId = opts.petId ?? s.pets[0]?.id ?? LEAD_PET_ID;
    this.hh = opts.household ?? null;
    this.pack = packs.resolve(this.inst().species);
    const displays = overlays.displays();
    this.lastDisplays = displays;
    const saved = demo ? null : this.inst().position;
    this.state = createPet(displays, saved ? { x: saved.x, y: saved.y, displayId: saved.displayId } : opts.spawn);
    if (demo && !opts.spawn) {
      const d = displays.find((x) => x.id === screen.getPrimaryDisplay().id) ?? displays[0];
      this.state = createPet(displays, { x: d.workArea.x + d.workArea.width / 2, displayId: d.id });
    }
    this.bstore = opts.bstore ?? new BehaviourStore(opts.behaviourFile ?? '', this.petId);
    this.helplines = opts.helplines ?? null;
    if (opts.behaviourFile || opts.bstore) this.restore(true);
    this.unsubscribe = store.onChange((settings, keys) => this.onSettingsChanged(settings, keys));
  }

  private readonly unsubscribe: () => void;
  /** a visiting pet (pet card, src/shared/friends): its entry lives here, never in settings.pets */
  private readonly guest: PetInstance | null;

  /** This pet's household entry (the lead falls back to pets[0]). */
  inst(): PetInstance {
    if (this.guest) return this.guest;
    const s = this.store.get();
    return s.pets.find((p) => p.id === this.petId) ?? s.pets[0] ?? { id: this.petId, species: s.petId, color: null, name: '', size: null, position: null, addedAt: 0 };
  }

  /** The first pet: it owns the household-wide jobs (greeting, activity poll, batch refill, agents, chat). */
  isLead(): boolean {
    return !this.hh || this.hh.leadId === this.petId;
  }

  get household(): Household | null {
    return this.hh;
  }

  /** `launch`: the controller's first restore (a brand-new pet may introduce itself), not a later adopt(). */
  private restore(launch = false): void {
    const saved = this.bstore.loadPet(this.petId);
    if (!this.hh) {
      const b = this.bstore.household()?.budget as Partial<BudgetState> | null | undefined;
      const t = Date.now();
      if (b && b.tokens && typeof b.updatedAt === 'number') this.budget = refill({ ...defaultBudget(t), ...b, updatedAt: Math.min(b.updatedAt, t) } as BudgetState, t);
    }
    if (!saved) {
      // no saved state at all at launch: a brand-new pet. The lead introduces itself (never a guest or a demo pet).
      // A pet promoted to lead mid-session (adopt) is already on screen: no hello, no drop.
      this.intro = launch && this.isLead() && !this.guest && !this.demo ? 'hello' : 'done';
      if (this.intro === 'hello') this.arrival = 'waiting';
      return;
    }
    this.intro = saved.intro ?? 'done';
    const now = Date.now();
    const sp = this.speciesDef();
    const needs: Needs = { ...DEFAULT_NEEDS };
    for (const k of Object.keys(needs) as (keyof Needs)[]) if (typeof saved.needs[k] === 'number') needs[k] = saved.needs[k];
    // Offline: at most 30 min of awake drift, so the pet greets warmly instead of acting neglected.
    this.needs = restoreNeeds(needs, saved.savedAt, now, sp?.needRateMul ?? {});
    this.ruffle = decayRuffle(saved.ruffle, now - saved.savedAt);
    const today = localDay(now);
    if (saved.memory) this.memory = saved.memory.day === today ? saved.memory : { ...saved.memory, playsToday: {}, day: today };
    this.interactions = { ...this.interactions, faintTimes: saved.faintTimes.filter((t) => now - t < 3_600_000) };
    if (saved.tapDay === today) this.interactions.tapCount = saved.tapCount;
    this.lastMorningDay = saved.lastMorningDay;
    this.lastWelcomeBackAt = saved.lastWelcomeBackAt;
    if (typeof saved.cheekFill === 'number') this.cheekFill = Math.max(0, Math.min(CHEEK_MAX, Math.round(saved.cheekFill)));
    if (typeof saved.stash === 'number') this.stash = Math.max(0, Math.min(STASH_MAX, Math.round(saved.stash)));
  }

  private persist(now: number, force = false): void {
    const data: BehaviourPersist = {
      version: 1,
      savedAt: now,
      needs: this.needs,
      ruffle: this.ruffle,
      memory: this.memory,
      faintTimes: this.interactions.faintTimes,
      budget: null,
      tapCount: this.interactions.tapCount,
      tapDay: localDay(now),
      lastMorningDay: this.lastMorningDay,
      lastWelcomeBackAt: this.lastWelcomeBackAt,
      cheekFill: this.cheekFill,
      stash: this.stash,
      intro: this.intro,
    };
    this.bstore.savePet(this.petId, data, now);
    if (!this.hh) this.bstore.saveHousehold({ budget: this.budget }, now);
    if (force) this.bstore.flushSync();
  }

  start(): void {
    this.lastTick = Date.now();
    this.schedule(fastTickMs(this.powerProfile));
    if (process.env.PERCH_DEBUG_WALK === '1') {
      // Dev aid: force a long wander every 6 s so gait rendering can be screenshotted.
      setInterval(() => {
        if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
        const def = { ...IDLE_BEHAVIOUR, id: 'debugWalk', body: 'patrol' as const, anim: 'walk' as const, durationMs: [6000, 6000] as [number, number] };
        this.act({ type: 'behave', pick: { def, variant: 0, durationMs: 6000, score: 1 } });
      }, 6000);
    }
    if (!this.isLead()) return;
    if (this.demo) {
      if (process.env.PERCH_DEMO_STILL === '1') return; // screenshots: no trick carousel
      this.demoTimer = setInterval(() => this.demoStep(), DEMO_INTERVAL_MS);
      setTimeout(() => this.demoStep(), 900);
    } else {
      // First greeting of the day, once at launch.
      setTimeout(() => this.greet(), 4000);
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.clearRenap();
    if (this.demoTimer) clearInterval(this.demoTimer);
    if (this.quietNapTimer) clearTimeout(this.quietNapTimer);
    if (this.comaTimer) clearTimeout(this.comaTimer);
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.timer = null;
    this.demoTimer = null;
    this.persist(Date.now(), true);
  }

  /** Removed from the household: stop and stop listening (its state stays in the file for "Bring back"). */
  dispose(): void {
    this.stop();
    this.stopLoop();
    this.unsubscribe();
  }

  // ---------- public queries ----------

  get currentPack(): LoadedPack {
    return this.pack;
  }

  species(): string {
    const m = this.pack.manifest;
    return m.type === 'procedural' ? (m.model ?? 'cat') : m.id;
  }

  private speciesDef(): SpeciesDef | undefined {
    return getSpecies(this.species());
  }

  /** The species' traits with this pet's "Make one like my pet" dials applied (unchanged without them). */
  personality(sp: SpeciesDef): Personality {
    return personalityFor(sp.personality, this.inst().profile);
  }

  /** "They're no longer with us": gentle, softer lines, no faint gag. */
  private memorial(): boolean {
    return this.inst().profile?.memorial === true;
  }

  petName(): string {
    const s = this.store.get();
    const own = this.inst().name;
    if (own) return own;
    if (this.isLead() && s.petNames[this.pack.manifest.id]) return s.petNames[this.pack.manifest.id];
    return this.speciesDef()?.defaultName ?? this.pack.manifest.name;
  }

  /** Read-only state the household's World needs. */
  stateView(): Readonly<PetState> {
    return this.state;
  }

  /** Read-only views for the popover and the Den's Home pane. */
  needsView(): Readonly<Needs> {
    return this.needs;
  }

  mode(): string {
    return this.state.mode;
  }

  recentLines(): string[] {
    return [...this.recentSaid];
  }

  mood(): BodyMood {
    return deriveMood(this.needs, this.ruffle);
  }

  /** Effective reduced motion: the setting, or the OS preference when 'system'. */
  reducedMotion(): boolean {
    const s = this.store.get();
    if (s.reducedMotion === 'on') return true;
    if (s.reducedMotion === 'off') return false;
    try {
      if (process.platform === 'darwin' || process.platform === 'win32') return systemPreferences.getAnimationSettings().prefersReducedMotion;
    } catch {
      /* ignore */
    }
    return false;
  }

  /**
   * Quiet for everything unprompted: manual Quiet (tray / Ctrl+Alt+Q), shy mode (stricter: hidden, no bubbles, no
   * sounds, no set pieces), or a running focus session (src/main/focus.ts: the pet sits and works alongside you).
   */
  dnd(now = Date.now()): boolean {
    return this.manualQuiet(now) || focusFlag() !== 'off';
  }

  /**
   * Manual Quiet or shy only (no focus session). The opt-in agent prompts and notifications use this: during a focus
   * session the user is still working with their coding agent, so its Allow bubble and "done" notification stay.
   */
  manualQuiet(now = Date.now()): boolean {
    if (this.shy) return true;
    const u = this.store.get().dndUntil;
    return u !== null && u > now;
  }

  /** A focus session's focus phase is running (household-wide). */
  focusing(): boolean {
    return focusFlag() !== 'off';
  }

  isShy(): boolean {
    return this.shy !== null;
  }

  quietHours(now = Date.now()): boolean {
    // streamer mode: the pet stays awake for the stream, whatever the clock says (docs/STREAMING.md)
    if (this.store.get().streamerMode) return false;
    return inQuietHours(this.store.get().quietHours, localMinutes(now));
  }

  /** The overlay config: always the lead's pack, plus the other pets of the household (any controller returns it). */
  config(): RuntimeConfig {
    if (this.hh && !this.isLead() && this.hh.lead) return this.hh.lead.config();
    const settings = this.store.get();
    const cfg: RuntimeConfig = {
      settings,
      pack: this.packs.info(this.pack),
      quips: settings.quips.length ? settings.quips : this.pack.manifest.quips,
      reducedMotion: this.reducedMotion(),
      powerProfile: this.powerProfile,
      season: this.season(Date.now(), false),
    };
    if (this.hh) {
      cfg.leadId = this.petId;
      cfg.companions = this.hh.companions().map((pc) => {
        const guestWear = this.hh?.isGuest(pc.petId) ? pc.inst().wear : undefined; // a visitor wears its card's accessories
        return { petId: pc.petId, pack: this.packs.info(pc.currentPack), color: pc.inst().color, name: pc.petName(), ...(guestWear ? { wear: guestWear } : {}) };
      });
    }
    return cfg;
  }

  /** Power profile from main's PowerWatcher (perf fix 7); pushed to the overlay only when it changes. */
  setPowerProfile(p: PowerProfile): void {
    if (p === this.powerProfile) return;
    this.powerProfile = p;
    this.overlays.broadcastConfig(this.config());
  }

  dims(): { width: number; height: number; scale: number } {
    const s = this.store.get();
    const box = petBox(this.pack.manifest);
    const size = this.inst().size ?? s.size;
    return { width: box.width * size, height: box.height * size, scale: this.pack.manifest.scale * size };
  }

  snapshot(): PetSnapshot {
    const { width, height, scale } = this.dims();
    const settings = this.store.get();
    const now = Date.now();
    const sp = this.speciesDef();
    const snap: PetSnapshot = {
      x: this.state.x,
      y: this.state.y,
      facing: this.state.facing,
      anim: cockatooAnim(this.species(), this.state, animationFor(this.state)),
      mode: this.state.mode,
      displayId: this.state.displayId,
      width,
      height,
      scale,
      visible: true,
      paused: settings.paused || this.suspended,
      mood: this.mood(),
      tempo: sp ? Math.round(tempoFor(this.needs, this.ruffle, this.personality(sp)) * 100) / 100 : 1,
      bonkLevel: this.interactions.bonkLevel,
      quiet: this.dnd(now) || this.quietHours(now),
    };
    if (this.hh) {
      snap.petId = this.petId;
      const z = this.hh.zIndexOf(this.petId);
      if (z) snap.z = z;
    }
    if (this.species() === 'hamster') snap.cheeks = this.cheekFill;
    if (this.recording && !settings.streamerMode) snap.recording = true;
    if (this.shy) snap.visible = false;
    if (focusFlag() === 'on' && this.isLead()) snap.focus = true;
    if (this.state.mode === 'fall' && this.fallGround !== null) snap.groundY = this.fallGround;
    if (this.state.behaviour) snap.behaviourId = this.state.behaviour.id;
    if (this.currentReaction && this.currentReaction.until > now) snap.reaction = this.currentReaction.key;
    return snap;
  }

  petGlobalRect(): Rect {
    const { width, height } = this.dims();
    return { x: this.state.x - width / 2, y: this.state.y - height, width, height };
  }

  // ---------- environment ----------

  private gates(now: number): Gates {
    const s = this.store.get();
    return {
      dnd: this.dnd(now),
      quietHours: this.quietHours(now),
      activity: this.activity.activity,
      sounds: s.sounds,
      speechBubbles: s.speechBubbles,
      invitesEnabled: true,
    };
  }

  /** The cursor, only while it is on the pet's display: a cursor on another display is ignored by chase, curiosity and politeness. */
  private petCursor(displays: DisplayInfo[] = this.overlays.displays()): { x: number; y: number } | null {
    return cursorOnDisplay(displays, this.state.displayId, this.cursor);
  }

  private cursorOnDisplay(): boolean {
    return this.petCursor() !== null;
  }

  private travelAllowed(now: number): boolean {
    const s = this.store.get();
    if (!s.walkAround) return false;
    if (this.dnd(now) || this.reducedMotion()) return false;
    // Cursor politeness: no travel when the user is working with the cursor right by the pet.
    if (process.env.PERCH_DEBUG_WALK === '1') return true;
    const c = this.petCursor();
    if (this.activity.activity === 'active' && c && Math.abs(c.x - this.state.x) < CURSOR_POLITE_PX) return false;
    return true;
  }

  private choose(now: number): BehaviourPick | null {
    const sp = this.speciesDef();
    if (!sp || this.demo) return null;
    // a joint behaviour, a game or an attention step owns this pet: no solo pick
    if (this.hh?.holds(this.petId)) return null;
    const s = this.store.get();
    if (this.quietHours(now)) return null; // hard sleep handles quiet hours
    if (this.focusing()) return null; // a focus session: the state machine's calm sit (env.focus), no picks
    this.budget = refill(this.budget, now);
    const pick = chooseBehaviour(
      sp,
      {
        now,
        needs: this.needs,
        mood: this.mood(),
        personality: this.personality(sp),
        travelAllowed: this.travelAllowed(now),
        reducedMotion: this.reducedMotion(),
        mischief: s.mischief,
        cursorOnDisplay: this.cursorOnDisplay(),
        awakeMs: now - this.awakeSince,
        activity: this.activity.activity,
        budget: this.budget,
        gates: this.gates(now),
        scoreMul: mergeScoreMul(
          this.scoreMul(),
          temperScoreMul(this.temperCtx(now)),
          flavourScoreMul(sp.id, this.flavour, now, (id) => sp.behaviours.find((b) => b.id === id)?.kind),
        ),
      },
      this.memory,
      Math.random,
    );
    // the social director: maybe a joint behaviour with a pet nearby instead of this solo pick (SPEC §3.3)
    if (this.hh && pick.def.id !== IDLE_BEHAVIOUR.id && this.hh.offerJoint(this.petId, pick.def.id, pick.score, now)) return null;
    if (pick.def.id !== IDLE_BEHAVIOUR.id) this.memory = recordPick(this.memory, pick.def.id, now);
    if (isFlavour(sp.id, pick.def.id)) this.flavour = recordFlavour(this.flavour, now, pick.def.kind);
    if ((pick.def.kind === 'setPiece' || pick.def.kind === 'rare') && can(this.budget, 'setPiece', this.gates(now), now)) {
      this.budget = spend(this.budget, 'setPiece', now);
    }
    // Under DND the wander distance is capped at 100 px by never allowing travel (see travelAllowed).
    if (pick.def.sound && this.soundsAllowed(now) && can(this.budget, 'sound', this.gates(now), now)) {
      this.budget = spend(this.budget, 'sound', now);
      const delay = this.behaviourSound(sp.id, pick);
      const id = pick.def.id;
      // the kangaroo's joey peeks out a beat later and may squeak (rate-limited; rides on this behaviour's sound budget)
      if (sp.id === 'kangaroo' && JOEY_PEEK_DELAY_MS[id] !== undefined) {
        setTimeout(() => {
          if (this.state.behaviour?.id === id) this.joeySqueak(Date.now());
        }, Math.max(delay + 200, JOEY_PEEK_DELAY_MS[id]!));
      }
    }
    if (pick.def.line && can(this.budget, 'bubble', this.gates(now), now) && (this.hh?.mayBubble(now) ?? true)) {
      this.budget = spend(this.budget, 'bubble', now);
      this.sayLine(pick.def.line);
    }
    // A variant that sneezes gets the species' sneeze clip (dog/sneeze, dragon/sneeze_puff) at 60% of the run.
    const variant = pick.def.variants[pick.variant] ?? '';
    if (/sneez/i.test(variant) && CLIP_FOR[sp.id]?.sneeze && this.soundsAllowed(now)) {
      const id = pick.def.id;
      setTimeout(() => {
        if (this.state.behaviour?.id === id) this.playSfxId('sneeze');
      }, pick.durationMs * 0.6);
    }
    const loop = BEHAVIOUR_LOOP[sp.id]?.[pick.def.id];
    if (loop) {
      const id = pick.def.id;
      setTimeout(() => {
        if (this.state.behaviour?.id === id) this.startLoop(loop, pick.durationMs);
      }, 400);
    }
    this.behaviourFx(sp.id, pick);
    return pick;
  }

  /**
   * A behaviour's sound, `sound.at` of the way in: its species' own clip (BEHAVIOUR_SFX: the duck's panic run, the
   * cat's chatter) or the generic sound id. Returns the delay. The caller has checked the budget and the mute.
   */
  private behaviourSound(species: string, pick: BehaviourPick): number {
    if (!pick.def.sound) return 0;
    const delay = Math.max(0, pick.def.sound.at * pick.durationMs);
    const id = pick.def.id;
    const own = BEHAVIOUR_SFX[species]?.[id];
    setTimeout(() => {
      if (this.state.behaviour?.id !== id) return;
      if (own) this.playSfxId(own, 2);
      else this.sfx(pick.def.sound!.id, 2);
    }, delay);
    return delay;
  }

  /** A signature's own effect (the dragon's fire puff, the frog's fly, the cat's cup), part-way into the behaviour. */
  private behaviourFx(species: string, pick: BehaviourPick): void {
    if (species === 'cockatoo' && pick.def.id === 'topHang') this.cockatooHang();
    const fx = BEHAVIOUR_FX[species]?.[pick.def.id];
    if (!fx) return;
    const id = pick.def.id;
    setTimeout(() => {
      if (this.state.behaviour?.id === id && !this.shy) this.sendTrick({ id: fx.trick, seed: Math.random() });
    }, Math.max(0, fx.at * pick.durationMs));
  }

  /** What the temperament gates need that the chooser cannot see (behaviour/temperament.ts). */
  private temperCtx(now: number): TemperCtx {
    const s = this.store.get();
    const ic = this.hh?.interruptState(now);
    return {
      species: this.species(),
      level: s.temperament,
      activity: this.activity.activity,
      fullscreen: ic?.fullscreen ?? false,
      meeting: ic?.meeting ?? false,
      otherBigMove: this.hh?.otherBigMove(this.petId) ?? false,
      kidMode: s.kidMode,
      sinceFedMs: now - this.lastFedAt,
    };
  }

  /** A big signature move (a flight, zoomies) is under way: the household lets only one pet do that at a time. */
  bigMoveActive(): boolean {
    const st = this.state;
    if (isFlying(st)) return true;
    const id = st.behaviour?.id;
    return !!id && (st.mode === 'trick' || st.mode === 'walk') && isBigMove(this.species(), id);
  }

  /**
   * A flight in the air must come down when it may no longer go on: quiet, quiet hours, shy, a meeting or full screen
   * starting mid-flight. Cancelling drops the pet softly (fall physics) where it is.
   */
  private groundIfNeeded(now: number): void {
    if (!isFlying(this.state)) return;
    const ic = this.hh?.interruptState(now);
    // a Fly trick the user asked for is not a personality move: "Personality: off" does not ground it
    const asked = !!getTrick(this.state.trick?.id ?? '')?.flight;
    if (this.dnd(now) || this.quietHours(now) || this.shy || ic?.meeting || ic?.fullscreen || (!asked && this.store.get().temperament === 'off')) this.act({ type: 'cancelTrick' });
  }

  /**
   * Dev only: PERCH_DEBUG_TEMPER=<behaviour id>[,<id>…] plays those behaviours in turn (each pet the ones its species
   * has), one every ~12 s (PERCH_DEBUG_TEMPER_MS), skipping budget and activity, with their sounds (preview clips).
   */
  private debugTemper(now: number): void {
    const list = (process.env.PERCH_DEBUG_TEMPER ?? '').split(',').filter((x) => this.speciesDef()?.behaviours.some((b) => b.id === x));
    if (list.length === 0 || app.isPackaged) return;
    // stagger the pets of a household (1.5 s apart), so their moments and sounds take turns
    if (this.debugTemperN === 0 && !this.debugTemperStaggered) {
      this.debugTemperStaggered = true;
      this.debugTemperAt += Math.max(0, this.hh?.all().indexOf(this) ?? 0) * 1500;
    }
    if (now < this.debugTemperAt) return;
    const id = list[this.debugTemperN % list.length]!;
    const st = this.state;
    const walking = st.mode === 'walk' && !!st.behaviour && !st.behaviour.id.startsWith('scripted:');
    if (st.mode !== 'idle' && st.mode !== 'sit' && !walking) return;
    if (this.hh?.holds(this.petId)) return;
    const def = this.speciesDef()?.behaviours.find((b) => b.id === id);
    if (!def) return;
    this.debugTemperAt = now + (Number(process.env.PERCH_DEBUG_TEMPER_MS) || 12_000);
    this.debugTemperN++;
    const pick: BehaviourPick = { def, variant: 0, durationMs: Math.round((def.durationMs[0] + def.durationMs[1]) / 2), score: 1 };
    this.act({ type: 'behave', pick });
    this.behaviourFx(this.species(), pick);
    if (this.soundsAllowed(now)) this.behaviourSound(this.species(), pick);
  }

  private env(displays: DisplayInfo[] = this.overlays.displays(), now = Date.now()): PetEnv {
    const s = this.store.get();
    const { width, height } = this.dims();
    const speeds = speedsFor(s.speed, s.size);
    const sp = this.speciesDef();
    const walkMul = sp?.locomotion.walkSpeedMul ?? 1;
    const runMul = sp?.locomotion.runSpeedMul ?? 1;
    const rm = this.reducedMotion();
    return {
      displays,
      width,
      height,
      walkSpeed: speeds.walkSpeed * walkMul * (rm ? 0.6 : 1),
      runSpeed: speeds.runSpeed * runMul,
      walkAround: s.walkAround,
      sleepWhenIdle: (s.sleepWhenIdle || this.quietHours(now)) && !this.demo,
      idleToSleepMs: this.quietHours(now) ? QUIET_WAKE_MS : s.idleToSleepMinutes * 60_000,
      chaseCursor: s.chaseCursor && !this.demo && !this.dnd(now),
      cursor: this.petCursor(displays),
      paused: s.paused || this.suspended,
      choose: this.demo ? undefined : (st, nowMs) => this.choose(nowMs),
      // one idle poll for the household: a companion uses the lead's, so it does not nap while you work
      systemIdleMs: this.quietHours(now) ? undefined : this.hh && !this.isLead() ? this.hh.lead.idleMsValue() : this.systemIdleMs,
      travelAllowed: this.travelAllowed(now),
      focus: this.focusing(),
      nowMs: now,
      ledges: this.windowLedges(displays, now),
      species: sp?.id,
      flightScale: flightScale(s.temperament),
    };
  }

  /**
   * "Perch on windows": the window ledges for the state machine. undefined = off for now (the setting, no window
   * positions on this system, shy): a perched pet drops. null = on, waiting for a fresh snapshot: a perched pet holds.
   * The watcher is polled only while this pet is awake, visible and not paused (a perched pet never sleeps).
   */
  private windowLedges(displays: DisplayInfo[], now: number): Ledge[] | null | undefined {
    const s = this.store.get();
    if (!s.perchOnWindows || this.shy || !windowWatch.available()) return undefined;
    if (!s.paused && !this.suspended && this.state.mode !== 'sleep') windowWatch.want(now, now - this.rideMovedAt < RIDE_FAST_MS ? RIDE_POLL_MS : POLL_MS);
    const snap = windowWatch.latest(now);
    if (!snap) return windowWatch.alive() ? null : undefined;
    const c = this.ledgeCache;
    if (!c || c.snap !== snap || c.displays !== displays) this.ledgeCache = { snap, displays, ledges: ledgesFrom(snap.windows, displays) };
    return this.ledgeCache!.ledges;
  }

  /**
   * "Perch on windows": now and then the pet hops onto the frontmost window (walking below it first), and after a
   * while hops down again. Never while travel is off (quiet, reduced motion, cursor politeness), in quiet hours, or
   * while a household script, game or treat owns the pet; a script that starts while it is up there brings it down.
   */
  private perchTick(now: number, env: PetEnv): void {
    const on = env.ledges !== undefined;
    if (on && !this.perchWasOn) this.nextHopAt = now + 4000; // just switched on: the first hop comes soon
    this.perchWasOn = on;
    if (!on) return;
    const st = this.state;
    const busy = !!this.hh?.holds(this.petId) || this.pendingFeed !== null;
    if (st.perch) {
      this.hopWalkUntil = 0;
      if (st.mode === 'drag' || st.mode === 'fall') return;
      if (busy) {
        this.act({ type: 'hopDown' });
        return;
      }
      if (!this.hopDownAt) this.hopDownAt = now + 90_000 + Math.random() * 150_000;
      if (now >= this.hopDownAt && (st.mode === 'idle' || st.mode === 'sit') && env.travelAllowed !== false) {
        this.hopDownAt = 0;
        this.nextHopAt = now + 60_000 + Math.random() * 120_000;
        // the lyrebird glides down rather than hopping
        if (!this.lyreFly('glideDown', env)) this.act({ type: 'hopDown' });
      }
      return;
    }
    this.hopDownAt = 0;
    if (!env.ledges || busy || env.paused || env.travelAllowed === false || this.quietHours(now)) return;
    if (st.mode !== 'idle' && st.mode !== 'sit') return;
    // walked below its window for a hop: leap as soon as it is there
    if (now >= this.hopWalkUntil) {
      if (!this.nextHopAt) this.nextHopAt = now + 20_000 + Math.random() * 60_000;
      if (now < this.nextHopAt) return;
    }
    this.nextHopAt = 0;
    this.hopWalkUntil = 0;
    const plan = planHop(st, env);
    if (!plan) {
      this.nextHopAt = now + 15_000;
      return;
    }
    // the lyrebird flutter-hops up to it, branch by branch, instead of one leap
    if (plan.reach && this.lyreFly('roost', env, { ledge: { left: plan.x, right: plan.x, y: plan.ledge.y } })) return;
    this.act({ type: 'hop' });
    if (this.state.mode === 'walk') this.hopWalkUntil = now + 25_000;
  }

  /**
   * Echo's own flights outside the chooser (research: a weak flier): the flutter-hop climb onto a window top, the long
   * glide down off one, the startled burst when tapped hard. A planned path the state machine follows (it may end on
   * the ledge); false when it cannot fly now (another species, reduced motion, held or falling). The caller checks
   * travel: the window flights only go when travel is allowed, the startle also when the cursor is right there.
   */
  private lyreFly(style: 'roost' | 'glideDown' | 'burst', env: PetEnv, opts: { ledge?: { left: number; right: number; y: number }; away?: 1 | -1 } = {}): boolean {
    if (this.species() !== 'lyrebird' || this.reducedMotion() || env.paused) return false;
    const st = this.state;
    if (st.mode === 'drag' || st.mode === 'fall' || st.mode === 'sleep' || isFlying(st)) return false;
    const d = findDisplay(env.displays, st.displayId);
    if (!d) return false;
    const b = flightBounds(d, env.width, env.height);
    const path = planFlight(style, { x: st.x, y: st.y }, b, Math.random, { scale: env.flightScale ?? 1, petHeight: env.height, ledge: opts.ledge ?? null, away: opts.away });
    if (path.length === 0) return false;
    const speedMul = flightSpec('lyrebird', 'perchFlight')?.speedMul ?? 1.3;
    this.act({ type: 'fly', id: `lyre:${style}`, anim: 'fly', path, calm: 'flap', speedMul, endOnPath: true });
    return isFlying(this.state);
  }

  /** The last cursor sample (household: the companions read the lead's). */
  cursorSample(): { x: number; y: number } | null {
    return this.cursor;
  }

  private sampleCursor(now: number): void {
    const s = this.store.get();
    if (s.paused || this.demo) {
      this.cursor = null;
      return;
    }
    if (this.hh && !this.isLead() && !this.state.chasing) {
      // one cursor sample for the household (SPEC §5.2): the lead's
      this.cursor = this.hh.cursor();
      return;
    }
    const interval = this.state.chasing ? FAST_TICK_MS : 500;
    if (now - this.cursorSampledAt < interval) return;
    this.cursorSampledAt = now;
    try {
      const p = screen.getCursorScreenPoint();
      this.cursor = { x: p.x, y: p.y };
      // Curiosity spike on a cursor jump > 600 px within 200 ms (max once per 30 s), on the pet's display only: moving
      // the cursor to or across another display is not something the pet saw.
      const displays = this.overlays.displays();
      const seen = (q: { x: number; y: number }) => cursorOnDisplay(displays, this.state.displayId, q) !== null;
      if (
        this.cursorPrev &&
        now - this.cursorPrev.at <= 200 &&
        seen(p) &&
        seen(this.cursorPrev) &&
        Math.hypot(p.x - this.cursorPrev.x, p.y - this.cursorPrev.y) > 600 &&
        now - this.curiositySpikeAt > 30_000
      ) {
        this.curiositySpikeAt = now;
        this.needs = applyNeedEffects(this.needs, { curiosity: 0.15 });
      }
      this.cursorPrev = { x: p.x, y: p.y, at: now };
    } catch {
      this.cursor = null;
    }
  }

  /** Banjo shadow-boxes a cursor lingering beside him: rare (a long cooldown, the setPiece budget), never when busy. */
  private cursorSparTick(now: number): void {
    if (now - this.cursorSparAt < 500) return;
    this.cursorSparAt = now;
    const s = this.store.get();
    const m = this.state.mode;
    const allowed =
      !s.paused &&
      !this.demo &&
      !this.shy &&
      (m === 'idle' || m === 'sit') &&
      !this.state.trick &&
      !(this.hh?.holds(this.petId) ?? false) &&
      !this.reducedMotion() &&
      !this.dnd(now) &&
      !this.quietHours(now) &&
      !this.focusing() &&
      can(this.budget, 'setPiece', this.gates(now), now);
    const { width, height } = this.dims();
    const r = stepCursorSpar(this.cursorSpar, { now, cursor: this.petCursor(), pet: { x: this.state.x, y: this.state.y, width, height }, allowed }, Math.random);
    this.cursorSpar = r.state;
    if (!r.fire) return;
    this.budget = spend(this.budget, 'setPiece', now);
    this.face(r.fire);
    if (!this.startTrick('cursorspar')) return;
    // a sparring chuff as he squares up (his own voice, on the sound budget)
    if (this.soundsAllowed(now) && can(this.budget, 'sound', this.gates(now), now)) {
      this.budget = spend(this.budget, 'sound', now);
      this.playSfxId('roo-chuff', 2);
    }
  }

  private pollActivity(now: number): void {
    if (now - this.idlePolledAt < IDLE_POLL_MS) return;
    this.idlePolledAt = now;
    let idleSec = 0;
    try {
      idleSec = powerMonitor.getSystemIdleTime();
    } catch {
      this.systemIdleMs = undefined;
      return;
    }
    this.systemIdleMs = idleSec * 1000;
    this.updateActivity(idleSec, now);
  }

  private updateActivity(idleSec: number, now: number): void {
    const prev = this.activity;
    const next = classifyActivity(prev, idleSec, now);
    this.activity = next;
    if (prev.activity === next.activity && !(next.activity === 'active' && this.state.mode === 'sleep')) return;
    const asleep = this.state.mode === 'sleep';
    const g = returnGreeting(prev, next, now, { asleep, lastMorningDay: this.lastMorningDay, lastWelcomeBackAt: this.lastWelcomeBackAt });
    if (g !== null && g !== undefined) this.hh?.onUserReturn(now);
    if (g === 'morning' || g === 'welcomeBack') {
      if (asleep && !this.quietHours(now)) this.wake();
      this.greet(g, now);
    } else if (g === 'wake' && asleep && !this.quietHours(now) && !this.store.get().sleepWhenIdle) {
      this.wake();
    }
  }

  /** Falling: the window top it will come down on ("Perch on windows"), else its display's floor; null otherwise. */
  private groundBelow(st: PetState, displays: DisplayInfo[], env: PetEnv): number | null {
    if (st.mode !== 'fall') return null;
    const d = displays.find((x) => x.id === st.displayId);
    if (!d) return null;
    return fallGroundY(st, d, env);
  }

  /**
   * The first-run arrival (src/shared/first-hello.ts): on the first tick a brand-new pet is lifted a little above the
   * floor and held there until its overlay has loaded, then it drops and lands with the throw landing. Under reduced
   * motion, in full screen, a meeting, Quiet or a pause it just appears on the floor.
   */
  private arrivalTick(now: number, displays: DisplayInfo[]): void {
    const d = displays.find((x) => x.id === this.state.displayId);
    const s = this.store.get();
    const ctx = {
      reducedMotion: this.reducedMotion(),
      fullscreen: this.hh?.isFullscreen() ?? false,
      meeting: this.isRecording() || this.shy !== null,
      quiet: this.dnd(now) || this.quietHours(now) || s.paused || this.suspended,
    };
    if (this.arrival === 'waiting') {
      const y = d && this.state.mode === 'fall' ? arrivalStartY(d, this.dims().height, ctx) : null;
      if (y === null) {
        this.arrival = null;
        return;
      }
      this.state = { ...this.state, y, vx: 0, vy: 0 };
      this.arrival = 'holding';
    }
    if (this.overlays.isReady(this.state.displayId)) this.arrivalReadyAt ??= now;
    const ready = this.arrivalReadyAt !== null && now - this.arrivalReadyAt >= ARRIVAL_AFTER_READY_MS;
    if (!ready && now - this.startedAt <= ARRIVAL_GIVE_UP_MS) return;
    // a meeting or full screen found while it was held (those watches report after launch): no drop, it settles
    if (d && arrivalStartY(d, this.dims().height, ctx) === null) {
      this.state = { ...this.state, y: floorY(d), vx: 0, vy: 0 };
      this.arrival = null;
      return;
    }
    this.arrival = 'falling';
  }

  /**
   * The first-run introduction (src/shared/first-hello.ts), checked about once a second: a wave and "Hi, I'm <name>!"
   * a few seconds after a brand-new pet appears, then once where the toys live (a minute later, or just after the
   * first tap), then once, 90 s later, that it can be thrown, squished and petted (skipped if it was already picked
   * up). Never during a meeting, Quiet, quiet hours, full screen, a pause or asleep: it waits instead.
   */
  private introTick(now: number): void {
    this.introCheckAt = now + 1000;
    const s = this.store.get();
    if ((this.intro === 'hint' || this.intro === 'gestures') && this.introHintAt === null) this.introHintAt = now + INTRO_HINT_AFTER_TAP_MS * 4; // relaunched in between
    const gatesOpen =
      !this.dnd(now) && !this.quietHours(now) && !s.paused && !this.suspended && !(this.hh?.isFullscreen() ?? false) && !this.isRecording() && this.state.mode !== 'sleep' && this.state.mode !== 'drag';
    const r = introStep(this.intro, { now, startedAt: this.startedAt, hintAt: this.introHintAt, gatesOpen, bubbles: s.speechBubbles });
    if (r.stage === this.intro) return;
    this.intro = r.stage;
    if (r.say === 'hello') {
      this.introHintAt = now + INTRO_HINT_DELAY_MS;
      this.lastMorningDay = localDay(now);
      this.playReaction('greet', now);
      this.say({ text: introLine(this.petName()) });
    } else if (r.say === 'hint') {
      this.introHintAt = now + INTRO_GESTURES_DELAY_MS;
      this.say({ text: toysHintLine(process.platform) });
    } else if (r.say === 'gestures') {
      this.say({ text: gesturesHintLine() });
    }
    // written at once (three times ever): a quit before the next save must not bring the hello back
    this.persist(now, true);
  }

  /**
   * The greeting: wave + a morning / welcomeBack line. At most 1 morning a day, 1 welcomeBack per 2 h. At launch
   * (no kind) only the first launch of the day greets: with a morning line from 04:00 to noon, a welcomeBack line
   * later on (a 9 pm launch never hears "Good morning!"). A brand-new pet introduces itself instead (introTick).
   */
  private greet(kind?: 'morning' | 'welcomeBack', now = Date.now()): void {
    const today = localDay(now);
    const h = new Date(now).getHours();
    const launch = !kind;
    if (!kind) {
      const g = launchGreeting(h, { today, lastMorningDay: this.lastMorningDay, now, lastWelcomeBackAt: this.lastWelcomeBackAt, welcomeGapMs: WELCOME_BACK_GAP_MS, introducing: this.intro !== 'done' });
      // 'skip': the hello is today's greeting; a morning line on top of it would be two hellos
      if (g === 'skip') this.lastMorningDay = today;
      if (g === null || g === 'skip') return;
      kind = g;
    }
    if (kind === 'morning' || launch) this.lastMorningDay = today;
    if (kind === 'welcomeBack') this.lastWelcomeBackAt = now;
    if (this.dnd(now) || this.quietHours(now)) return;
    this.needs = applyNeedEffects(this.needs, { affection: -0.1 });
    if ((kind === 'morning' || launch) && this.seasonGreet(now, kind)) return;
    // coming back after a while: the species' own welcome (a cat's trill, a guinea pig's run of wheeks, a penguin's haw)
    const welcome = kind === 'welcomeBack' ? WELCOME_SFX[this.species()] : undefined;
    this.playReaction('greet', now, !!welcome);
    if (welcome && this.soundsAllowed(now)) setTimeout(() => this.playSfxId(welcome, 1), 250);
    this.sayLine(kind);
  }

  // ---------- seasons (src/shared/seasons) ----------

  /** Today's season for this pet (its birthday included unless `withBirthday` is false), or null. */
  season(now: number, withBirthday = true): SeasonView | null {
    const s = this.store.get();
    let tz: string | undefined;
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      tz = undefined;
    }
    const inst = this.inst();
    const pet = withBirthday ? { addedAt: inst.addedAt, dates: inst.dates, memorial: inst.profile?.memorial === true } : undefined;
    return seasonView(new Date(now), { enabled: s.seasonalEvents, hemisphere: resolveHemisphere(s.hemisphere, tz), pet });
  }

  /**
   * A pet's own day starting: a party (the hat is the overlay's, for the trick) with the species' happy sound, or on a
   * memorial pet's day the soft glow only, with no sound and nothing that reads as a party.
   */
  private petDayStart(view: SeasonView, rm: boolean): void {
    if (view.events[0] === 'remembrance') {
      // the glow is light, not motion: shown under reduced motion too, as a still, quiet moment
      this.startTrick('remembrance', false);
      return;
    }
    if (rm) this.playReaction('greet', Date.now());
    else this.startTrick(view.trick, false);
    // the party's own sound: the species' welcome hello (a trill, a run of wheeks, a playful pant), a beat in
    const happy = WELCOME_SFX[this.species()] ?? SPECIES_CALL[this.species()];
    if (happy && this.soundsAllowed(Date.now())) setTimeout(() => this.playSfxId(happy, 1), 400);
  }

  /**
   * The first hello of an event day: the event's trick (not under reduced motion) and a season greeting instead of
   * the usual wave. A pet whose birthday it is does its own birthday trick; otherwise only the lead performs, so two
   * pets never fire at once. False when no event is on (the caller greets as usual).
   */
  private seasonGreet(now: number, fallback: 'morning' | 'welcomeBack' = 'morning'): boolean {
    const mine = this.season(now);
    if (!mine) return false;
    const rm = this.reducedMotion();
    const own = mine.day ? mine.events[0] : null;
    if (own && PET_DAY_SETS.has(own)) this.petDayStart(mine, rm);
    else if (rm || this.memorial()) this.playReaction('greet', now); // a remembered pet never throws confetti
    else this.startTrick(mine.trick, false);
    // said over the trick: no action of its own (an action would replace the trick's hold)
    if (!this.seasonLine('greet', mine, primarySets(mine), rm) && own !== 'remembrance') this.sayLine(fallback);
    // a companion's own day (birthday, came home, remembrance): it has its moment too, a little later
    for (const pc of this.hh?.companions() ?? []) {
      const theirs = pc.season(now);
      const set = theirs?.day ? theirs.events[0] : null;
      if (!theirs || !set || !PET_DAY_SETS.has(set)) continue;
      setTimeout(() => pc.companionDay(theirs, rm), 2500);
    }
    return true;
  }

  /** A companion's own day, a moment after the lead's hello (same rules as the lead's). */
  companionDay(view: SeasonView, rm: boolean): void {
    this.petDayStart(view, rm);
    this.seasonLine('greet', view, [view.events[0]], rm);
  }

  /**
   * Say a season line for the moment (same gates as sayLine) from `sets` (default: every active set). `act` false
   * drops the line's action (said over a running trick). False when nothing was said.
   */
  seasonLine(trigger: SeasonTrigger, view: SeasonView | null = this.season(Date.now()), sets?: readonly SeasonSet[], act = true): boolean {
    if (!view) return false;
    const s = this.store.get();
    if (!s.speechBubbles) return false;
    const now = Date.now();
    if (this.dnd(now) || this.quietHours(now)) return false;
    // a 9 pm greeting never opens with "Morning!"
    // a remembrance day speaks only from the small shared set, never a species' party lines
    const own = view.events[0] === 'remembrance' ? remembrancePool(view.day?.of) : null;
    if (own && !(sets ?? view.sets).includes('remembrance')) return false;
    const base = own ?? seasonPool(this.species());
    const pool = trigger === 'greet' && !own ? fitsHour(base, new Date(now).getHours()) : base;
    const line = pickSeasonLine(pool, { sets: sets ?? view.sets, trigger, bodyMood: this.mood(), kidMode: s.kidMode }, this.seasonRecent, { ...this.slots(), time_of_day: '' }, Math.random);
    if (!line) return false;
    this.seasonRecent = [...this.seasonRecent, line.id].slice(-12);
    this.perform(line.say, act ? line.action : 'none', null, line.emoji);
    return true;
  }

  /**
   * Local midnight on 1 January, seen by the once-a-minute season check (no timer of its own): the lead counts the
   * new year in with the countdown trick (not under reduced motion) and a New Year line. DND, quiet hours and the
   * speech-bubble switch are respected by seasonLine; nothing happens if the app wakes later in the day.
   */
  private newYearMidnight(now: number): void {
    if (!isNewYearMidnight(new Date(now))) return;
    const view = this.season(now, false);
    if (!view?.events.includes('newyear')) return;
    if (this.dnd(now) || this.quietHours(now)) return;
    if (!this.reducedMotion() && !this.memorial()) this.startTrick('countdown', false);
    else this.playReaction('greet', now);
    if (can(this.budget, 'bubble', this.gates(now), now) && this.seasonLine('trick', view, ['newyear'], false)) this.budget = spend(this.budget, 'bubble', now);
  }

  /** While an event is on, Random sometimes picks its trick (never when Random is turned off for it). */
  private seasonTrickPick(): string | null {
    if (this.reducedMotion()) return null;
    const view = this.season(Date.now());
    if (!view || Math.random() >= 0.2) return null;
    // a remembrance day is a moment, not a trick to repeat
    if (view.events[0] === 'remembrance' || this.memorial()) return null;
    // not again while it's one of the last few tricks
    if (this.recentTricks.includes(view.trick)) return null;
    return this.disabledForRandom().includes(view.trick) ? null : view.trick;
  }

  // ---------- tick loop ----------

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick(), ms);
  }

  /** One scheduler step. A throw anywhere inside must not stop the loop (review M8): log, reschedule slowly. */
  private tick(): void {
    try {
      this.tickInner();
    } catch (err) {
      console.error('[perch] tick failed:', err);
      this.schedule(SLOW_TICK_MS);
    }
  }

  private tickInner(): void {
    const now = Date.now();
    const raw = now - this.lastTick;
    // the state machine steps at most 250 ms at once; needs and ruffle drift by the real time, so a 1 Hz tick
    // (asleep) or a 5 s tick (paused, shy) does not slow them down
    const dt = Math.min(250, raw);
    const driftDt = Math.min(HIDDEN_TICK_MS * 1.5, raw);
    this.lastTick = now;
    if (this.state.mode === 'drag' && now - this.lastDragAt > DRAG_STALE_MS) {
      console.warn('[perch] drag lost its release; dropping the pet');
      this.handleGesture({ type: 'dragEnd', x: this.state.x, y: this.state.y, vx: 0, vy: 0 });
    }
    const s = this.store.get();
    this.sampleCursor(now);
    if (this.species() === 'kangaroo') this.cursorSparTick(now);
    if (!this.demo && this.isLead()) this.pollActivity(now);
    if (!this.demo && this.intro !== 'done' && now >= this.introCheckAt) this.introTick(now);

    // Needs drift, ruffle decay, day rollover.
    const sp = this.speciesDef();
    const asleep = this.state.mode === 'sleep';
    this.needs = driftNeeds(this.needs, driftDt, asleep, sp?.needRateMul ?? {});
    this.ruffle = decayRuffle(this.ruffle, driftDt);
    const today = localDay(now);
    if (this.memory.day !== today) this.memory = { ...this.memory, playsToday: {}, day: today };

    const displays = this.overlays.displays();
    this.reconcileLayout(displays);
    this.groundIfNeeded(now);
    if (process.env.PERCH_DEBUG_TEMPER) this.debugTemper(now);
    const env = this.env(displays, now);
    if (this.arrival === 'waiting' || this.arrival === 'holding') this.arrivalTick(now, displays);
    const before = this.state;
    // held in the air until its overlay can show the drop
    const { state, events } = this.arrival === 'holding' ? { state: this.state, events: [] } : step(this.state, dt, env);
    this.state = state;
    // picked up mid-drop: that is no longer the arrival
    if (this.arrival === 'falling' && state.mode === 'drag') this.arrival = null;
    // a lyrebird flight just ended (it drops the last hair onto the floor or a window): it lands with a plik
    if (isFlying(before) && state.mode === 'fall' && this.species() === 'lyrebird') this.lyreLanding = true;
    if (state.mode === 'drag') this.lyreLanding = false;
    this.flyLandingStep(before, state, now);
    this.fallGround = this.groundBelow(this.state, displays, env);
    if (before.perch && state.perch && (before.perch.winX !== state.perch.winX || before.perch.y !== state.perch.y)) this.rideMovedAt = now;
    if (before.mode !== 'sleep' && state.mode === 'sleep') this.hist('nap');
    // the floor is shared: a new wander/patrol target that would settle on another pet moves aside (SPEC §2.1)
    const nb = state.behaviour;
    if (this.hh && state.mode === 'walk' && nb && !nb.id.startsWith('scripted:') && state.walkTargetX !== null && (before.behaviour?.id !== nb.id || before.behaviour?.startedAt !== nb.startedAt)) {
      const x = this.hh.apart(this.petId, state.walkTargetX);
      if (x !== state.walkTargetX) this.state = { ...state, walkTargetX: x, facing: x >= state.x ? 1 : -1 };
    }
    this.onBehaviourChange(before, this.state, now);
    if (this.pendingFeed && before.trick?.id === 'treat' && before.trick.phase === 1 && (state.trick?.id !== 'treat' || state.trick.phase !== 1)) {
      this.onTreatReached(now);
    }
    for (const ev of events) {
      if (ev.type === 'unperched') {
        // its window closed, minimised or moved away under it: the fall ends with the landing thump
        this.windowFall = ev.reason === 'gone' || ev.reason === 'off';
      } else if (ev.type === 'landed') {
        const arrived = this.arrival === 'falling';
        if (arrived) this.arrival = null;
        if (this.lyreLanding) {
          // the soft landing after a glide: the rig flicks the tail; the voice is a plik
          this.lyreLanding = false;
          if (this.soundsAllowed(now) && !this.shy) this.playSfxId('lyre-plik', 1);
        }
        if (this.flyLanding?.ended) this.flyLanded(now);
        const landed = this.routeInteraction({ kind: 'landed', impact: ev.impact }, now);
        // a thrown pet lands with its body's sound (thump, splat, flap); the land animation is unchanged
        if (landed.reaction) {
          this.playSoundOf('throwLand', now);
          // thrown near another pet: it looks over, and a close landing can start a game (household.ts)
          this.hh?.onThrowLanded(this.petId, now);
          if (landed.reaction === 'throwLand' && this.species() === 'kangaroo') this.kangarooBoing(now, ev.impact >= ROUGH_LANDING_IMPACT);
        }
        // the first-run arrival lands like a throw
        else if (arrived) this.playReaction('throwLand', now);
        // fell off a window that closed or went away: the same landing as a throw (pose + its sound)
        else if (this.windowFall && !this.shy) this.playReaction('throwLand', now);
        this.windowFall = false;
        if (!this.interactions.airborneThrow && ev.impact >= ROUGH_LANDING_IMPACT && !this.reducedMotion()) {
          this.sendTrick({ id: 'shake', seed: Math.random() });
        }
      } else if (ev.type === 'woke') {
        this.awakeSince = now;
      } else if (ev.type === 'trick-done' && this.currentReaction?.key && this.pendingThen && now >= this.pendingThen.at) {
        const next = this.pendingThen.key;
        this.pendingThen = null;
        this.playReaction(next as ReactionKey, now);
      }
    }
    if (this.pendingThen && now >= this.pendingThen.at && this.state.mode !== 'trick') {
      const next = this.pendingThen.key;
      this.pendingThen = null;
      this.playReaction(next as ReactionKey, now);
    }

    // Bonk recovery (after a faint, or 4 s with no taps).
    const rec = tickInteractions(this.interactions, now);
    if (rec.out) {
      this.interactions = rec.state;
      this.applyReaction(rec.out, now);
    }

    if (this.walkIn) this.walkInTick(env);
    this.perchTick(now, env);
    this.publish();
    if (now - this.positionSavedAt > 10_000 && !isActive(this.state)) {
      this.positionSavedAt = now;
      const pos = { x: this.state.x, y: this.state.y, displayId: this.state.displayId };
      if (this.hh) this.hh.savePosition(this.petId, pos);
      else this.store.update({ petPosition: pos });
    }
    this.ambient(now, env.paused);
    this.lyreTick(now, env.paused);
    this.cockatooTick(now, env.paused);
    if (!this.demo) {
      if (this.isLead()) this.maybeBatch(now, s);
      this.persist(now);
    }
    // the household's director, attention ladder, games and break offers ride on the lead's tick (no timer of their own)
    let hhMs: number | null = null;
    if (this.hh && this.isLead()) hhMs = this.hh.tick(now);
    let ms = tickInterval({ paused: env.paused, shy: !!this.shy, asleep: this.state.mode === 'sleep', active: isActive(this.state) }, this.travelTick(env) ?? fastTickMs(this.powerProfile));
    // riding a window that is being moved: keep up with it
    if (this.state.perch && now - this.rideMovedAt < RIDE_FAST_MS) ms = Math.min(ms, fastTickMs(this.powerProfile));
    ms = hhMs !== null ? Math.min(ms, hhMs) : ms;
    // the quiet cadences land on a shared wall-clock grid, so every pet's tick and the pointer rescue wake main together
    // (Date.now() here, not the tick's start: setTimeout counts from now, after the tick's work)
    this.schedule(ms === SLOW_TICK_MS || ms === QUIET_TICK_MS ? quietTickDelay(Date.now(), ms) : ms);
  }

  /** The tick while walking or running on the ground at the travel frame rate; null otherwise (chasing stays fast). */
  private travelTick(env: PetEnv): number | null {
    const st = this.state;
    if ((st.mode !== 'walk' && st.mode !== 'run') || st.chasing) return null;
    const speed = st.mode === 'walk' ? env.walkSpeed : env.runSpeed;
    const stride = strideFor(this.species(), this.dims().height);
    const low = effectiveQuality(this.store.get().quality, this.powerProfile) === 'low';
    return travelTickMs(travelFps(speed, stride > 0 ? speed / stride : 0, animationFor(st), this.powerProfile, low));
  }

  /** Apply a behaviour's pro-rata effects when it ends or is interrupted. */
  private onBehaviourChange(before: PetState, after: PetState, now: number): void {
    const b = before.behaviour;
    if (!b) return;
    if (after.behaviour && after.behaviour.id === b.id && after.behaviour.startedAt === b.startedAt) return;
    const sp = this.speciesDef();
    const def = sp?.behaviours.find((x) => x.id === b.id);
    if (!def) return;
    const played = Math.max(0, now - b.startedAt);
    const frac = b.durationMs > 0 ? Math.min(1, played / b.durationMs) : 1;
    this.needs = applyNeedEffects(this.needs, scaleEffects(def.effects, frac));
    if (sp?.id === 'hamster' && frac >= 0.5) this.onHamsterBehaviourDone(def.id);
    if (BEHAVIOUR_LOOP[sp?.id ?? '']?.[def.id]) this.stopLoop();
    // the dog pants for a few seconds after a zoomies run
    if (sp && isDog(sp.id) && def.kind === 'setPiece' && def.body === 'zoomies' && frac >= 0.5) this.startLoop(DOG_PANT_CLIP, DOG_PANT_MS);
  }

  /** Hamster cheek/stash bookkeeping (design/species-additions §4.1, §4.3): cheekStuff +1, hoard unloads to the stash. */
  private onHamsterBehaviourDone(id: string): void {
    if (id === 'cheekStuff') this.setCheeks(this.cheekFill + 1);
    else if (id === 'hoard') {
      if (this.cheekFill > 0) this.stash = Math.min(STASH_MAX, this.stash + 1);
      this.setCheeks(0);
    }
  }

  /** Clamp and publish a cheek-fill change (the renderer animates between levels). */
  setCheeks(n: number): void {
    const next = Math.max(0, Math.min(CHEEK_MAX, Math.round(n)));
    if (next === this.cheekFill) return;
    this.cheekFill = next;
    this.publish();
  }

  cheeks(): number {
    return this.cheekFill;
  }

  /** Code-side score multipliers the JSON cannot express: the hamster only hoards with something in its cheeks. */
  private scoreMul(): Record<string, number> | undefined {
    if (this.species() !== 'hamster') return undefined;
    if (this.cheekFill < 2) return { hoard: 0 };
    if (this.cheekFill >= CHEEK_MAX) return { hoard: 6, cheekStuff: 0.3 };
    return undefined;
  }

  /**
   * The "still here" idle line, budgeted. Stretch reminders are the household's break offers now
   * (src/shared/attention/refresh.ts, design/attention/SPEC.md §3); without a household the old reminder runs.
   */
  private ambient(now: number, paused: boolean): void {
    if (paused || this.demo || !this.isLead()) return;
    const s = this.store.get();
    const gates = this.gates(now);
    if (!this.hh && s.stretchReminders && now - this.stretchAt > s.stretchIntervalMinutes * 60_000) {
      this.stretchAt = now;
      if (can(this.budget, 'bubble', gates, now)) {
        this.budget = spend(this.budget, 'bubble', now);
        this.say({ text: 'stretch break? shoulders down, jaw loose, look far away for 20 s.', action: 'wave' });
        this.playReaction('greet', now);
        this.lyreBreakPhrase();
      }
    }
    // a new day may start or end an event: the overlay redraws its decoration (one config push a day at most)
    if (now - this.seasonCheckedAt > SEASON_CHECK_MS) {
      this.seasonCheckedAt = now;
      const key = this.season(now, false)?.key ?? '';
      if (key !== this.seasonKeySent) {
        // the first check after launch only records the key (the overlay got today's season with its init)
        const first = this.seasonKeySent === null;
        this.seasonKeySent = key;
        if (!first) this.overlays.broadcastConfig(this.config());
        if (!first) this.newYearMidnight(now);
      }
    }
    const idle = this.state.mode === 'idle' || this.state.mode === 'sit';
    if (idle && this.state.sinceInteractionMs > 40 * 60_000 && this.activity.activity === 'present' && can(this.budget, 'bubble', gates, now) && Math.random() < 0.002) {
      this.budget = spend(this.budget, 'bubble', now);
      if (!(this.seasonKeySent && Math.random() < 0.5 && this.seasonLine('idle'))) this.sayLine('idle');
    }
  }

  private maybeBatch(now: number, s: Settings): void {
    if (now - this.batchPolledAt < BATCH_POLL_MS) return;
    this.batchPolledAt = now;
    if (!s.smartReplies) return;
    let onBattery: boolean | null = null;
    try {
      onBattery = powerMonitor.isOnBatteryPower();
    } catch {
      onBattery = null;
    }
    void this.brain
      .maybeRunBatch({
        smartReplies: s.smartReplies,
        uptimeMs: now - this.sessionStart,
        activity: this.activity.activity,
        systemIdleMs: this.systemIdleMs ?? 0,
        onBattery,
        powerProfile: this.powerProfile,
        quietHours: this.quietHours(now),
        dnd: this.dnd(now),
        species: this.species(),
        bodyMood: this.mood(),
        now,
      })
      .catch((err) => console.warn('[perch] batch failed:', (err as Error).message));
  }

  private publish(force = false): void {
    const snap = this.snapshot();
    const json = JSON.stringify(snap);
    if (!force && json === this.lastSnapshotJson) return;
    this.lastSnapshotJson = json;
    this.overlays.broadcastPet(snap);
  }

  // ---------- inputs ----------

  private act(action: Parameters<typeof apply>[1], log = true): void {
    const { state } = apply(this.state, action, this.env());
    if (log && this.state.mode !== 'sleep' && state.mode === 'sleep') this.hist('nap');
    this.state = state;
    this.publish();
    if (isActive(this.state)) this.schedule(fastTickMs(this.powerProfile));
  }

  private routeInteraction(ev: Parameters<typeof route>[1], now: number): ReactionOut {
    const s = this.store.get();
    const r = route(this.interactions, ev, now, { gentle: gentleFor(s.gentleMode, this.inst().profile), reducedMotion: this.reducedMotion() }, Math.random);
    this.interactions = r.state;
    this.needs = applyNeedEffects(this.needs, r.out.needFx);
    if (r.out.ruffleDelta) this.ruffle = Math.min(1, this.ruffle + r.out.ruffleDelta);
    return r.out;
  }

  handleGesture(g: GestureMessage): void {
    const settings = this.store.get();
    const now = Date.now();
    const drag = g.type === 'dragStart' || g.type === 'dragMove' || g.type === 'dragEnd';
    if (settings.paused && !drag) return;
    // the household hears every touch first: a seeking pet is answered, a hiding pet found, a script let go
    if (this.hh && this.hh.onTouch(this.petId, g.type, now)) return;
    // a tap, grab, squeeze or chat while a patted napper stretches: it is awake now, so it stays up
    if (g.type === 'tap' || g.type === 'doubleTap' || g.type === 'dragStart' || g.type === 'squishStart' || g.type === 'longPress' || g.type === 'chatOpen') this.clearRenap();
    switch (g.type) {
      case 'press':
        // The renderer already squashed 6% within a frame; nothing to do in main.
        break;
      case 'lyreHold':
        // the lyrebird listens, thinks, then sings your voice back: it stays put meanwhile (the overlay draws the pose)
        if (voiceProfile(this.species())) this.hold('listen', Math.min(12_000, Math.max(300, g.value ?? 1500)));
        break;
      case 'dragStart':
        this.dragging = true;
        this.lastDragAt = now;
        // picked up before the gestures hint: they found it, so it never comes
        if (introAfterDrag(this.intro) !== this.intro) {
          this.intro = introAfterDrag(this.intro);
          this.persist(now, true);
        }
        this.act({ type: 'dragStart' });
        this.currentReaction = null;
        break;
      case 'dragMove':
        if (!this.dragging) break; // a late move after the drop (or a lost dragStart): never glue the pet back on
        this.lastDragAt = now;
        this.act({ type: 'dragMove', x: g.x, y: g.y });
        break;
      case 'dragEnd': {
        this.dragging = false;
        this.act({ type: 'dragEnd', vx: g.vx ?? 0, vy: g.vy ?? 0 });
        const out = this.routeInteraction({ kind: 'dragEnd', vx: g.vx ?? 0, vy: g.vy ?? 0 }, now);
        if (out.reaction === 'throwAir') {
          this.currentReaction = { key: 'throwAir', until: now + 3000 };
          this.playSoundOf('throwAir', now);
        }
        break;
      }
      case 'tap':
      case 'doubleTap': {
        this.onStat?.('tap');
        this.hist('tap');
        // the first tap after the hello: the toys hint follows shortly, once the tap's own reaction has played
        if (this.intro === 'hint') this.introHintAt = Math.min(this.introHintAt ?? Infinity, now + INTRO_HINT_AFTER_TAP_MS);
        const wasAsleep = this.state.mode === 'sleep';
        const quiet = this.quietHours(now);
        this.maybeMutedHint(now);
        if (wasAsleep) {
          if (quiet) {
            // Quiet hours: one eye opens, then back to sleep after 3 s.
            this.playReaction('wake', now, true);
            if (this.quietNapTimer) clearTimeout(this.quietNapTimer);
            this.quietNapTimer = setTimeout(() => {
              if (this.quietHours(Date.now()) && this.state.mode !== 'drag') this.nap();
            }, QUIET_WAKE_MS);
            return;
          }
          this.act({ type: 'tap' });
          this.awakeSince = now;
          this.playReaction('wake', now);
          return;
        }
        // Echo flutters off when tapped hard: a tap that catches it in the air is not a reaction (it would drop it)
        if (isFlying(this.state) && this.species() === 'lyrebird') return;
        this.act({ type: 'tap' });
        if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
        const out = this.routeInteraction({ kind: g.type }, now);
        this.applyReaction(out, now, g.type);
        break;
      }
      case 'longPress':
      case 'squishStart':
        if (this.state.mode === 'trick' && this.state.trick?.id === 'squish') break;
        this.act({ type: 'squish', amount: 1 });
        this.routeInteraction({ kind: 'squishStart' }, now);
        this.currentReaction = { key: 'squish', until: now + 60_000 };
        this.playSoundOf('squish', now);
        break;
      case 'squishEnd': {
        // value is held time in ms
        this.act({ type: 'squishEnd' });
        const out = this.routeInteraction({ kind: 'squishEnd', heldMs: g.value ?? 0 }, now);
        this.startTrick('boing');
        if (out.hearts) this.sendTrick({ id: 'hearts', seed: Math.random() });
        this.playSoundOf('squishRelease', now);
        this.currentReaction = { key: 'squishRelease', until: now + 800 };
        if (out.line) this.sayLine(out.line.trigger, out.line.level);
        break;
      }
      case 'longPressEnd':
        // Same release as squishEnd; the router already handled it.
        break;
      case 'rub':
      case 'pet': {
        if (this.rubActiveSince === null) {
          this.rubActiveSince = now;
          // petting a napping pet: a sleepy stretch or a roll-over, never a full wake-up (its purr loop still plays).
          // A beat later, so a belly rub the overlay recognises from the same strokes can roll it over instead.
          if (this.state.mode === 'sleep' && !this.sleepyRubTimer) {
            this.sleepyRubTimer = setTimeout(() => {
              this.sleepyRubTimer = null;
              if (this.state.mode === 'sleep') this.sleepyPat('rub', Date.now());
            }, SLEEPY_RUB_DELAY_MS);
          }
          this.startPettingSound(now);
          this.hist('pet');
        }
        const out = this.routeInteraction({ kind: 'rub', intensity: g.value ?? 0.5, activeMs: now - this.rubActiveSince }, now);
        const touching = !!this.currentReaction && this.currentReaction.key in TOUCH_REACTIONS && this.currentReaction.until > now;
        if (out.reaction === 'petLong') this.playReaction('petLong', now);
        else if (!touching) this.currentReaction = { key: 'petting', until: now + 1500 };
        if (out.nap && !this.quietHours(now)) this.nap();
        if (out.line) this.sayLine(out.line.trigger);
        break;
      }
      case 'rubEnd':
        if (this.rubActiveSince !== null) this.onPetted?.();
        this.rubActiveSince = null;
        if (this.activeLoop && this.activeLoop === PETTING_LOOP[this.species()]) this.stopLoop();
        this.routeInteraction({ kind: 'rubEnd' }, now);
        if (this.currentReaction?.key === 'petting') this.currentReaction = null;
        break;
      case 'headpat':
      case 'bellyRub':
        this.onStroke(g.type, now);
        break;
      case 'chatOpen':
        this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:chat-open');
        this.playReaction('listen', now);
        break;
    }
  }

  /**
   * A headpat or a belly rub (src/shared/behaviour/touch.ts). Awake: leans into the hand with its eyes closed, or flops
   * belly-up and wriggles. Napping: a sleepy stretch or a roll-over, then back to sleep. Never cuts a trick short.
   */
  private onStroke(kind: StrokeKind, now: number): void {
    if (this.shy) return;
    if (this.state.mode === 'sleep' || this.renapTimer) {
      this.sleepyPat(kind, now);
      return;
    }
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
    if (this.state.mode === 'trick' && !(this.state.trick && this.state.trick.id in TOUCH_REACTIONS)) return;
    if (now - this.lastTouchReactionAt < TOUCH_REACTION_GAP_MS) return;
    if (!this.touchReaction(kind === 'headpat' ? 'headpat' : 'bellyUp', now)) return;
    this.lastTouchReactionAt = now;
    this.needs = applyNeedEffects(this.needs, scaleEffects(INTERACTION_EFFECTS.pettingPerSecond, 3));
    this.hist('pet');
    this.onPetted?.();
  }

  /** A pat, rub or stroke on a napping pet: one sleepy reaction per SLEEPY_PAT_GAP_MS, then it settles back to sleep. */
  private sleepyPat(kind: 'rub' | StrokeKind, now: number): void {
    if (this.sleepyRubTimer) clearTimeout(this.sleepyRubTimer);
    this.sleepyRubTimer = null;
    if (this.shy || now - this.lastSleepyPatAt < SLEEPY_PAT_GAP_MS) return;
    const id = sleepyPatFor(kind, this.sleepyPats);
    if (!this.touchReaction(id, now)) return;
    this.lastSleepyPatAt = now;
    this.sleepyPats++;
    this.clearRenap();
    this.renapTimer = setTimeout(() => {
      this.renapTimer = null;
      // only if nothing else has happened since: still in its stretch or roll, or just finished it
      const s = this.state;
      if ((s.mode === 'trick' && s.trick?.id === id) || s.mode === 'idle') this.act({ type: 'nap' }, false);
    }, TOUCH_REACTIONS[id].holdMs);
  }

  private clearRenap(): void {
    if (this.renapTimer) clearTimeout(this.renapTimer);
    this.renapTimer = null;
    if (this.sleepyRubTimer) clearTimeout(this.sleepyRubTimer);
    this.sleepyRubTimer = null;
  }

  /** Play one touch reaction: its hidden trick (reduced motion: the calm anim) and the pet's own sound for it. */
  private touchReaction(id: TouchReactionId, now: number): boolean {
    const def = TOUCH_REACTIONS[id];
    if (!this.startTrick(id, false, this.reducedMotion() ? def.calmAnim : def.anim)) return false;
    // the overlay reads the reaction (headpat: eyes closed, leaning into the hand)
    this.currentReaction = { key: id, until: now + def.holdMs };
    this.publish();
    if (now - (this.touchSoundAt[id] ?? -Infinity) >= TOUCH_SOUND_GAP_MS) {
      this.touchSoundAt[id] = now;
      this.playTouchSound(id, now);
    }
    return true;
  }

  /** A touch reaction's sound: a species reaction key every built-in pet has a clip or voice for; a pack's default voice otherwise. */
  private playTouchSound(id: TouchReactionId, now: number): void {
    const def = TOUCH_REACTIONS[id];
    this.playSoundOf(getSpecies(this.species()) ? def.sound : def.packSound, now);
  }

  /**
   * A thrown kangaroo lands with a big boing (design/species/kangaroo.json throwLand): the landing pose bounds straight
   * back up and lands again, a boing as it springs and a foot thump when it comes down. After a rough throw he huffs
   * once he is down (after the second thump, so the 120 ms gap never swallows it). Other species just land.
   */
  private kangarooBoing(now: number, rough = false): void {
    if (!this.soundsAllowed(now)) return;
    if (rough) setTimeout(() => this.playSfxId('roo-huff'), this.reducedMotion() || this.shy ? 400 : 1350);
    if (this.reducedMotion() || this.shy) return;
    this.playReaction('throwLand', now, true);
    setTimeout(() => this.playSfxId('boing'), 300);
    setTimeout(() => this.playSfxId('thump'), 950);
  }

  /** The joey's tiny squeak when it peeks out: at most once every JOEY_SQUEAK_GAP_MS, muted like every other sound. */
  private joeySqueak(now: number): void {
    if (this.species() !== 'kangaroo' || !this.soundsAllowed(now) || !joeySqueakOk(this.lastJoeyAt, now)) return;
    this.lastJoeyAt = now;
    this.playSfxId(JOEY_SQUEAK, 2);
  }

  /** Turn a ReactionOut into state-machine actions, tricks, sounds and lines. */
  private applyReaction(out: ReactionOut, now: number, gesture?: 'tap' | 'doubleTap'): void {
    const settings = this.store.get();
    const sp = this.speciesDef();
    if (out.reaction === 'tap' && out.runTapDoes) {
      const seasonal = settings.tapDoes === 'random' ? this.seasonTrickPick() : null;
      const trick = seasonal ? getTrick(seasonal) : pickTrick(settings.tapDoes, this.disabledForRandom(), Math.random, this.recentTricks, this.species());
      this.playSoundOf('tap', now);
      // a trick this pet can't do (Tap does: a bird's Fly, then the pet changed) is the plain tap reaction
      if (!trick || !this.startTrick(trick.id)) this.playReaction('tap', now, true); // the tap sound already played
    } else if (out.reaction === 'doubleTap') {
      // the species' own double-tap trick, unless it was one of the last few: then something else
      let id = sp?.doubleTapTrick ?? 'confetti';
      // the kangaroo's shadow-box bounces and jabs: under reduced motion it is hearts, like the other species' big tricks
      if (id === 'shadowbox' && this.reducedMotion()) id = 'hearts';
      // the lyrebird's display side-steps and shimmers: under reduced motion it is hearts too (the rig still fans slowly)
      if ((id === 'lyredisplay' || id === 'cockydance') && this.reducedMotion()) id = 'hearts';
      // (the cockatoo always dances when double-tapped)
      if (id !== 'cockydance' && this.recentTricks.includes(id)) id = pickTrick('random', this.disabledForRandom(), Math.random, this.recentTricks, this.species())?.id ?? id;
      this.playSoundOf('doubleTap', now);
      if (!this.startTrick(id)) this.playReaction('doubleTap', now, true);
    } else if (out.reaction) {
      this.playReaction(out.reaction as ReactionKey, now);
      if (out.reaction === 'recover') this.sendTrick({ id: 'hearts', seed: Math.random() });
    }
    if (out.walkAway && this.travelAllowed(now)) {
      const def = { ...IDLE_BEHAVIOUR, id: 'walkAway', body: 'wander' as const, anim: 'walk' as const, durationMs: [3000, 5000] as [number, number] };
      setTimeout(() => {
        if (this.state.mode !== 'drag' && this.state.mode !== 'fall') this.act({ type: 'behave', pick: { def, variant: 0, durationMs: 4000, score: 1 } });
      }, sp?.reactions[(out.reaction ?? 'tap') as ReactionKey]?.holdMs ?? 800);
    }
    if (out.then) this.pendingThen = { key: out.then, at: now + (sp?.reactions[(out.reaction ?? 'tap') as ReactionKey]?.holdMs ?? 1500) };
    if (out.line) this.sayLine(out.line.trigger, out.line.level);
    if (gesture) void 0;
  }

  /** Play a species reaction: `react` (trick mode, hold, anim) + its sound cue. */
  private playReaction(key: ReactionKey, now: number, silent = false): void {
    const sp = this.speciesDef();
    const r = sp?.reactions[key];
    if (!r) {
      // a gallery or imported pet has no species reactions, but it still answers with its voice (never silent)
      if (!sp && !silent && this.state.mode !== 'drag' && this.state.mode !== 'fall') this.playSoundOf(key, now);
      return;
    }
    const rm = this.reducedMotion();
    let anim: string = r.anim;
    if (rm && (anim === 'dizzy' || anim === 'spin' || anim === 'hop' || anim === 'tumble')) anim = 'happy';
    const holdMs = r.holdMs > 0 ? r.holdMs : key === 'listen' || key === 'think' || key === 'gentle' ? 8000 : 600;
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
    if (this.state.mode === 'trick' && this.state.trick?.id === 'squish' && key !== 'squishRelease') return;
    this.act({ type: 'react', id: key, anim, holdMs });
    this.currentReaction = { key, until: now + holdMs };
    // tapped hard (the second bonk, the alarm shriek): the lyrebird bursts off a few metres with frantic beats
    // (cursor politeness does not hold it back: the hand right there is what it is fleeing)
    const startleOk = this.store.get().walkAround && !this.dnd(now) && !this.quietHours(now) && !this.shy && !this.hh?.holds(this.petId);
    if (key === 'bonk2' && startleOk && this.species() === 'lyrebird' && now - this.lyreBurstAt >= LYRE_BURST_GAP_MS) {
      const c = this.petCursor();
      const away: 1 | -1 = c ? (c.x > this.state.x ? -1 : 1) : this.state.facing === 1 ? -1 : 1;
      if (this.lyreFly('burst', this.env(), { away })) this.lyreBurstAt = now;
    }
    if (key.startsWith('bonk') && !rm) {
      const n = Number(key.slice(4));
      if (n === 4 || n === 1) this.sendTrick({ id: n === 4 ? 'dizzy' : 'shake', seed: Math.random() });
      if (n === 5) this.sendTrick({ id: 'faint', seed: Math.random() });
      if (n === 2 || n === 3) this.sendTrick({ id: 'offended', seed: Math.random() });
    }
    if (key === 'dizzy' && !rm) this.sendTrick({ id: 'dizzy', seed: Math.random() });
    if (!silent) this.playSoundOf(key, now, r.holdMs);
    // the joey peeks out after Banjo faints (kangaroo.ts): a tiny squeak, rate-limited
    if (key === 'bonk5' && this.species() === 'kangaroo' && this.soundsAllowed(now)) {
      setTimeout(() => this.joeySqueak(Date.now()), JOEY_PEEK_DELAY_MS.bonk5);
    }
  }

  /**
   * Play together, call and answer: another pet just called and this one answers in its own voice (a frog croaks back,
   * a duck kweks). False when it can't: muted, asleep, busy being held or tricking. The household rate-limits.
   */
  answerCall(sfxId: string, delayMs: number): boolean {
    const now = Date.now();
    if (!this.soundsAllowed(now) || !this.mayJoinIn(now)) return false;
    setTimeout(() => {
      if (this.soundsAllowed(Date.now())) this.playSfxId(sfxId, 1);
    }, delayMs);
    return true;
  }

  /** Play together: a startling sound nearby (the kangaroo's alarm thump): this pet looks up, silently. */
  lookUp(): void {
    if (this.mayJoinIn(Date.now())) this.playReaction('listen', Date.now(), true);
  }

  /**
   * Can this pet join in an unprompted household moment (answer a call, look up)? Not while hidden, held, falling,
   * asleep or mid-trick, and never during Focus together, a meeting or a fullscreen app.
   */
  private mayJoinIn(now: number): boolean {
    if (this.shy || this.focusing()) return false;
    const mode = this.state.mode;
    if (mode === 'drag' || mode === 'fall' || mode === 'sleep' || mode === 'trick') return false;
    const ic = this.hh?.interruptState(now);
    return !ic?.meeting && !ic?.fullscreen;
  }

  private soundsAllowed(now: number): boolean {
    const s = this.store.get();
    return s.sounds && !this.dnd(now) && !this.quietHours(now);
  }

  /** A direct interaction's sound: never spends the unprompted budget; muted in DND / quiet hours. */
  private playSoundOf(key: ReactionKey, now: number, holdMs = 0): void {
    const r = this.speciesDef()?.reactions[key];
    // an imported or gallery pet has no species sounds: its pet.json `voice` (a built-in sound) answers touches instead,
    // and the default voice set covers the rest (pop, chime, snort, thud), so no pet is ever silent
    const species = this.species();
    const id = resolveReactionSfx(species, key, r?.sound?.id, !!getSpecies(species), packVoiceFor(this.pack.manifest, key));
    if (!id || !this.soundsAllowed(now)) return;
    const delay = Math.min(holdMs, 3000) * (r?.sound?.at ?? 0);
    if (delay > 30) setTimeout(() => this.playSfxId(id), delay);
    else this.playSfxId(id);
  }

  private sfx(id: Sound, priority: VoicePriority = 0): void {
    const mapped = sfxIdFor(this.species(), id);
    if (mapped) this.playSfxId(mapped, priority);
  }

  /**
   * A raw sfx id (sneeze, thump, …): the species' recorded clip when there is one, else the synthesised voice.
   * With a household it goes through the voice lane: never two vocalisations at once (SPEC §2.7).
   */
  playSfxId(id: string, priority: VoicePriority = 0): void {
    const now = Date.now();
    if (!sfxGapOk(this.lastSfxAt, now)) return;
    this.lastSfxAt = now;
    const clip = clipFor(this.species(), id);
    // a retriever or doodle speaks the dog's clips (and synth sounds) in its own voice (sound-map CLIP_VOICE)
    this.sendSound(voiced(clip ? `clip:${clip}` : id, this.species()), clip ? clipVoiceKind(clip) : synthVoiceKind(id), clip ?? id, priority);
  }

  /** Send one sound to this pet's overlay, through the household voice lane when there is one (body sounds as sfx). */
  private sendSound(msg: string, kind: 'vocal' | 'sfx', laneKey: string, priority: VoicePriority): void {
    const send = () => this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:sfx', msg);
    if (!this.hh) {
      send();
      return;
    }
    const delay = this.hh.voice(this.petId, kind, priority, laneKey);
    if (delay === null) return;
    // a direct vocal replaces this pet's own clip still queued in the lane (the lane gave it that clip's slot)
    if (kind === 'vocal' && priority === 0 && this.queuedVocal) {
      clearTimeout(this.queuedVocal);
      this.queuedVocal = null;
    }
    if (delay > 0) {
      const t = setTimeout(() => {
        if (this.queuedVocal === t) this.queuedVocal = null;
        send();
      }, delay);
      if (kind === 'vocal') this.queuedVocal = t;
    } else send();
  }

  /** A toy sound during a game (the fetch ball bouncing, a pounce on the laser dot): muted like every other sound. */
  playToySound(kind: keyof typeof TOY_CLIPS): void {
    if (!this.soundsAllowed(Date.now())) return;
    const clip = TOY_CLIPS[kind];
    this.sendSound(`clip:${clip}`, 'sfx', clip, 1);
  }

  /** The species' "offended" sound (hiss, whine, growl, thump) for a refused treat or a camera stare. */
  private playOffended(now: number): void {
    const id = OFFENDED_SFX[this.species()];
    if (id && this.soundsAllowed(now)) this.playSfxId(id);
  }

  /** Petting: every species has a loop (purr, pant, chatter, coo, trill, brux, wobble) for as long as the hand strokes. */
  private startPettingSound(now: number): void {
    const loop = PETTING_LOOP[this.species()];
    // another pet in the household may hold the one loop: then this one makes its petting sound once
    if (!loop || !this.startLoop(loop, PETTING_LOOP_MAX_MS)) this.playSoundOf('petting', now);
  }

  /**
   * The first tap while sounds are on but muted by quiet hours or Quiet mode: say so once, ever, so the silence
   * never looks broken. Shy mode hides the pet, so there is no tap to explain.
   */
  private maybeMutedHint(now: number): void {
    const s = this.store.get();
    if (!s.sounds || s.soundHintShown || this.shy) return;
    const text = mutedHint({ quietHours: s.quietHours, dndUntil: s.dndUntil }, now);
    if (!text) return;
    this.store.update({ soundHintShown: true });
    this.say({ text });
  }

  /** Start a looping clip (wheel, pant); stops any previous one. False when muted or the household lane refused it. */
  private startLoop(key: string, stopAfterMs?: number): boolean {
    if (!this.soundsAllowed(Date.now())) return false;
    this.stopLoop();
    if (this.hh && this.hh.voice(this.petId, 'loop', 0, key) === null) return false;
    this.activeLoop = key;
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:sfx', voiced(`loop:${key}`, this.species()));
    if (stopAfterMs) this.loopTimer = setTimeout(() => this.stopLoop(), stopAfterMs);
    return true;
  }

  private stopLoop(): void {
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = null;
    if (!this.activeLoop) return;
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:sfx', `stop:${this.activeLoop}`);
    this.activeLoop = null;
    this.hh?.releaseLoop(this.petId);
  }

  private disabledForRandom(): string[] {
    const s = this.store.get();
    const off = s.speechBubbles ? [...s.disabledTricks] : [...s.disabledTricks, 'bubble'];
    if (this.reducedMotion()) off.push('zoomies', 'fireworks', 'petrain', 'shake', 'confetti', 'backflip', 'lyrefly', 'cockyfly', 'duckfly');
    return off;
  }

  /** A random trick from the same pool a tap uses (reduced motion and the speech-bubble switch respected). */
  randomTrick(): boolean {
    const seasonal = this.seasonTrickPick();
    if (seasonal && this.startTrick(seasonal)) return true;
    const t = pickTrick('random', this.disabledForRandom(), Math.random, this.recentTricks, this.species());
    return t ? this.startTrick(t.id) : false;
  }

  /** Run a trick by id: state machine first, then the overlay effect. A season trick says a line unless `talk` is false. */
  startTrick(id: string, talk = true, anim?: string): boolean {
    if (isAction(id)) id = mapActionForReducedMotion(id, this.reducedMotion());
    const trick = getTrick(id);
    if (!trick) return false;
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return false;
    if (this.state.mode === 'trick' && this.state.trick?.id === 'squish' && id !== 'boing') return false;
    // another species' own trick (a bird's Fly asked of the cat by a saved "Tap does", a chat intent, Twitch)
    if (!trickFits(trick, this.species())) return false;
    if (trick.flight) {
      if (!this.flyTrick(trick)) return false;
    } else {
      if (this.state.mode === 'trick' && this.state.trick && this.state.trick.id !== id) this.act({ type: 'cancelTrick' });
      this.act({ type: 'startTrick', id, motion: trick.motion, holdMs: trick.holdMs, anim: anim ?? trick.animFor?.(this.species()) ?? trick.anim });
      this.sendTrick({ id, seed: Math.random() });
    }
    if (!trick.hidden) {
      this.recentTricks = [...this.recentTricks.filter((t) => t !== id), id].slice(-RECENT_TRICKS);
    }
    if (talk && SEASON_TRICK_IDS.has(id)) {
      // a line from the trick's own event (never a present line over the snow shake), on the bubble budget
      const now = Date.now();
      const view = this.season(now);
      const owner = EVENTS.find((e) => e.trick === id)?.id;
      if (view && owner && view.events.includes(owner) && can(this.budget, 'bubble', this.gates(now), now) && this.seasonLine('trick', view, [owner], false)) {
        this.budget = spend(this.budget, 'bubble', now);
      }
    }
    this.currentReaction = null;
    // the menu pose says hello in the pet's own voice as it settles
    if (id === 'sitPretty') this.playTouchSound('sitPretty', Date.now());
    if (id === 'breathe') this.onStat?.('breath');
    else if (!trick.hidden) this.onStat?.('trick');
    if (!trick.hidden && id !== 'breathe' && id !== 'treat') this.hist('trick', id);
    return true;
  }

  /**
   * A bird's Fly trick (src/shared/behaviour/fly-trick.ts): its show-off flight or "Fly to me", flown by the state
   * machine's `fly` action (the temperament flights' own path follower, clamped to the display's work area). Reduced
   * motion: a short hop instead. Quiet, quiet hours, a meeting or full screen (where a flight is grounded at once):
   * the wings flap in place. Sounds come from here, so Sounds off, Quiet and quiet hours mute them.
   */
  private flyTrick(trick: Trick): boolean {
    const species = this.species();
    if (!canFly(species) || !trick.flight) return false;
    const now = Date.now();
    const s = this.store.get();
    if (s.paused || this.suspended || this.shy) return false;
    if (this.state.mode === 'sleep') this.wake();
    const st = this.state;
    if (st.mode === 'drag' || st.mode === 'fall' || st.mode === 'sleep' || isFlying(st)) return false;
    if (st.mode === 'trick' && st.trick) this.act({ type: 'cancelTrick' });
    const ic = this.hh?.interruptState(now);
    if (this.dnd(now) || this.quietHours(now) || ic?.meeting || ic?.fullscreen) {
      this.act({ type: 'startTrick', id: trick.id, motion: 'hold', holdMs: 1400, anim: 'flap' });
      return true;
    }
    const displays = this.overlays.displays();
    const env = this.env(displays, now);
    const d = findDisplay(displays, this.state.displayId) ?? displays[0];
    if (!d) return false;
    const b = flightBounds(d, env.width, env.height);
    const from = { x: this.state.x, y: this.state.y };
    const opts = { petWidth: env.width, petHeight: env.height, reducedMotion: this.reducedMotion() };
    let plan: FlyPlan | null;
    if (trick.flight === 'toMe') {
      const c = screen.getCursorScreenPoint();
      plan = planFlyTo(species, from, c, b, Math.random, opts, this.ledgeUnder(c, env, d.id));
    } else plan = planShowFlight(species, from, b, Math.random, opts);
    if (!plan || plan.path.length === 0) return false;
    this.act({ type: 'fly', id: trick.id, anim: plan.anim, path: plan.path, calm: 'flap', speedMul: plan.speedMul, endOnPath: plan.endOnPath, asked: true });
    if (!isFlying(this.state)) return false;
    const speed = Math.max(60, env.runSpeed * plan.speedMul);
    this.flyLanding = { id: trick.id, species, until: now + flyDurationMs(from, plan, speed) + 4000, ended: false };
    this.sendTrick({ id: trick.id, seed: Math.random() });
    // asked for, so its sounds are a direct interaction's (priority 0: the tap's own sound never drowns them); the
    // take-off call waits a moment after the tap's sound (playSfxId keeps one-shots MIN_SFX_GAP_MS apart)
    for (const cue of cueTimes(from, plan, speed)) {
      setTimeout(() => {
        if (this.state.trick?.id !== trick.id || !isFlying(this.state)) return;
        if (this.soundsAllowed(Date.now()) && !this.shy) this.playSfxId(cue.sound, 0);
      }, Math.max(FLY_TAKEOFF_CUE_MS, cue.atMs));
    }
    return true;
  }

  /** "Fly to me" with "Perch on windows" on: the nearest window top under the pointer (at most half a body above it). */
  private ledgeUnder(c: { x: number; y: number }, env: PetEnv, displayId: number): FlyLedge | null {
    if (!env.ledges) return null;
    let best: FlyLedge | null = null;
    for (const l of env.ledges) {
      if (l.displayId !== displayId || !perchable(l, env) || c.x < l.left || c.x > l.right || l.y < c.y - env.height * 0.5) continue;
      if (best && best.y <= l.y) continue;
      best = { left: l.left + env.width / 2 + 4, right: l.right - env.width / 2 - 4, y: l.y };
    }
    return best;
  }

  /** Track a Fly trick to its landing: cancelled or picked up mid-air, the landing never comes. */
  private flyLandingStep(before: PetState, after: PetState, now: number): void {
    const f = this.flyLanding;
    if (!f) return;
    if (now > f.until || after.mode === 'drag') {
      this.flyLanding = null;
      return;
    }
    if (isFlying(before) && before.trick?.id === f.id && !isFlying(after)) {
      if (after.mode === 'fall') f.ended = true;
      else this.flyLanding = null; // cancelled (quiet, full screen): it drops without the show
    }
  }

  /** A Fly trick touched down: the bird's landing sound, and Sunny's crest snaps up. */
  private flyLanded(now: number): void {
    const f = this.flyLanding;
    this.flyLanding = null;
    if (!f || f.species !== this.species()) return;
    const land = FLY_SOUNDS[f.species].land;
    if (land && this.soundsAllowed(now) && !this.shy) this.playSfxId(land, 0);
    const fx = FLY_LANDING_TRICK[f.species];
    if (fx && !this.shy) {
      // the crest display pose (the rig's puff) with its sparks; a still pose, so reduced motion keeps it too
      this.act({ type: 'react', id: `anim:puff`, anim: 'puff', holdMs: 1200 });
      this.sendTrick({ id: fx, seed: Math.random() });
    }
  }

  /** An overlay effect for this pet (the overlay draws it at this pet's box). */
  private sendTrick(msg: TrickMessage): void {
    this.overlays.sendTrick(this.state.displayId, this.isLead() ? msg : { ...msg, petId: this.petId });
  }

  fetchTarget(x: number): void {
    if (Number.isFinite(x)) this.act({ type: 'fetchTarget', x });
  }

  trickDone(id: string): void {
    if (this.state.mode === 'trick' && this.state.trick?.id === id && this.state.trick.motion === 'fetch') {
      this.act({ type: 'cancelTrick' });
      const out = this.routeInteraction({ kind: 'fetchDone' }, Date.now());
      if (out.line) this.sayLine('fetch');
    }
  }

  // ---- feeding (src/shared/food.ts; design/species-additions §5) ----

  /**
   * Offer a food. Unknown / missing id = the species favourite. Declines while full; otherwise drops the treat
   * puck, the pet runs to it (fetch motion) and `onTreatReached` eats, refuses or falls into a food coma.
   */
  feed(foodId?: string, dropX?: number): void {
    const now = Date.now();
    const species = this.species();
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
    if (this.quietHours(now)) return;
    const food = (foodId && foodFor(species, foodId)) || favouriteFor(species);
    const { state, out } = routeFeed(this.feedState, species, food.id, now);
    this.feedState = state;
    if (!out.declined) this.lastFedAt = now;
    if (out.declined) {
      this.playReaction('gentle', now);
      this.sayLine(out.line.trigger, out.line.level, "I'm full. Ask me again in a bit.");
      return;
    }
    if (this.pendingFeed) this.sendTrick({ id: 'consume', seed: 0, consume: 'eat' });
    this.pendingFeed = out;
    this.overlays.clearEffects();
    if (!this.startTrick('treat')) {
      this.pendingFeed = null;
      return;
    }
    this.sendTrick({ id: 'treat', seed: Math.random(), food: { id: out.food.id, emoji: out.food.emoji }, dropX });
    // the others smell it: they come over, and a friend may get a bite (household.ts)
    this.hh?.onFed(this.petId, out.food.id, now);
    if (species === 'guineapig' && this.soundsAllowed(now)) this.sfx('call'); // it hears food: a wheek
    this.onStat?.('treat');
    this.hist('treat');
    // the fetch motion waits for the overlay's fetchTarget; if the pet never got there (no target, or the treat
    // trick's 5 s hold ran out first), eat where it stands rather than leave the food on the floor
    setTimeout(() => {
      if (this.pendingFeed === out) this.onTreatReached(Date.now());
    }, TREAT_FALLBACK_MS);
  }

  private onTreatReached(now: number): void {
    const out = this.pendingFeed;
    if (!out) return;
    this.pendingFeed = null;
    const species = this.species();
    const sp = this.speciesDef();
    if (this.state.mode === 'trick' && this.state.trick?.id === 'treat') this.act({ type: 'cancelTrick' });
    const mode = out.reaction === 'treatDislike' ? (out.refuse ?? 'push') : out.eatAnim === 'absorb' ? 'absorb' : 'eat';
    this.sendTrick({ id: 'consume', seed: Math.random(), consume: mode });
    this.needs = applyNeedEffects(this.needs, out.needFx);
    if (out.reaction === 'treatDislike') {
      const anim = out.refuse === 'bury' ? 'bury' : out.refuse === 'push' ? 'refusePush' : 'offended';
      this.act({ type: 'react', id: `anim:${anim}`, anim, holdMs: 2200 });
      if (anim === 'offended') this.playOffended(now);
      this.sayLine(out.line.trigger, out.line.level);
      return;
    }
    // eat: chomp (or absorb / tongue), a treat sound, then the line and any follow-up
    const eatAnim = out.eatAnim === 'refuse' ? 'chomp' : out.eatAnim;
    this.act({ type: 'react', id: `anim:${eatAnim}`, anim: eatAnim, holdMs: 1400 });
    if (this.soundsAllowed(now)) this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:sfx', `clip:${treatClipFor(species)}`);
    if (out.tint) this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:tint', out.tint);
    if (species === 'hamster' && out.reaction !== 'foodComa') this.setCheeks(this.cheekFill + 1);
    if (out.reaction === 'foodComa') {
      this.foodComa(now);
      return;
    }
    setTimeout(() => {
      this.sayLine(out.line.trigger, out.line.level);
      if (out.after) this.startTrick(out.after);
      else if ((species === 'bunny' || species === 'guineapig') && out.reaction === 'treatFav') this.playReaction('doubleTap', Date.now()); // binky / popcorn
      else if (species === 'kangaroo' && out.reaction === 'treatFav') this.playReaction('throwLand', Date.now()); // a happy big boing
      else if (out.hearts && sp) this.playReaction('petting', Date.now(), true);
    }, 1500);
  }

  /** Food coma: a 60 s nap on the spot (bunny flops, hamster burrows, the rest lie on their back), then 10 min of polite declines. */
  private foodComa(now: number): void {
    const species = this.species();
    if (species === 'hamster') {
      this.setCheeks(0);
      this.stash = 0;
    }
    this.sayLine('foodComa', 1);
    this.hist('coma');
    const anim = species === 'bunny' || species === 'guineapig' || species === 'kangaroo' ? 'melt' : 'coma'; // a side flop (the roo's lounge) / a full-body flop
    setTimeout(() => {
      this.act({ type: 'react', id: 'anim:coma', anim, holdMs: COMA_NAP_MS });
      this.publish(true);
    }, 1200);
    if (this.comaTimer) clearTimeout(this.comaTimer);
    this.comaTimer = setTimeout(() => {
      this.comaTimer = null;
      if (this.state.mode === 'trick' && this.state.trick?.id === 'anim:coma') this.act({ type: 'cancelTrick' });
      this.playReaction('wake', Date.now(), true);
    }, COMA_NAP_MS + 1200);
    void now;
  }

  // ---- privacy watch (src/main/watch; design/watch/WIRING.md) ----

  /** A mic/camera alert is a reaction to the world: no budget spend, shown even in DND, but not while shy. */
  watchAlert(device: 'mic' | 'camera', message: PetMessage): void {
    // streamer mode: the mic and camera are on for the whole stream; no privacy bubbles in front of an audience
    if (this.shy || !this.store.get().speechBubbles || this.store.get().streamerMode) return;
    const now = Date.now();
    this.say({ text: message.text, emoji: message.emoji });
    const species = this.species();
    const anim = species === 'cat' ? 'offended' : isDog(species) ? 'listen' : 'stare';
    if (this.state.mode !== 'drag' && this.state.mode !== 'fall') this.act({ type: 'react', id: `anim:${anim}`, anim, holdMs: 2000 });
    if (anim === 'offended') this.playOffended(now);
    this.currentReaction = { key: device === 'mic' ? 'listen' : 'gentle', until: now + 2000 };
  }

  /** mic or camera on (the watch's recording light): the attention gates treat it as a meeting */
  /** The first-run introduction is still under way (hello, toys hint, gestures hint): other one-off lines wait. */
  introducing(): boolean {
    return this.intro !== 'done';
  }

  isRecording(): boolean {
    return this.recording;
  }

  /** A chat reply is on its way (the automatic update restart waits for it). */
  isChatting(): boolean {
    return this.chatBusy;
  }

  /** A coding agent's Allow / Deny bubble is showing (the automatic update restart waits for it). */
  askShowing(): boolean {
    return this.askShownId !== null;
  }

  /**
   * Save where the pet stands now, before an automatic update restart (the tick saves only every 10 s while it is
   * still). Mid-air (thrown, held, mid-trick) the last saved spot is kept: it comes back on the floor.
   */
  savePositionNow(): void {
    const m = this.state.mode;
    if (m === 'fall' || m === 'drag' || m === 'trick') return;
    const pos = { x: this.state.x, y: this.state.y, displayId: this.state.displayId };
    this.positionSavedAt = Date.now();
    if (this.hh) this.hh.savePosition(this.petId, pos);
    else this.store.update({ petPosition: pos });
  }

  setRecordingLight(on: boolean): void {
    if (this.recording === on) return;
    this.recording = on;
    this.publish(true);
  }

  /**
   * Shy mode: the pet hides (snapshot.visible = false: the overlay window is hidden, nothing renders) and stays silent
   * until `returnFromShy`, which brings it back in from the nearest edge. It used to teleport past the screen edge,
   * but the state machine's fall then clamped it back inside the display, so it stayed on screen and kept rendering
   * (perf/REPORT.md offender 6).
   */
  hideShy(reason: 'camera' | 'screenShare' | null): void {
    // everyone leaves together (SPEC §3.8): the lead's hide hides the household
    if (this.hh && this.isLead()) this.hh.hideShy(reason);
    this.hideSelf(reason);
  }

  hideSelf(reason: 'camera' | 'screenShare' | null): void {
    if (this.shy) return;
    this.overlays.clearEffects();
    this.stopLoop();
    this.shy = { reason, homeX: this.state.x };
    if (this.isLead()) this.onShyChange?.(true);
    this.publish(true);
  }

  returnFromShy(): void {
    if (this.hh && this.isLead()) this.hh.returnFromShy();
    this.returnSelf();
  }

  returnSelf(): void {
    if (!this.shy) return;
    const { homeX } = this.shy;
    this.shy = null;
    if (this.isLead()) this.onShyChange?.(false);
    const d = this.overlays.displays().find((x) => x.id === this.state.displayId);
    const { width } = this.dims();
    if (d) {
      const edgeX = homeX - d.workArea.x < d.workArea.width / 2 ? d.workArea.x + width / 2 : d.workArea.x + d.workArea.width - width / 2;
      this.act({ type: 'teleport', x: edgeX, y: this.state.y, displayId: d.id });
      // then wander back in from the edge (a synthetic wander pick; the chooser takes over after it)
      const def = { ...IDLE_BEHAVIOUR, id: 'returnFromShy', body: 'wander' as const, anim: 'walk' as const, durationMs: [3000, 5000] as [number, number] };
      if (this.state.mode !== 'drag' && this.state.mode !== 'fall') this.act({ type: 'behave', pick: { def, variant: 0, durationMs: 4000, score: 1 } });
    }
    this.publish(true);
  }

  /** A "btw" info already passed the Watch's gates and `gate()`; the host spends the bubble bucket and says it. */
  btw(e: Extract<WatchEvent, { type: 'btw' }>): void {
    const now = Date.now();
    if (this.shy || this.dnd(now) || this.quietHours(now) || this.store.get().streamerMode) return;
    this.budget = spend(this.budget, 'bubble', now);
    const action = e.message.action && isAction(e.message.action) ? e.message.action : undefined;
    this.perform(e.message.text, action, null, e.message.emoji);
  }

  /** The Watch's `gate` dep: may an unprompted btw show right now? */
  btwAllowed(): boolean {
    const now = Date.now();
    // streamer mode: no btw asides on stream (they can name apps and project folders)
    return !this.shy && !this.store.get().streamerMode && can(this.budget, 'bubble', this.gates(now), now);
  }

  // ---- coding agents (src/main/agents; read-only process poll) ----

  /** Called by the poller on every classifier event. Lines go through the bubble budget, DND and quiet hours. */
  onAgentEvent(ev: AgentEvent, sessions: AgentSession[], force = false): void {
    this.agentSessions = sessions;
    const s = this.store.get();
    if (!s.agentsEnabled || (this.demo && !force)) return;
    const now = Date.now();
    const slots = { agent: ev.session.agent };
    switch (ev.type) {
      case 'agentStarted':
        this.agentsSeen = true;
        break;
      case 'agentWorking':
        if (this.agentLine('agentWorking', slots, now)) this.playReaction('listen', now, true);
        break;
      case 'agentQuiet':
        // with the hooks on, Claude Code's own Stop event says this exactly (onHookStop)
        if (!force && ev.session.agent === 'Claude Code' && ev.session.cwd && this.hookCwds.has(ev.session.cwd)) break;
        if (this.agentLine('agentQuiet', slots, now)) this.playReaction('think', now, true);
        if (s.agentsNotify && !this.manualQuiet(now) && !this.quietHours(now) && Notification.isSupported()) {
          const note = new Notification({ title: `${ev.session.agent} is waiting`, body: `${this.petName()} says it went quiet — it probably needs you.`, silent: true });
          this.liveNotes.add(note); // review L10: keep it referenced until it closes
          note.on('close', () => this.liveNotes.delete(note));
          note.show();
        }
        break;
      case 'agentLongRun':
        this.agentLine('agentLong', slots, now);
        break;
      case 'agentExited':
        if (sessions.length === 0 && this.agentsSeen) {
          this.agentsSeen = false;
          if (s.agentsCelebrate && this.agentLine('agentsDone', slots, now, true)) this.playReaction('doubleTap', now, true);
        }
        break;
    }
  }

  agents(): AgentSession[] {
    return this.agentSessions;
  }

  // ---- agent hooks (opt-in; src/main/agents/hooks-feature.ts) ----

  /**
   * Folders of live Claude Code hook sessions: there the hooks report waits and finishes exactly, so the process-list
   * guess stays out of it. Sessions started before the hooks were added still get the guess.
   */
  hookCwds: ReadonlySet<string> = new Set();
  private askShownId: string | null = null;

  /**
   * May the pet show a permission request now? If not, the request is released and the terminal prompt decides:
   * an agent must never wait behind a bubble nobody can see.
   */
  canAsk(now = Date.now()): boolean {
    const s = this.store.get();
    return s.agentsEnabled && s.speechBubbles && !s.paused && !this.manualQuiet(now) && !this.quietHours(now) && !this.demo;
  }

  /** Show (or clear, with null) the Allow / Deny bubble over the lead pet. A new request gets a little tap. */
  showAsk(view: AskView | null): void {
    this.overlays.sendAsk(view ? this.state.displayId : null, view);
    const fresh = !!view && view.id !== this.askShownId;
    this.askShownId = view ? view.id : null;
    if (!fresh || !view) return;
    const now = Date.now();
    this.playReaction('listen', now, true);
    const s = this.store.get();
    if (s.agentsNotify && Notification.isSupported()) {
      const note = new Notification({ title: view.title, body: s.streamerMode ? `${this.petName()} has the details.` : view.detail || `${this.petName()} has the details.`, silent: true });
      this.liveNotes.add(note);
      note.on('close', () => this.liveNotes.delete(note));
      note.show();
    }
  }

  /** A hook said an agent finished its turn: the same "it went quiet" moment as the process-list guess, but exact. */
  onHookStop(agent: string): void {
    const s = this.store.get();
    if (!s.agentsEnabled || this.demo) return;
    const now = Date.now();
    if (this.agentLine('agentQuiet', { agent }, now)) this.playReaction('think', now, true);
    if (s.agentsNotify && !this.manualQuiet(now) && !this.quietHours(now) && Notification.isSupported()) {
      const note = new Notification({ title: `${agent} is done`, body: `${this.petName()} says it's your turn.`, silent: true });
      this.liveNotes.add(note);
      note.on('close', () => this.liveNotes.delete(note));
      note.show();
    }
  }

  /**
   * Demo-mode test hook (PERCH_DEMO_EVENTS, docs/GALLERY.md): plays one agent or privacy reaction as if the poller
   * or the watch had fired it, with a made-up "Claude" session / "Zoom" app. Unknown names are ignored.
   */
  demoEvent(name: string, pick: (trigger: 'micOn' | 'cameraOn') => PetMessage | null): void {
    const session: AgentSession = {
      key: 'demo:1',
      pid: 1,
      agent: 'Claude',
      cwd: undefined,
      startedAt: Date.now() - 60_000,
      state: name === 'agentQuiet' ? 'quiet' : 'working',
      workingSince: null,
      totalWorkingMs: 60_000,
      lastCpuAt: Date.now(),
      cpuWindow: [],
      alerted: false,
    };
    const agent = (type: AgentEvent['type'], sessions: AgentSession[] = [session]) => {
      this.agentLineAt = 0; // the 10-min cooldown would swallow a scripted sequence
      this.onAgentEvent({ type, session }, sessions, true);
    };
    switch (name) {
      case 'agentStarted':
        agent('agentStarted');
        break;
      case 'agentWorking':
        agent('agentWorking');
        break;
      case 'agentQuiet':
        agent('agentQuiet');
        break;
      case 'agentLong':
      case 'agentLongRun':
        agent('agentLongRun');
        break;
      case 'agentsDone':
        this.agentsSeen = true;
        agent('agentExited', []);
        break;
      case 'micOn':
      case 'cameraOn': {
        const m = pick(name);
        if (m) this.watchAlert(name === 'micOn' ? 'mic' : 'camera', m);
        break;
      }
      case 'recording':
        this.setRecordingLight(true);
        break;
      case 'recordingOff':
        this.setRecordingLight(false);
        break;
    }
  }

  agentSummary(): string[] {
    return summarizeAgents(this.agentSessions, app.getPath('home'));
  }

  /** One budgeted line per trigger, at most one agent line per 10 min (the celebrate ignores the cooldown). */
  private agentLine(trigger: Trigger, slots: { agent: string }, now: number, force = false): boolean {
    if (this.dnd(now) || this.quietHours(now)) return false;
    if (!force && now - this.agentLineAt < AGENT_LINE_COOLDOWN_MS) return false;
    const gates = this.gates(now);
    if (!can(this.budget, 'bubble', gates, now)) return false;
    this.budget = spend(this.budget, 'bubble', now);
    this.agentLineAt = now;
    const s = this.store.get();
    const line = this.brain.quickLine(this.species(), trigger, { bodyMood: this.mood(), kidMode: s.kidMode, slots: { ...this.slots(), ...slots } });
    if (!line) return false;
    this.perform(line.say, line.action, null, line.emoji);
    return true;
  }

  /** User action (tray, Den, popover, "come here"): the pet goes to the cursor's display. */
  bringHere(): void {
    const p = screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(p);
    const { height } = this.dims();
    const x = Math.min(Math.max(p.x, d.workArea.x + 40), d.workArea.x + d.workArea.width - 40);
    this.act({ type: 'teleport', x, y: Math.max(d.workArea.y + height, Math.min(p.y, d.workArea.y + d.workArea.height)), displayId: d.id });
    this.overlays.clearEffects();
  }

  nap(): void {
    this.act({ type: 'nap' });
  }

  wake(): void {
    this.act({ type: 'wake' });
    this.awakeSince = Date.now();
  }

  /** Manual quiet (DND) changed: stop unprompted effects at once. */
  onQuietChanged(): void {
    this.overlays.clearEffects();
    if (this.state.mode === 'trick' && this.state.trick && this.state.trick.id !== 'squish') this.act({ type: 'cancelTrick' });
    this.publish(true);
  }

  setSuspended(v: boolean): void {
    this.suspended = v;
    this.publish(true);
    if (!v) {
      this.lastTick = Date.now();
      this.schedule(fastTickMs(this.powerProfile));
    }
  }

  /** lock/unlock/resume/user-did-become-active (BEHAVIOUR_SPEC §8). */
  onSystemEvent(kind: 'lock' | 'unlock' | 'resume' | 'active'): void {
    const now = Date.now();
    if (kind === 'lock') {
      this.activity = classifyActivity(this.activity, 9999, now);
      this.persist(now, true);
      return;
    }
    // Return check right away instead of waiting for the next 5 s poll.
    this.idlePolledAt = 0;
    let idleSec = 0;
    try {
      idleSec = powerMonitor.getSystemIdleTime();
    } catch {
      /* ignore */
    }
    this.updateActivity(idleSec, now);
  }

  /**
   * display-added / -removed / -metrics-changed (debounced by OverlayManager). The pet changes display only if its own
   * display went away; if that display moved or resized it keeps its relative spot on it (src/shared/state-machine.ts
   * reconcileDisplays). macOS fires metrics changes whenever the Dock follows the cursor to another screen, so those
   * neither move the pet nor make it curious.
   */
  onDisplaysChanged(): void {
    this.reconcileLayout(this.overlays.displays());
    this.publish(true);
  }

  /**
   * Apply a layout change once, the first time it is seen: from the tick (before step(), so the state machine never
   * clamps or hands off against the new geometry with the pet's old global coordinates) or from onDisplaysChanged.
   */
  private reconcileLayout(displays: DisplayInfo[]): void {
    const key = (l: DisplayInfo[]) => JSON.stringify(l.map((d) => [d.id, d.bounds, d.workArea]));
    const prev = this.lastDisplays;
    if (key(prev) === key(displays)) return;
    this.lastDisplays = displays;
    const wasAsleep = this.state.mode === 'sleep';
    const to = reconcileDisplays(prev, displays, this.state, this.dims().width / 2);
    if (to) {
      this.act({ type: 'teleport', x: to.x, y: to.y, displayId: to.displayId });
      // a pet that was asleep (or is being held) is simply put there; an awake one walks back in from the edge
      this.walkIn = to.walkTo !== undefined && !wasAsleep && this.state.mode !== 'drag' ? { x: to.walkTo, displayId: to.displayId } : null;
    }
    const now = Date.now();
    if (displaySetChanged(prev, displays) && now - this.curiositySpikeAt > 30_000) {
      this.curiositySpikeAt = now;
      this.needs = applyNeedEffects(this.needs, { curiosity: 0.15 });
    }
  }

  /** After a display went away: once landed on the new one, walk in from the edge (not while paused or travel is off). */
  private walkInTick(env: PetEnv): void {
    const w = this.walkIn;
    if (!w) return;
    const m = this.state.mode;
    if (m === 'fall') return;
    this.walkIn = null;
    if (m === 'drag' || m === 'sleep' || this.state.displayId !== w.displayId || env.paused || env.travelAllowed === false) return;
    this.act({ type: 'goTo', x: w.x });
  }

  private onSettingsChanged(settings: Settings, keys: (keyof Settings)[]): void {
    // Den › On screen: a pet on a screen it may no longer use walks over to an allowed one now, not on its next tick
    if (keys.includes('screen')) {
      this.reconcileLayout(this.overlays.displays());
      this.schedule(fastTickMs(this.powerProfile));
    }
    let speciesChanged = false;
    if (keys.includes('petId') || keys.includes('pets')) {
      const next = this.packs.resolve(this.inst().species);
      if (next !== this.pack) {
        speciesChanged = true;
        this.pack = next;
        this.history = [];
        this.recentSaid = [];
        this.interactions = { ...defaultInteractionState(), tapCount: this.interactions.tapCount, faintTimes: this.interactions.faintTimes };
        this.overlays.clearEffects();
        if (this.state.behaviour) this.act({ type: 'cancelTrick' });
      }
    }
    this.lyreRescheduleOnRate(keys, speciesChanged);
    if (keys.includes('paused') && !settings.paused) {
      this.lastTick = Date.now();
      this.schedule(fastTickMs(this.powerProfile));
    }
    if (keys.includes('kidMode') && settings.kidMode) this.history = this.history.slice(-HISTORY_MAX_KID);
    if (keys.some((k) => k !== 'petPosition')) {
      this.overlays.broadcastConfig(this.config());
      this.publish(true);
    }
  }

  refreshPack(): void {
    this.pack = this.packs.resolve(this.inst().species);
    this.overlays.broadcastConfig(this.config());
    this.publish(true);
  }

  // ---------- the lyrebird: idle mimicry, learned phrases, the voice-copy mic ----------

  /** When the lyrebird may next copy a sound / say a learned phrase unprompted (src/shared/lyrebird/mimic.ts). */
  private lyreMimicAt = Date.now() + MIMIC_FIRST_MS + Math.random() * MIMIC_FIRST_MS;
  /** null until the first tick (the store and the species are known then), so the first phrase follows the chosen rate too */
  private lyrePhraseAt: number | null = null;
  private lyreLastMimic: string | null = null;
  private lyreLastPhrase: string | null = null;

  /** Rarely, at idle: copy another sound (a bird it knows, another pet in its own pitch, a Perch chime) or say a phrase. */
  private lyreTick(now: number, paused: boolean): void {
    if (!voiceProfile(this.species()) || this.demo || paused) return;
    const gate = { soundsAllowed: this.soundsAllowed(now), idle: this.available(now) && this.state.mode !== 'walk', hushed: this.dnd(now) || this.isShy() };
    // only the lyrebird copies other sounds; every talking pet (the cockatoo too) says its learned phrases now and then
    if (this.species() === 'lyrebird' && mimicDue(now, this.lyreMimicAt, gate)) {
      this.lyreMimicAt = nextAt(now, Math.random, MIMIC_GAP_MS);
      this.lyreMimic(now);
    } else {
      this.lyrePhraseAt ??= this.nextPhraseAt(now);
      if (phrasesOf(this.species(), this.store.get()).length && mimicDue(now, this.lyrePhraseAt, gate)) {
        this.lyrePhraseAt = this.nextPhraseAt(now);
        this.sayLearnedPhrase();
      }
    }
  }

  /** When the next unprompted phrase may come: `now` plus a gap at this species' "How often" (Rarely, Sometimes, Often). */
  private nextPhraseAt(now: number): number {
    return nextAt(now, Math.random, phraseGap(phraseRateOf(this.species(), this.store.get())));
  }

  /** "How often" changed (or the pet became another species): the next phrase comes within the new range from now. */
  private lyreRescheduleOnRate(keys: readonly (keyof Settings)[], speciesChanged: boolean): void {
    const vp = voiceProfile(this.species());
    if (vp && (speciesChanged || keys.includes(vp.rateKey))) this.lyrePhraseAt = this.nextPhraseAt(Date.now());
  }

  /** One mimicry bout: it stands tall and sings the copy. */
  lyreMimic(now = Date.now()): void {
    const household = this.hh ? this.hh.all().map((p) => p.species()) : [];
    const clips = mimicPetClips(household, SPECIES_IDS, (s) => CLIP_FOR[s]?.[SPECIES_CALL[s] ?? ''] ?? []);
    const pick = pickMimic(Math.random, clips, this.lyreLastMimic);
    this.lyreLastMimic = pick.sound;
    if (!this.soundsAllowed(now)) return;
    this.hold('reach', 1800);
    this.sendSound(mimicMessage(pick), 'vocal', pick.sound, 1);
  }

  /**
   * Say a learned phrase in the bird voice (the overlay speaks it, src/renderer/voice/mimic.ts sayAsBird), with the
   * words in a bubble. `text` from the menu's "Say it"; otherwise one it knows, not the one said last.
   */
  sayLearnedPhrase(text?: string): void {
    const s = this.store.get();
    const vp = voiceProfile(this.species());
    const phrase = text ?? pickPhrase(phrasesOf(this.species(), s), Math.random, this.lyreLastPhrase);
    if (!phrase || !vp) return;
    this.lyreLastPhrase = phrase;
    const now = Date.now();
    // the bird voice adds an intro whistle and sometimes a repeat: hold the pose for a typical song's length
    this.hold('reach', 3400);
    if (s.speechBubbles) this.say({ text: vp.bubble(phrase), action: 'none' });
    if (this.soundsAllowed(now)) this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:lyre', { type: 'say', text: phrase });
  }

  /** A break reminder (a refresh offer) may come with a learned phrase, a beat after the offer. */
  lyreBreakPhrase(): void {
    if (!phrasesOf(this.species(), this.store.get()).length || Math.random() >= BREAK_PHRASE_CHANCE) return;
    setTimeout(() => this.sayLearnedPhrase(), 2600);
  }

  /** "Copy me" in the menu: listen (the overlay opens the mic for up to 5 s, then sings it back). */
  lyreListen(): void {
    const vp = voiceProfile(this.species());
    if (!vp) return;
    if (!copyVoiceOn(this.species(), this.store.get())) {
      this.say({ text: `Turn on "${vp.denLabel}" in the Den first, and I will.`, action: 'think' });
      return;
    }
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:lyre', { type: 'listen' });
  }

  /** The voice-copy setting was just turned on: the overlay checks there is a microphone at all. */
  lyreCheckMic(): void {
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:lyre', { type: 'checkMic' });
  }

  /** The overlay could not use the mic: a friendly bubble, and the setting goes back off when it would only fail again. */
  lyreMicProblem(problem: MicProblem): void {
    const key = (this.pack && voiceProfile(this.species())?.copyKey) || 'lyreCopyVoice';
    if (micProblemDisables(problem) && this.store.get()[key]) this.store.update({ [key]: false });
    this.say({ text: micProblemBubble(problem, process.platform), action: 'think' });
  }

  // ---------- the cockatoo: the upside-down hang, dancing to music (src/shared/cockatoo/behaviour.ts) ----------

  private cocky = new CockatooTimers();

  /** topHang: after its crouch and flap, it flies up to the top edge of the work area, hangs there, then flies down. */
  private cockatooHang(): void {
    setTimeout(() => {
      if (this.state.behaviour?.id !== 'topHang' || this.shy) return;
      const displays = this.overlays.displays();
      const d = displays.find((x) => x.id === this.state.displayId) ?? displays[0];
      if (!d) return;
      const { width, height } = this.dims();
      const path = planHang({ x: this.state.x, y: this.state.y }, flightBounds(d, width, height), Math.random, height);
      this.cocky.lastHangAt = Date.now();
      this.act({ type: 'fly', id: HANG_TRICK_ID, anim: 'fly', path, calm: 'flap', speedMul: HANG_SPEED_MUL });
    }, 450);
  }

  /** Sound has been playing a while (macOS pmset, never the microphone): now and then the cockatoo dances to it. */
  private cockatooTick(now: number, paused: boolean): void {
    if (this.species() !== 'cockatoo' || this.demo || paused || this.store.get().temperament === 'off') return;
    const ic = this.hh?.interruptState(now);
    const playing = musicPlaying(senseAudio(now), !!ic?.meeting || this.isRecording());
    const idle = this.available(now) && this.state.mode !== 'walk';
    const hushed = this.dnd(now) || this.quietHours(now) || !!ic?.fullscreen || this.shy !== null;
    if (!musicDanceDue({ playing, now, lastDanceAt: this.cocky.lastMusicDanceAt, idle, reducedMotion: this.reducedMotion(), hushed })) return;
    this.cocky.lastMusicDanceAt = now;
    this.startTrick('cockydance');
  }

  // ---------- talking ----------

  say(msg: SayMessage): void {
    if (msg.text && !msg.thinking) {
      this.recentSaid.push(msg.text);
      if (this.recentSaid.length > RECENT_LINES) this.recentSaid.shift();
    }
    if (msg.text && !msg.thinking) this.hh?.noteBubble(this.petId, msg.text, Date.now());
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:say', this.isLead() ? msg : { ...msg, petId: this.petId });
  }

  /** A household line (banter turn, play line): said and acted like a brain line, no budget (the caller spent it). */
  speak(text: string, action?: string, emoji?: string[]): void {
    if (!this.store.get().speechBubbles) return;
    this.perform(text, action, null, emoji);
  }

  /**
   * The album's reveal (src/main/wardrobe.ts): sparkles while the pet shows its new find off with a twirl, then the
   * line. Reduced motion: a few still sparkles and a happy pose, no twirl. No line with speech bubbles off. The keeper
   * already waits out quiet, shy, meetings, full screen and pauses.
   */
  /** A calm moment for the album's reveal (src/main/wardrobe.ts momentOk; src/shared/album.ts revealMomentOk). */
  canRevealFind(heldForMs = 0, now = Date.now()): boolean {
    return revealMomentOk(this.budget, this.gates(now), now, heldForMs);
  }

  /**
   * The reveal: sparkles and a twirl (calm under reduced motion), the pet's happy sound and one line, each on its own
   * budget token. A missing sound or bubble token (or sounds or bubbles off) just leaves that part out.
   */
  revealFind(line: string): void {
    const now = Date.now();
    const parts = revealParts(this.budget, this.gates(now), now, this.soundsAllowed(now));
    if (parts.setPiece) this.budget = spend(this.budget, 'setPiece', now);
    this.startTrick(this.reducedMotion() ? 'revealCalm' : 'reveal', false);
    if (parts.sound) {
      this.budget = spend(this.budget, 'sound', now);
      this.playSoundOf('greet', now);
    }
    if (parts.bubble) {
      this.budget = spend(this.budget, 'bubble', now);
      this.say({ text: line, emoji: ['✨'] });
    }
  }

  /**
   * The end of a focus session (src/main/focus.ts): one wave with its call and one short line. Skipped (the treat is
   * already given) under shy, Quiet, quiet hours, a pause, full screen, a recording, or while the pet sleeps.
   * Returns true if the pet cheered.
   */
  focusCheer(line: string, now = Date.now()): boolean {
    const s = this.store.get();
    if (this.manualQuiet(now) || this.quietHours(now) || s.paused || this.suspended || this.isRecording() || (this.hh?.isFullscreen() ?? false)) return false;
    if (this.state.mode === 'sleep' || this.state.mode === 'drag') return false;
    this.playReaction('greet', now, !this.soundsAllowed(now));
    if (s.speechBubbles) this.say({ text: line, emoji: ['🎉'] });
    return true;
  }

  /** A to-do line ticked off: a small happy hop, silent (no line, no sound), never through shy or a pause. */
  focusTodoHappy(now = Date.now()): void {
    const s = this.store.get();
    if (this.shy || s.paused || this.suspended || this.state.mode === 'sleep') return;
    this.playReaction('doubleTap', now, true);
  }

  /** The lead went shy (true) or came back (false): the desk notes hide with it (src/main/notes.ts). */
  onShyChange?: (shy: boolean) => void;

  /** "Deliver a note": the walking speed the errand is timed by (DIP/s). */
  walkSpeed(): number {
    return this.env().walkSpeed;
  }

  /**
   * "Deliver a note": the note is down, a small happy hop. Asked for, so it plays in Quiet too, but silently there (and
   * in quiet hours or with sounds off); never through shy or a pause (the note was put down without the pet then).
   */
  noteDelivered(now = Date.now()): void {
    const s = this.store.get();
    if (this.shy || s.paused || this.suspended) return;
    this.playReaction('doubleTap', now, !this.soundsAllowed(now));
  }

  /** A household script step: walk or run to x on this pet's display. */
  goTo(x: number, run: boolean): void {
    if (this.state.mode === 'sleep') this.wake();
    this.act({ type: 'goTo', x, run });
  }

  face(dir: 1 | -1): void {
    this.act({ type: 'face', dir });
  }

  /** A household script step: fly a path (the show-off loop); the calm anim in place when travel is off. */
  flyPath(path: { x: number; y: number }[], anim: string, calm: string): void {
    if (this.state.mode === 'sleep') this.wake();
    this.act({ type: 'fly', id: 'scripted:fly', anim, path, calm });
  }

  /** A household script step: hold an anim (rig anim or a species action) for a while. */
  hold(anim: string, holdMs: number): void {
    if (this.state.mode === 'drag' || this.state.mode === 'fall') return;
    this.act({ type: 'react', id: `anim:${anim}`, anim, holdMs });
  }

  /** Needs change from a household event (a game, a delighted answer to the ladder). */
  applyNeeds(fx: Partial<Needs>): void {
    this.needs = applyNeedEffects(this.needs, fx);
  }

  /** Busy with something the household should wait for: walking a script, holding an anim, held by the user. */
  busy(): boolean {
    const m = this.state.mode;
    return m === 'drag' || m === 'fall' || (m === 'walk' && !!this.state.behaviour?.id.startsWith('scripted:')) || (m === 'trick' && !!this.state.trick);
  }

  /** Free for the household: awake, grounded, not held, not mid-trick or chat, not eating. */
  available(now = Date.now()): boolean {
    const st = this.state;
    if (this.shy || this.chatBusy || this.pendingFeed) return false;
    if (st.mode !== 'idle' && st.mode !== 'sit' && st.mode !== 'walk') return false;
    if (this.currentReaction && this.currentReaction.until > now) return false;
    if (st.mode === 'walk' && !st.behaviour) return false;
    return true;
  }

  /** Tick right now (a household script just changed something). */
  kick(): void {
    this.schedule(fastTickMs(this.powerProfile));
  }

  /** Publish the snapshot even if it did not change (a config or household change the overlay must redraw for). */
  republish(): void {
    this.lastSnapshotJson = '';
    this.publish(true);
  }

  /** The voice lane cut this pet's clip short: stop its loop (a queued one-shot simply never plays). */
  stopVoice(): void {
    this.stopLoop();
  }

  /** A ladder step's call (a vocab sound): the species' voice for it, through the voice lane, unprompted priority. */
  callSound(sound: string): void {
    if (!this.soundsAllowed(Date.now())) return;
    if ((SOUNDS as readonly string[]).includes(sound)) this.sfx(sound as Sound, 2);
  }

  /**
   * A play-together voice cue (joint-voice.ts) in this pet's own voice: its species' sound for the cue, else (a gallery
   * or imported pet) its pet.json voice or the default voice set. Unprompted priority, through the voice lane.
   */
  jointVoice(cue: VoiceCue): void {
    const now = Date.now();
    if (!this.soundsAllowed(now) || this.shy) return;
    const sp = this.speciesDef();
    const id = cueSfx(this.species(), cue, (k) => sp?.reactions[k]?.sound?.id);
    if (id) this.playSfxId(id, 2);
    else if (!sp) this.playSoundOf(CUE_REACTION[cue], now);
  }

  /**
   * A sound mimic (Echo the lyrebird) answers in another species' call: that species' own sound in its higher voice,
   * the same `mimic:` message as its idle mimicry, through this pet's lane. Nothing it would copy: its own call.
   */
  mimicVoice(species: string): void {
    const now = Date.now();
    if (!this.soundsAllowed(now) || this.shy) return;
    const pick = mimicCopy(species, Math.random);
    if (!pick) {
      this.jointVoice('call');
      return;
    }
    if (!sfxGapOk(this.lastSfxAt, now)) return;
    this.lastSfxAt = now;
    this.lyreLastMimic = pick.sound;
    this.sendSound(mimicMessage(pick), 'vocal', pick.sound, 2);
  }

  /** One of this pet's own sfx ids at a play-together beat (Banjo's huff, grunt, foot thump), through its lane. */
  jointSfx(id: string): void {
    const now = Date.now();
    if (!this.soundsAllowed(now) || this.shy) return;
    this.playSfxId(id, 2);
  }

  /** A sound mimic (Echo) copies one sound it just heard (Banjo's foot thump) in its own pitch. */
  mimicSfx(sound: string): void {
    const now = Date.now();
    if (!this.soundsAllowed(now) || this.shy || !copyable(sound)) return;
    if (!sfxGapOk(this.lastSfxAt, now)) return;
    this.lastSfxAt = now;
    const pick: MimicPick = { sound, detune: Math.round(MIMIC_DETUNE[0] + Math.random() * (MIMIC_DETUNE[1] - MIMIC_DETUNE[0])), kind: 'pet' };
    this.lyreLastMimic = pick.sound;
    this.sendSound(mimicMessage(pick), 'sfx', pick.sound, 2);
  }

  /** An overlay effect at this pet (hearts, confetti). */
  effect(id: string): void {
    if (this.shy) return;
    if (this.reducedMotion() && id !== 'hearts') return;
    this.sendTrick({ id, seed: Math.random() });
  }

  /** A line with one-tap choices under it (a break offer). */
  offer(text: string, emoji: string[] | undefined, choices: { id: string; label: string }[]): void {
    if (!this.store.get().speechBubbles) return;
    this.say({ text, emoji: emoji && emoji.length ? emoji : undefined, choices });
    this.playReaction('greet', Date.now(), true);
  }

  /** The last idle poll (ms), for the companions. */
  idleMsValue(): number | undefined {
    return this.systemIdleMs;
  }

  /** Seconds since the last input (the last 5 s poll). */
  systemIdleSec(): number {
    return (this.systemIdleMs ?? 0) / 1000;
  }

  /**
   * The lead pet was removed: this controller takes over the next pet's identity (its saved state and live spot),
   * so main's single controller reference keeps working.
   */
  adopt(petId: string, where: { x: number; y: number; displayId: number } | null): void {
    this.persist(Date.now(), true);
    this.petId = petId;
    this.pack = this.packs.resolve(this.inst().species);
    this.needs = { ...DEFAULT_NEEDS };
    this.ruffle = 0;
    this.memory = emptyMemory(localDay(Date.now()));
    this.history = [];
    this.recentSaid = [];
    this.cheekFill = 0;
    this.stash = 0;
    this.restore();
    const pos = where ?? this.inst().position;
    if (pos) this.act({ type: 'teleport', x: pos.x, y: pos.y, displayId: pos.displayId });
    this.overlays.broadcastConfig(this.config());
    this.republish();
  }

  /** The pet says a line and performs its action: trick id, rig anim, 'sleep', or none. */
  private perform(text: string, action?: string, sound?: string | null, emoji?: string[]): void {
    const rm = this.reducedMotion();
    if (action && isAction(action)) action = mapActionForReducedMotion(action, rm);
    this.say({ text, action, sound: sound ?? undefined, emoji: emoji && emoji.length ? emoji : undefined });
    if (sound && (SOUNDS as readonly string[]).includes(sound) && this.soundsAllowed(Date.now())) this.sfx(sound as Sound);
    if (!action || action === 'none') return;
    if (action === 'sleep') this.nap();
    else if (action === 'wake') this.wake();
    else if (getTrick(action)) this.startTrick(action);
    else if (this.state.mode !== 'drag' && this.state.mode !== 'fall') {
      // A rig anim (sit, happy, think, listen, breathe, dance, wave, spin): hold it briefly.
      const holdMs = action === 'sit' ? 4000 : action === 'breathe' ? 6000 : 1800;
      this.act({ type: 'react', id: `anim:${action}`, anim: action, holdMs });
    }
  }

  private slots(): { tap_count: number; name: string } {
    return { tap_count: this.interactions.tapCount, name: this.petName() };
  }

  /** Quick line for a trigger: the per-species pool (seeds + generated), never a model call. */
  private sayLine(trigger: Trigger, level?: number, fallback?: string): void {
    const s = this.store.get();
    if (!s.speechBubbles) return;
    const now = Date.now();
    if (this.dnd(now) || this.quietHours(now)) return;
    // a memory of the real pet now and then (at most 1 in 6 lines, never the same memory twice in a row)
    const profile = this.inst().profile;
    const moment = profile ? memoryTriggerFor(trigger) : null;
    if (profile && moment) {
      const m = chooseMemoryLine(this.memoryLines, memoryLineCandidates(profile, moment, { species: this.species(), kidMode: s.kidMode, memorial: profile.memorial }), Math.random);
      if (m) {
        this.memoryLines = recordLine(this.memoryLines, m.key);
        this.perform(m.say, m.action, null);
        return;
      }
    }
    let line = this.brain.quickLine(this.species(), trigger, { level, bodyMood: this.mood(), kidMode: s.kidMode, slots: this.slots() });
    // a memorial pet skips the faint gags and "where were you" lines (re-pick; the cache moves past a used line)
    for (let i = 0; i < 3 && line && profile?.memorial && !memorialSafe(line.say); i++) {
      line = this.brain.quickLine(this.species(), trigger, { level, bodyMood: this.mood(), kidMode: s.kidMode, slots: this.slots() });
    }
    if (line && profile?.memorial && !memorialSafe(line.say)) line = null;
    if (line) {
      if (profile) this.memoryLines = recordLine(this.memoryLines, null);
      this.perform(line.say, line.action, null, line.emoji);
      return;
    }
    const quips = this.config().quips;
    const text = fallback ?? quips[Math.floor(Math.random() * quips.length)];
    if (text) {
      if (profile) this.memoryLines = recordLine(this.memoryLines, null);
      this.say({ text });
    }
  }

  /** Kid mode (safety.md §5): never repeat digits, handles, or a place/school after "I live in" / "my school is". */
  private scrub(text: string): string {
    return text
      .replace(/\d{7,}/g, '')
      .replace(/@\w+/g, '')
      .replace(/\b(i live in|my school is)\s+([A-Z][\w'-]*(\s+[A-Z][\w'-]*)*)/gi, '$1 …');
  }

  private pushHistory(turn: BrainTurn): void {
    const s = this.store.get();
    this.history.push({ role: turn.role, text: s.kidMode ? this.scrub(turn.text) : turn.text });
    const max = s.kidMode ? HISTORY_MAX_KID : HISTORY_MAX;
    if (this.history.length > max) this.history.splice(0, this.history.length - max);
  }

  /** Typed or spoken chat: distress check → local intents → live brain call, with a seed-line fallback. */
  async chat(text: string, source: 'message' | 'voice' = 'message'): Promise<void> {
    const t = text.trim().slice(0, 500);
    if (!t) return;
    const s = this.store.get();
    const now = Date.now();
    // safety.md §1: the distress check runs on the RAW text before the intent parser and the LLM.
    const plan = prepareChat(t, s.kidMode);
    if (plan.kind === 'crisis') {
      this.crisis(plan.hit.category, now);
      return;
    }
    if (plan.kind === 'intent' && (source === 'voice' || plan.intent.kind !== 'chat')) {
      this.runIntent(plan.intent);
      return;
    }
    if (plan.kind === 'empty') {
      this.sayLine('fallback');
      return;
    }
    this.routeInteraction({ kind: source === 'voice' ? 'voice' : 'chat' }, now);
    if (this.chatBusy) {
      // Queue only the latest message; the pet keeps thinking.
      this.pendingChat = { text: t, source };
      return;
    }
    this.pushHistory({ role: 'user', text: t });
    if (!s.smartReplies) {
      // without the AI brain the seed lines do not know the pet's name: answer that one ourselves
      if (isNameQuestion(t)) {
        const text = nameReply(this.petName(), !this.nameNoteSaid);
        this.nameNoteSaid = true;
        this.pushHistory({ role: 'pet', text });
        this.perform(text);
        return;
      }
      this.localReply();
      return;
    }
    this.chatBusy = true;
    this.say({ text: '', thinking: true });
    this.playReaction('think', now);
    try {
      const reply = await this.brain.askLive({
        species: this.species(),
        text: t,
        event: source,
        bodyMood: this.mood(),
        tapCount: this.interactions.tapCount,
        sessionMin: Math.floor((Date.now() - this.sessionStart) / 60_000),
        recentLines: this.recentSaid,
        history: this.history.slice(-4),
        reducedMotion: this.reducedMotion(),
        // "Make one like my pet": the memories go to the user's own AI account, only with Smart replies on
        petName: this.petName(),
        memories: memoriesPromptBlock(this.inst().profile, { kidMode: s.kidMode }),
      });
      if (reply?.crisis) {
        this.crisis('selfharm', Date.now());
      } else if (reply) {
        this.pushHistory({ role: 'pet', text: reply.say });
        this.perform(reply.say, reply.action, reply.sound, reply.emoji);
      } else {
        this.localReply();
      }
    } finally {
      this.chatBusy = false;
      if (this.state.mode === 'trick' && this.state.trick?.id === 'think') this.act({ type: 'cancelTrick' });
      const next = this.pendingChat;
      this.pendingChat = null;
      if (next) void this.chat(next.text, next.source);
    }
  }

  /** Distress path (safety.md §3): fixed copy + Resources panel, pet goes gentle, budget silent 10 min, nothing stored. */
  private crisis(category: Parameters<typeof crisisCopy>[0], now: number): void {
    const s = this.store.get();
    this.overlays.clearEffects();
    this.pendingChat = null;
    this.budget = silence(this.budget, now + 10 * 60_000);
    this.playReaction('gentle', now, true);
    let region: string | undefined;
    try {
      region = app.getLocaleCountryCode();
    } catch {
      region = undefined;
    }
    const data = this.helplines?.forRegion(region);
    const help: HelpMessage = {
      lines: (data?.lines ?? []).map((l) => ({ name: l.name, call: l.call, text: l.text, url: l.url })),
      fallback: data?.fallback?.url ? { name: data.fallback.name, url: data.fallback.url } : { name: 'Find A Helpline', url: 'https://findahelpline.com/' },
    };
    // NEEDS HUMAN REVIEW: the crisis copy comes from src/shared/safety.ts (design/prompts/safety.md §3).
    this.overlays.sendToPetDisplay(this.state.displayId, 'overlay:say', { text: crisisCopy(category, s.kidMode, this.petName()), help });
  }

  /** "Find help" on the Resources panel: open the helpline site from our own data file, never from model output. */
  async openHelp(): Promise<void> {
    let region: string | undefined;
    try {
      region = app.getLocaleCountryCode();
    } catch {
      region = undefined;
    }
    const data = this.helplines?.forRegion(region);
    const url = data?.lines.find((l) => l.url)?.url ?? data?.fallback?.url ?? 'https://findahelpline.com/';
    if (/^https:\/\/(findahelpline\.com|988lifeline\.org)\//.test(url)) await shell.openExternal(url);
  }

  private localReply(): void {
    const line = this.brain.quickLine(this.species(), 'fallback', { bodyMood: this.mood(), kidMode: this.store.get().kidMode, slots: this.slots() });
    const text = line?.say ?? this.config().quips[0] ?? 'hi!';
    this.pushHistory({ role: 'pet', text });
    this.perform(text, line?.action ?? pickTrick('random', this.disabledForRandom(), Math.random, this.recentTricks, this.species())?.id, null, line?.emoji);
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
      case 'feed':
        this.feed(intent.food);
        break;
      case 'go': {
        const d = this.overlays.displays().find((x) => x.id === this.state.displayId);
        if (d) {
          const x = intent.dir === 'left' ? Math.max(d.workArea.x + 60, this.state.x - 300) : Math.min(d.workArea.x + d.workArea.width - 60, this.state.x + 300);
          this.act({ type: 'teleport', x, y: this.state.y, displayId: d.id });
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
        this.say({ text: 'shh. okay.' });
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
    const visible = ALL_TRICKS.filter((t) => !t.hidden && !DEMO_SKIP.has(t.id) && !t.species);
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
    // Every other step: a species reaction / new rig anim instead of a trick, so the demo shows the new poses too.
    const sp = this.speciesDef();
    if (this.demoIndex % 4 === 2 && sp) {
      const keys: ReactionKey[] = ['bonk3', 'bonk4', 'greet', 'petLong', 'wake', 'throwLand', 'recover'];
      const key = keys[Math.floor(this.demoIndex / 4) % keys.length];
      this.playReaction(key, Date.now(), true);
      this.sayLine(key.startsWith('bonk') ? 'bonk' : 'tap', key === 'bonk3' ? 3 : undefined);
      console.log(`[perch demo] pet: ${this.pack.manifest.id} reaction: ${key}`);
      return;
    }
    this.startTrick(trick.id);
    if (this.demoIndex % 2 === 0) this.sayLine('tap');
    console.log(`[perch demo] pet: ${this.pack.manifest.id} trick: ${trick.id}`);
  }
}
