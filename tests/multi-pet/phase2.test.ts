/**
 * Phase 2 wiring helpers that are pure: legacy writes reaching the lead pet, the quiet position save, the
 * behaviour-state.json v1 → v2 migration, the fullscreen heuristic and the household's goTo / face actions.
 */
import { describe, expect, it } from 'vitest';
import { defaultSettings, legacyToLead, onlyPositionsChanged, sanitizeSettings, type PetInstance, type Settings } from '../../src/shared/settings.js';
import { parseBehaviourFile } from '../../src/main/behaviour-store.js';
import { fullscreenLikely, learnInsets, menuBarInset } from '../../src/shared/fullscreen.js';
import { apply, createPet, SCRIPTED_RUN, step, type DisplayInfo, type PetEnv } from '../../src/shared/state-machine.js';

const dog: PetInstance = { id: 'p_k2dog1', species: 'dog', color: null, name: 'Biscuit', size: null, position: null, addedAt: 5 };

function two(): Settings {
  const s = defaultSettings();
  return { ...s, pets: [{ ...s.pets[0], species: 'cat', name: 'Miso' }, dog] };
}

function write(prev: Settings, partial: Partial<Settings>): Settings {
  return legacyToLead(prev, partial, sanitizeSettings({ ...prev, ...partial }, prev));
}

describe('legacy single-pet writes reach the lead (pets[0])', () => {
  it('petId swaps the lead species and takes that species’ saved colour and name; the second pet is untouched', () => {
    const s = { ...two(), petColors: { dog: 'black' }, petNames: { dog: 'Rex' } };
    const n = write(s, { petId: 'dog' });
    expect(n.pets[0]).toMatchObject({ id: s.pets[0].id, species: 'dog', color: 'black', name: 'Rex' });
    expect(n.pets[1]).toEqual(dog);
  });
  it('petColors and petNames for the lead species update the lead; a reset colour clears it', () => {
    const s = two();
    const c = write(s, { petColors: { ...s.petColors, cat: 'black' } });
    expect(c.pets[0].color).toBe('black');
    const r = write(c, { petColors: {} });
    expect(r.pets[0].color).toBeNull();
    const nm = write(s, { petNames: { cat: 'Tofu' } });
    expect(nm.pets[0].name).toBe('Tofu');
  });
  it('petPosition (Bring here, the tick) moves the lead; a write that sets pets wins', () => {
    const s = two();
    const pos = { x: 100, y: 900, displayId: 1 };
    expect(write(s, { petPosition: pos }).pets[0].position).toEqual(pos);
    const pets = [{ ...s.pets[0], name: 'Set' }, dog];
    expect(write(s, { pets, petNames: { cat: 'Ignored' } }).pets[0].name).toBe('Set');
  });
  it('a position-only change is quiet (no tray rebuild or Den push every 10 s)', () => {
    const s = two();
    const moved = s.pets.map((p) => ({ ...p, position: { x: 1, y: 2, displayId: 3 } }));
    expect(onlyPositionsChanged(s.pets, moved)).toBe(true);
    expect(onlyPositionsChanged(s.pets, [{ ...s.pets[0], name: 'x' }, dog])).toBe(false);
    expect(onlyPositionsChanged(s.pets, [s.pets[0]])).toBe(false);
  });
});

describe('behaviour-state.json: v1 (one pet) migrates to v2 {household, pets}', () => {
  const v1 = {
    version: 1,
    savedAt: 10,
    needs: { tiredness: 0.2, boredom: 0.5, affection: 0.3, curiosity: 0.4 },
    ruffle: 0.1,
    memory: { history: ['nap'], lastPlayed: {}, playsToday: {}, day: '2026-12-02' },
    faintTimes: [],
    budget: { tokens: { setPiece: 1, sound: 2, bubble: 1, invite: 2, approach: 2 }, updatedAt: 9, silentUntil: 0, declines: 0, invitePausedUntil: 0 },
    tapCount: 3,
    tapDay: '2026-12-02',
    lastMorningDay: '2026-12-02',
    lastWelcomeBackAt: 0,
    cheekFill: 2,
  };
  it('the single pet becomes the lead entry and its budget the household budget', () => {
    const f = parseBehaviourFile(v1, 'p_000000')!;
    expect(f.version).toBe(2);
    expect(Object.keys(f.pets)).toEqual(['p_000000']);
    expect(f.pets.p_000000.needs.boredom).toBe(0.5);
    expect(f.pets.p_000000.cheekFill).toBe(2);
    expect(f.pets.p_000000.budget).toBeNull();
    expect((f.household.budget as { tokens: Record<string, number> }).tokens.sound).toBe(2);
  });
  it('v2 keeps well-formed pets under valid ids only; junk starts fresh', () => {
    const v2 = { version: 2, savedAt: 1, household: { budget: { tokens: { bubble: 'x' }, updatedAt: 1 } }, pets: { p_000000: v1, 'bad id': v1, p_k2dog1: { needs: 'no' } } };
    const f = parseBehaviourFile(v2, 'p_000000')!;
    expect(Object.keys(f.pets)).toEqual(['p_000000']);
    expect(f.household.budget).toBeNull();
    expect(parseBehaviourFile({ version: 3 }, 'p_000000')).toBeNull();
    expect(parseBehaviourFile('nope', 'p_000000')).toBeNull();
  });
});

describe('fullscreen heuristic (menu-bar inset gone on a display that had one)', () => {
  const d = (top: number) => ({ id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: top, width: 1470, height: 956 - top - 0 } });
  it('fires only after an inset was seen, only on macOS', () => {
    expect(menuBarInset(d(33))).toBe(33);
    let seen = learnInsets({}, [d(33)]);
    expect(fullscreenLikely(seen, [d(33)], 'darwin')).toBe(false);
    expect(fullscreenLikely(seen, [d(0)], 'darwin')).toBe(true);
    expect(fullscreenLikely(seen, [d(0)], 'win32')).toBe(false);
    // an auto-hiding menu bar never shows an inset: never a false positive
    seen = learnInsets({}, [d(0)]);
    expect(fullscreenLikely(seen, [d(0)], 'darwin')).toBe(false);
  });
});

describe('household script actions on the state machine', () => {
  const displays: DisplayInfo[] = [{ id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 }, scaleFactor: 2 }];
  const env = (over: Partial<PetEnv> = {}): PetEnv => ({ displays, width: 100, height: 100, walkSpeed: 100, runSpeed: 300, walkAround: true, sleepWhenIdle: false, idleToSleepMs: 1e9, chaseCursor: false, cursor: null, paused: false, choose: () => null, travelAllowed: true, nowMs: 0, ...over });
  const land = (x: number) => {
    let s = createPet(displays, { x, y: 956, displayId: 1 });
    for (let i = 0; i < 40 && s.mode === 'fall'; i++) s = step(s, 50, env()).state;
    return s;
  };
  it('goTo walks to x on the pet’s own display (clamped), even when cursor politeness forbids travel; run is faster', () => {
    let s = land(300);
    s = apply(s, { type: 'goTo', x: 5000 }, env()).state;
    expect(s.mode).toBe('walk');
    expect(s.walkTargetX).toBe(1420);
    for (let i = 0; i < 20; i++) s = step(s, 100, env({ travelAllowed: false })).state;
    expect(s.x).toBeGreaterThan(450);
    let r = land(300);
    r = apply(r, { type: 'goTo', x: 1000, run: true }, env()).state;
    expect(r.behaviour?.id).toBe(SCRIPTED_RUN);
    for (let i = 0; i < 5; i++) r = step(r, 100, env()).state;
    expect(r.x).toBeGreaterThan(400);
  });
  it('face turns without moving; neither acts on a held pet', () => {
    let s = land(300);
    s = apply(s, { type: 'face', dir: -1 }, env()).state;
    expect(s.facing).toBe(-1);
    const held = apply(s, { type: 'dragStart' }, env()).state;
    expect(apply(held, { type: 'goTo', x: 900 }, env()).state.mode).toBe('drag');
  });
});

describe('the guinea pig in the household (design/multi-pet/guineapig-pairs.md)', () => {
  it('has a greet style, names, a ladder invite (popcorn then wheek), a fetch style and play lines', async () => {
    const { SOCIAL, PAIR_LINES } = await import('../../src/shared/household/social-generated.js');
    const { ATTENTION, PLAY_LINES } = await import('../../src/shared/attention/generated.js');
    expect(SOCIAL.greetStyles.guineapig.anim).toBe('reach');
    expect(SOCIAL.defaultNames.guineapig[0]).toBe('Nugget');
    expect(ATTENTION.invites.guineapig).toMatchObject({ anim: 'hop', then: 'reach', sound: 'call' });
    expect(ATTENTION.games.fetch.styles.guineapig).toBe('bat');
    expect(Object.keys(PLAY_LINES)).toContain('guineapig');
    for (const p of ['bunny-guineapig', 'guineapig-hamster', 'cat-guineapig', 'dog-guineapig']) expect(Object.keys(PAIR_LINES)).toContain(p);
  });
  it('the Phase 1 specials fire on Phase 1 bases: popcornBinkyParty on copycat, notTheSame on stareContest', async () => {
    const { SOCIAL } = await import('../../src/shared/household/social-generated.js');
    const { jointDef, ENABLED_PHASE } = await import('../../src/shared/household/director.js');
    for (const id of ['popcornBinkyParty', 'notTheSame']) {
      const sp = SOCIAL.specials.find((s) => s.id === id)!;
      expect(sp.phase).toBeLessThanOrEqual(ENABLED_PHASE);
      expect(jointDef(sp.base!)!.phase).toBeLessThanOrEqual(ENABLED_PHASE);
    }
    expect(SOCIAL.specials.find((s) => s.id === 'herdTrain')!.phase).toBe(2);
  });
});
