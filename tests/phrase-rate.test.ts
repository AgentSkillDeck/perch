/**
 * "How often" for learned phrases (the Phrases sheet and the Den): Rarely 45-90 min (the default, the old rate),
 * Sometimes 15-30, Often 5-10, one choice per talking species. A change reschedules the next phrase from now; every
 * old gate still holds; the lyrebird's sound-mimic rate is untouched; v10 files migrate to Rarely.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIMIC_GAP_MS, PHRASE_GAP_MS, PHRASE_RATES, PHRASE_RATE_DEFAULT, PHRASE_RATE_GAP_MS, PHRASE_RATE_LABELS, isPhraseRate, nextAt, phraseGap,
} from '../src/shared/lyrebird/mimic.js';
import { defaultSettings, migrate, pickIpcWritable, sanitizeSettings, SETTINGS_VERSION } from '../src/shared/settings.js';
import { lyreMenuView, phraseRateOf, VOICE_PROFILES } from '../src/shared/voice-profiles.js';
import { MENU_ACTION_TYPES, parseMenuAction } from '../src/shared/popover.js';
import { PetController } from '../src/main/pet-controller.js';

const MIN = 60_000;

describe('the three rates', () => {
  it('Rarely is the default and the old 45-90 minutes; Sometimes 15-30; Often 5-10', () => {
    expect(PHRASE_RATES).toEqual(['rarely', 'sometimes', 'often']);
    expect(PHRASE_RATE_DEFAULT).toBe('rarely');
    expect(PHRASE_RATE_GAP_MS).toEqual({ rarely: [45 * MIN, 90 * MIN], sometimes: [15 * MIN, 30 * MIN], often: [5 * MIN, 10 * MIN] });
    expect(PHRASE_GAP_MS).toEqual([45 * MIN, 90 * MIN]);
    expect(PHRASE_RATE_LABELS).toEqual({ rarely: 'Rarely', sometimes: 'Sometimes', often: 'Often' });
  });

  it('nextAt stays inside each range, at both ends', () => {
    for (const r of PHRASE_RATES) {
      const [lo, hi] = phraseGap(r);
      expect(nextAt(1000, () => 0, phraseGap(r))).toBe(1000 + lo);
      expect(nextAt(1000, () => 0.999999, phraseGap(r))).toBeLessThanOrEqual(1000 + hi);
      expect(nextAt(1000, () => 0.999999, phraseGap(r))).toBeGreaterThan(1000 + hi - 1000);
    }
  });

  it('an unknown rate gets the default gap', () => {
    expect(phraseGap('hourly')).toEqual(PHRASE_RATE_GAP_MS.rarely);
    expect(phraseGap(undefined)).toEqual(PHRASE_RATE_GAP_MS.rarely);
    expect(isPhraseRate('often')).toBe(true);
    expect(isPhraseRate('Often')).toBe(false);
    expect(isPhraseRate(3)).toBe(false);
  });

  it('each talking species has its own setting', () => {
    expect(VOICE_PROFILES.lyrebird!.rateKey).toBe('lyrePhraseRate');
    expect(VOICE_PROFILES.cockatoo!.rateKey).toBe('cockatooPhraseRate');
    const s = { ...defaultSettings(), lyrePhraseRate: 'often' as const, cockatooPhraseRate: 'sometimes' as const };
    expect(phraseRateOf('lyrebird', s)).toBe('often');
    expect(phraseRateOf('cockatoo', s)).toBe('sometimes');
    expect(phraseRateOf('cat', s)).toBe('rarely');
  });
});

describe('settings', () => {
  it('defaults to Rarely for both', () => {
    expect(defaultSettings()).toMatchObject({ lyrePhraseRate: 'rarely', cockatooPhraseRate: 'rarely' });
  });

  it('v11 migration: a v10 file gets Rarely, the rate it had', () => {
    expect(SETTINGS_VERSION).toBe(11);
    const s = migrate({ version: 10, petId: 'lyrebird', lyrePhrases: ['g’day'] });
    expect(s.version).toBe(11);
    expect(s).toMatchObject({ lyrePhraseRate: 'rarely', cockatooPhraseRate: 'rarely', lyrePhrases: ['g’day'] });
  });

  it('a junk value in an old or a current file falls back to Rarely; a valid one is kept', () => {
    expect(migrate({ version: 10, lyrePhraseRate: 'constantly', cockatooPhraseRate: 'often' })).toMatchObject({ lyrePhraseRate: 'rarely', cockatooPhraseRate: 'often' });
    expect(migrate({ version: 11, lyrePhraseRate: 'sometimes', cockatooPhraseRate: 42 })).toMatchObject({ lyrePhraseRate: 'sometimes', cockatooPhraseRate: 'rarely' });
    expect(sanitizeSettings({ lyrePhraseRate: 'often' }).lyrePhraseRate).toBe('often');
    expect(sanitizeSettings({ lyrePhraseRate: null }).lyrePhraseRate).toBe('rarely');
  });

  it('the Den may write it over IPC', () => {
    expect(pickIpcWritable({ lyrePhraseRate: 'often', cockatooPhraseRate: 'sometimes' })).toEqual({ lyrePhraseRate: 'often', cockatooPhraseRate: 'sometimes' });
  });
});

describe('the menu', () => {
  it('the Phrases sheet shows the species’ own choice', () => {
    const s = { ...defaultSettings(), lyrePhrases: ['hello'], lyrePhraseRate: 'often' as const, cockatooPhraseRate: 'sometimes' as const };
    expect(lyreMenuView('lyrebird', s)).toMatchObject({ phrases: ['hello'], rate: 'often' });
    expect(lyreMenuView('cockatoo', s)).toMatchObject({ phrases: [], rate: 'sometimes' });
    expect(lyreMenuView('lyrebird', defaultSettings())?.rate).toBe('rarely');
    expect(lyreMenuView('dog', s)).toBeNull();
  });

  it('accepts the three rates and nothing else', () => {
    expect(MENU_ACTION_TYPES).toContain('lyreRate');
    for (const rate of PHRASE_RATES) expect(parseMenuAction({ type: 'lyreRate', rate })).toEqual({ type: 'lyreRate', rate });
    expect(parseMenuAction({ type: 'lyreRate', rate: 'always' })).toBeNull();
    expect(parseMenuAction({ type: 'lyreRate' })).toBeNull();
    expect(parseMenuAction({ type: 'lyreRate', rate: 'often', junk: 1 })).toEqual({ type: 'lyreRate', rate: 'often' });
  });
});

describe('the controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A talking pet with the mimic far off, so a tick can only say a phrase. `lyrePhraseAt` unset = never scheduled. */
  function pet(species: 'lyrebird' | 'cockatoo', over: Partial<ReturnType<typeof defaultSettings>> = {}, phraseAt: number | null = null) {
    const sent: [string, unknown][] = [];
    const settings = { ...defaultSettings(), ...over };
    const pc = Object.create(PetController.prototype) as Record<string, unknown>;
    Object.assign(pc, {
      store: { get: () => settings },
      pack: { manifest: { type: 'procedural', model: species, id: species } },
      overlays: { sendToPetDisplay: (_d: number, ch: string, msg: unknown) => sent.push([ch, msg]), broadcastConfig: () => {} },
      config: () => ({}),
      publish: () => {},
      hh: null, shy: null, guest: null, demo: false, chatBusy: false, pendingFeed: null, currentReaction: null,
      state: { displayId: 1, mode: 'idle', behaviour: null },
      lastSfxAt: 0, queuedVocal: null,
      lyreMimicAt: Date.now() + 1000 * MIN, lyrePhraseAt: phraseAt, lyreLastMimic: null, lyreLastPhrase: null,
      hold: () => {},
      say: (m: { text: string }) => sent.push(['overlay:say', m]),
    });
    const said = () => sent.filter(([ch]) => ch === 'overlay:lyre').map(([, m]) => (m as { text: string }).text);
    const tick = (paused = false) => (pc.lyreTick as (n: number, p: boolean) => void)(Date.now(), paused);
    const change = (keys: string[]) => (pc.onSettingsChanged as (s: unknown, k: string[]) => void)(settings, keys);
    return { pc, settings, sent, said, tick, change };
  }

  /** Tick once a minute for `minutes`. */
  function run(p: ReturnType<typeof pet>, minutes: number, paused = false): void {
    for (let i = 0; i < minutes; i++) {
      vi.advanceTimersByTime(MIN);
      p.tick(paused);
    }
  }

  it('the first phrase follows the chosen rate (not the old 45-90 minutes)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const p = pet('lyrebird', { lyrePhrases: ['hello', 'cuppa?'], lyrePhraseRate: 'often' });
    p.tick();
    expect(p.pc.lyrePhraseAt).toBe(Date.now() + 7.5 * MIN);
    run(p, 8);
    expect(p.said()).toHaveLength(1);
  });

  for (const rate of PHRASE_RATES) {
    it(`${rate}: every gap between phrases is inside ${PHRASE_RATE_GAP_MS[rate].map((n) => n / MIN).join('-')} minutes`, () => {
      const p = pet('cockatoo', { cockatooPhrases: ['hello', 'pretty bird', 'cuppa?'], cockatooPhraseRate: rate });
      const at: number[] = [];
      const [lo, hi] = PHRASE_RATE_GAP_MS[rate];
      p.tick();
      const start = Date.now();
      for (let i = 0; i < 6 * hi / MIN; i++) {
        vi.advanceTimersByTime(MIN);
        const before = p.said().length;
        p.tick();
        if (p.said().length > before) at.push(Date.now());
      }
      expect(at.length).toBeGreaterThanOrEqual(5);
      const gaps = [at[0]! - start, ...at.slice(1).map((t, i) => t - at[i]!)];
      // ticks are a minute apart, so a phrase lands up to a minute after it was due
      for (const g of gaps) {
        expect(g).toBeGreaterThanOrEqual(lo);
        expect(g).toBeLessThanOrEqual(hi + MIN);
      }
    });
  }

  it('never says the same phrase twice in a row', () => {
    const p = pet('lyrebird', { lyrePhrases: ['hello', 'cuppa?'], lyrePhraseRate: 'often' });
    run(p, 200);
    const s = p.said();
    expect(s.length).toBeGreaterThan(15);
    for (let i = 1; i < s.length; i++) expect(s[i]).not.toBe(s[i - 1]);
  });

  it('a change reschedules the next phrase within the new range from now', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const p = pet('lyrebird', { lyrePhrases: ['hello'] }, Date.now() + 80 * MIN);
    p.settings.lyrePhraseRate = 'often';
    p.change(['lyrePhraseRate']);
    expect(p.pc.lyrePhraseAt).toBe(Date.now() + 5 * MIN);
    run(p, 5);
    expect(p.said()).toEqual(['hello']);
    // and back to Rarely: a phrase due in minutes moves out to 45-90 from now
    p.settings.lyrePhraseRate = 'rarely';
    p.change(['lyrePhraseRate']);
    expect(p.pc.lyrePhraseAt).toBe(Date.now() + 45 * MIN);
  });

  it('only its own species’ choice reschedules it', () => {
    const due = Date.now() + 80 * MIN;
    const p = pet('cockatoo', { cockatooPhrases: ['hello'] }, due);
    p.settings.lyrePhraseRate = 'often';
    p.change(['lyrePhraseRate', 'soundVolume']);
    expect(p.pc.lyrePhraseAt).toBe(due);
    p.settings.cockatooPhraseRate = 'sometimes';
    p.change(['cockatooPhraseRate']);
    expect(p.pc.lyrePhraseAt as number).toBeGreaterThanOrEqual(Date.now() + 15 * MIN);
    expect(p.pc.lyrePhraseAt as number).toBeLessThanOrEqual(Date.now() + 30 * MIN);
  });

  it('Often keeps every gate: sounds off, Quiet, quiet hours, paused, walking, shy, Do Not Disturb', () => {
    const on = { lyrePhrases: ['hello'], lyrePhraseRate: 'often' as const };
    const due = Date.now() - 1;
    const cases = [
      pet('lyrebird', { ...on, sounds: false }, due),
      pet('lyrebird', { ...on, dndUntil: Date.now() + 1000 * MIN }, due),
      pet('lyrebird', { ...on, quietHours: { enabled: true, start: '11:00', end: '23:00' } }, due),
      pet('lyrebird', on, due),
      pet('lyrebird', on, due),
      pet('lyrebird', on, due),
    ];
    (cases[4]!.pc.state as { mode: string }).mode = 'walk';
    cases[5]!.pc.shy = { reason: 'camera' };
    cases.forEach((c, i) => c.tick(i === 3));
    for (const c of cases) expect(c.said()).toEqual([]);
    // the same bird with nothing in the way does say it
    const free = pet('lyrebird', on, due);
    free.tick();
    expect(free.said()).toEqual(['hello']);
  });

  it('says nothing unprompted with no phrases learned, whatever the rate', () => {
    const p = pet('cockatoo', { cockatooPhraseRate: 'often' });
    run(p, 60);
    expect(p.sent).toEqual([]);
  });

  it('Often leaves the lyrebird’s sound mimicry at 20-40 minutes', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const p = pet('lyrebird', { lyrePhrases: ['hello'], lyrePhraseRate: 'often' }, Date.now() + 1000 * MIN);
    p.pc.lyreMimicAt = Date.now() - 1;
    p.tick();
    expect(p.pc.lyreMimicAt).toBe(Date.now() + MIMIC_GAP_MS[0]);
    p.settings.lyrePhraseRate = 'sometimes';
    p.change(['lyrePhraseRate']);
    expect(p.pc.lyreMimicAt).toBe(Date.now() + MIMIC_GAP_MS[0]);
  });
});
