import { describe, expect, it } from 'vitest';
import {
  CARD_SHOW_DAYS,
  COOLDOWN_DAYS,
  DAY_MS,
  GITHUB_SPONSORS_ENABLED,
  KOFI_URL,
  MAX_CARDS,
  answerSupportCard,
  cardBlock,
  cooldownLeftDays,
  defaultSupportCard,
  isDonationLink,
  parseTapTally,
  reachedMilestones,
  sanitizeFirstRunAt,
  sanitizeSupportCard,
  stepSupportCard,
  supportCardCopy,
  supportLinkUrl,
  visibleSupportCard,
  type SupportCardState,
  type SupportContext,
} from '../src/shared/support';
import { SUPPORTERS_EMPTY, cleanSupporterName, parseSupporters } from '../src/shared/supporters';
import { IPC_READONLY_KEYS, defaultSettings, migrate, pickIpcWritable, sanitizeSettings } from '../src/shared/settings';
import { HOME_ACTION_TYPES, parseMenuAction } from '../src/shared/popover';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const T0 = Date.UTC(2026, 0, 1, 12);
const days = (n: number) => n * DAY_MS;

/** A context where a card is allowed, 40 days in. */
function ctx(over: Partial<SupportContext> = {}): SupportContext {
  return { now: T0 + days(40), firstRunAt: T0, taps: 0, promptsOn: true, kidMode: false, quiet: false, meeting: false, ...over };
}

describe('support links', () => {
  it('opens fixed URLs only; Sponsors stays off until the constant flips', () => {
    expect(supportLinkUrl('kofi')).toBe(KOFI_URL);
    expect(KOFI_URL).toBe('https://ko-fi.com/laxsociety');
    expect(GITHUB_SPONSORS_ENABLED).toBe(false);
    expect(supportLinkUrl('sponsors')).toBeNull();
    expect(supportLinkUrl('sponsors', true)).toBe('https://github.com/sponsors/LaxSociety');
    expect(supportLinkUrl('page')).toBe('https://agentskilldeck.github.io/perch/support/');
    expect(supportLinkUrl('star')).toMatch(/^https:\/\/github\.com\/AgentSkillDeck\/perch$/);
  });
  it('donation links are the ones behind the grown-up check', () => {
    expect(isDonationLink('kofi')).toBe(true);
    expect(isDonationLink('sponsors')).toBe(true);
    expect(isDonationLink('page')).toBe(true);
    expect(isDonationLink('star')).toBe(false);
    expect(isDonationLink('issues')).toBe(false);
  });
  it('actions name a link id only; the Den may use them', () => {
    expect(parseMenuAction({ type: 'supportLink', link: 'kofi' })).toEqual({ type: 'supportLink', link: 'kofi' });
    expect(parseMenuAction({ type: 'supportLink', link: 'https://evil.example' })).toBeNull();
    expect(parseMenuAction({ type: 'supportLink' })).toBeNull();
    expect(parseMenuAction({ type: 'supportCard', answer: 'notnow' })).toEqual({ type: 'supportCard', answer: 'notnow' });
    expect(parseMenuAction({ type: 'supportCard', answer: 'later' })).toBeNull();
    expect(parseMenuAction({ type: 'supportCopy', url: 'x' })).toEqual({ type: 'supportCopy' });
    for (const t of ['supportLink', 'supportCopy', 'supportCard']) expect(HOME_ACTION_TYPES as readonly string[]).toContain(t);
  });
  it('main opens a donation link only after the grown-up check in kid-safe mode', () => {
    const src = readFileSync(join(__dirname, '../src/main/support.ts'), 'utf8');
    expect(src).toMatch(/if \(isDonationLink\(link\) && d\.store\.get\(\)\.kidMode && !\(await d\.confirmGrownUp\(\)\)\) return;/);
  });
});

describe('milestones', () => {
  it('30 days together from the first launch, or 500 taps', () => {
    expect(reachedMilestones({ now: T0 + days(29.9), firstRunAt: T0, taps: 499 })).toEqual([]);
    expect(reachedMilestones({ now: T0 + days(30), firstRunAt: T0, taps: 0 })).toEqual(['days30']);
    expect(reachedMilestones({ now: T0 + days(1), firstRunAt: T0, taps: 500 })).toEqual(['taps500']);
    expect(reachedMilestones({ now: T0 + days(31), firstRunAt: T0, taps: 900 })).toEqual(['days30', 'taps500']);
    expect(reachedMilestones({ now: T0 + days(400), firstRunAt: null, taps: 0 })).toEqual([]);
  });
});

describe('the milestone card', () => {
  it('starts once a milestone is reached and nothing blocks it', () => {
    const next = stepSupportCard(defaultSupportCard(), ctx());
    expect(next).toEqual({ shown: ['days30'], lastShownAt: T0 + days(40), active: 'days30', dismissed: false });
    expect(visibleSupportCard(next, ctx())).toBe('days30');
  });
  it('returns the same object when nothing changes (no needless writes)', () => {
    const card = defaultSupportCard();
    expect(stepSupportCard(card, ctx({ now: T0 + days(10) }))).toBe(card);
    const on = stepSupportCard(card, ctx());
    expect(stepSupportCard(on, ctx({ now: T0 + days(41) }))).toBe(on);
  });
  it('never in the first 7 days, even after 500 taps', () => {
    const card = defaultSupportCard();
    expect(stepSupportCard(card, ctx({ now: T0 + days(6.9), taps: 5000 }))).toBe(card);
    expect(stepSupportCard(card, ctx({ now: T0 + days(7), taps: 5000 })).active).toBe('taps500');
  });
  it('never without a recorded first launch', () => {
    const card = defaultSupportCard();
    expect(stepSupportCard(card, ctx({ firstRunAt: null, taps: 5000 }))).toBe(card);
  });
  it('never in quiet hours, Quiet mode or a meeting; an active card hides there without being used up', () => {
    const card = defaultSupportCard();
    expect(stepSupportCard(card, ctx({ quiet: true }))).toBe(card);
    expect(stepSupportCard(card, ctx({ meeting: true }))).toBe(card);
    const on = stepSupportCard(card, ctx());
    expect(visibleSupportCard(on, ctx({ quiet: true }))).toBeNull();
    expect(visibleSupportCard(on, ctx({ meeting: true }))).toBeNull();
    expect(visibleSupportCard(on, ctx())).toBe('days30');
  });
  it('the setting turns every prompt off', () => {
    const card = defaultSupportCard();
    expect(cardBlock(card, ctx({ promptsOn: false }))).toBe('off');
    expect(stepSupportCard(card, ctx({ promptsOn: false }))).toBe(card);
    const on = stepSupportCard(card, ctx());
    expect(visibleSupportCard(on, ctx({ promptsOn: false }))).toBeNull();
  });
  it('never in kid-safe mode (one named rule)', () => {
    const card = defaultSupportCard();
    expect(cardBlock(card, ctx({ kidMode: true }))).toBe('kid');
    expect(stepSupportCard(card, ctx({ kidMode: true }))).toBe(card);
    expect(visibleSupportCard(stepSupportCard(card, ctx()), ctx({ kidMode: true }))).toBeNull();
  });
  it('"Not now" dismisses it for good', () => {
    const on = stepSupportCard(defaultSupportCard(), ctx());
    const off = answerSupportCard(on, 'notnow');
    expect(off.active).toBeNull();
    expect(off.dismissed).toBe(true);
    expect(cardBlock(off, ctx())).toBe('dismissed');
    // years later, with the other milestone reached, still nothing
    expect(stepSupportCard(off, ctx({ now: T0 + days(1000), taps: 10_000 }))).toBe(off);
  });
  it('"Say thanks" closes it; each milestone shows at most once', () => {
    const on = stepSupportCard(defaultSupportCard(), ctx());
    const done = answerSupportCard(on, 'thanks');
    expect(done).toEqual({ ...on, active: null });
    // the same milestone never returns
    expect(stepSupportCard(done, ctx({ now: T0 + days(400) }))).toBe(done);
  });
  it('one card, ever, by default: the other milestone never brings a second', () => {
    expect(MAX_CARDS).toBe(1);
    const done = answerSupportCard(stepSupportCard(defaultSupportCard(), ctx()), 'thanks');
    expect(stepSupportCard(done, ctx({ now: T0 + days(1000), taps: 100_000 }))).toBe(done);
  });
  it('with a higher cap: at most one card per 90 days', () => {
    const on = stepSupportCard(defaultSupportCard(), ctx(), 2);
    const done = answerSupportCard(on, 'thanks');
    const day40 = T0 + days(40);
    expect(cooldownLeftDays(done, day40 + days(1))).toBe(COOLDOWN_DAYS - 1);
    expect(stepSupportCard(done, ctx({ now: day40 + days(89), taps: 600 }), 2)).toBe(done);
    const second = stepSupportCard(done, ctx({ now: day40 + days(COOLDOWN_DAYS), taps: 600 }), 2);
    expect(second.active).toBe('taps500');
    expect(second.shown).toEqual(['days30', 'taps500']);
    // both milestones used: nothing more, ever
    const end = answerSupportCard(second, 'thanks');
    expect(stepSupportCard(end, ctx({ now: day40 + days(1000), taps: 100_000 }), 5)).toBe(end);
  });
  it('an unanswered card stops showing after two weeks and counts as shown', () => {
    const on = stepSupportCard(defaultSupportCard(), ctx());
    const later = ctx({ now: T0 + days(40 + CARD_SHOW_DAYS) });
    expect(visibleSupportCard(on, later)).toBeNull();
    const expired = stepSupportCard(on, later);
    expect(expired.active).toBeNull();
    expect(expired.shown).toEqual(['days30']);
    expect(expired.dismissed).toBe(false);
  });
  it('one milestone at a time, oldest kind first', () => {
    const on = stepSupportCard(defaultSupportCard(), ctx({ taps: 800 }));
    expect(on.active).toBe('days30');
    expect(on.shown).toEqual(['days30']);
  });
  it('copy names the pet, has no guilt and no amounts', () => {
    const c = supportCardCopy('taps500', 'Mochi');
    expect(c.title).toContain('Mochi');
    expect(supportCardCopy('days30', '  ').title).toContain('Your pet');
    for (const m of ['days30', 'taps500'] as const) {
      const t = `${supportCardCopy(m, 'Mochi').title} ${supportCardCopy(m, 'Mochi').body}`;
      expect(t).not.toMatch(/\$|€|£|please|need|only you|keep .* alive|disappoint|sad/i);
    }
  });
});

describe('card state in settings', () => {
  it('defaults are off-the-clock and empty', () => {
    const s = defaultSettings();
    expect(s.firstRunAt).toBeNull();
    expect(s.supportPrompts).toBe(true);
    expect(s.supportCard).toEqual(defaultSupportCard());
  });
  it('a file without the fields falls back to defaults (no version bump)', () => {
    const s = migrate({ version: 9, petId: 'dog' });
    expect(s.firstRunAt).toBeNull();
    expect(s.supportPrompts).toBe(true);
    expect(s.supportCard).toEqual(defaultSupportCard());
  });
  it('sanitises junk', () => {
    const s = sanitizeSettings({ firstRunAt: -5, supportPrompts: 'yes', supportCard: { shown: ['days30', 'days30', 'x'], lastShownAt: 'now', active: 'taps500', dismissed: 1 } });
    expect(s.firstRunAt).toBeNull();
    expect(s.supportPrompts).toBe(true);
    // active must be one of the shown milestones
    expect(s.supportCard).toEqual({ shown: ['days30'], lastShownAt: null, active: null, dismissed: false });
    expect(sanitizeSettings({ firstRunAt: T0 }).firstRunAt).toBe(T0);
    expect(sanitizeSettings({ supportCard: 'junk' }).supportCard).toEqual(defaultSupportCard());
    expect(sanitizeFirstRunAt(Number.NaN, 7)).toBe(7);
    const good: SupportCardState = { shown: ['days30'], lastShownAt: T0, active: 'days30', dismissed: false };
    expect(sanitizeSupportCard(good)).toEqual(good);
  });
  it('a page cannot reset the clock or the card; it may switch prompts off', () => {
    expect(IPC_READONLY_KEYS).toContain('firstRunAt');
    expect(IPC_READONLY_KEYS).toContain('supportCard');
    expect(pickIpcWritable({ firstRunAt: 1, supportCard: defaultSupportCard(), supportPrompts: false })).toEqual({ supportPrompts: false });
  });
  it('the tap tally file parses defensively', () => {
    expect(parseTapTally({ taps: 12.7 })).toBe(12);
    expect(parseTapTally({ taps: -1 })).toBe(0);
    expect(parseTapTally(null)).toBe(0);
    expect(parseTapTally({ taps: 1e12 })).toBe(1_000_000);
  });
});

describe('supporters list', () => {
  it('the shipped file is valid and starts empty-safe', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, '../resources/supporters.json'), 'utf8'));
    expect(Array.isArray(raw)).toBe(true);
    expect(parseSupporters(raw).length).toBe(raw.length);
    expect(SUPPORTERS_EMPTY).toBe('Be the first name here.');
  });
  it('names only: strings or { name }, trimmed, de-duplicated, capped', () => {
    expect(parseSupporters(['  Ada  ', { name: 'Grace', amount: 50 }, 'ada', '', 7, null, { nope: 1 }])).toEqual(['Ada', 'Grace']);
    expect(parseSupporters({ names: ['x'] })).toEqual([]);
    expect(cleanSupporterName('a‮b\u0000c\nd')).toBe('abc d');
    expect(cleanSupporterName('x'.repeat(100)).length).toBe(40);
    expect(parseSupporters(Array.from({ length: 3000 }, (_, i) => `n${i}`)).length).toBe(2000);
  });
});

describe('release notes footer', () => {
  const dir = join(__dirname, '../docs/release-notes');
  const FOOTER = 'Perch is free. If it made your days nicer: ☕ [ko-fi.com/laxsociety](https://ko-fi.com/laxsociety)';
  /** published before the footer existed; never edited */
  const PUBLISHED = new Set(['v0.1.0-beta.1.md', 'v0.1.0-beta.2.md', 'v0.1.0-beta.3.md', 'v0.1.0-beta.4.md', 'v0.1.0-beta.5.md', 'v0.1.0-beta.6.md', 'v0.1.0-beta.7.md']);
  it('the template ends with the one-line Ko-fi footer', () => {
    expect(readFileSync(join(dir, '_TEMPLATE.md'), 'utf8').trimEnd().endsWith(FOOTER)).toBe(true);
  });
  it('every new release note ends with it too', () => {
    for (const f of readdirSync(dir).filter((n) => /^v.*\.md$/.test(n) && !PUBLISHED.has(n))) {
      expect(readFileSync(join(dir, f), 'utf8').trimEnd().endsWith(FOOTER), f).toBe(true);
    }
  });
});
