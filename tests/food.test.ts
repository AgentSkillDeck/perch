import { describe, expect, it } from 'vitest';
import { mulberry32 } from './helpers/rng.js';
import {
  COMA_NAP_MS,
  COMA_WINDOW_MS,
  DECLINE_MS,
  FOODS,
  favouriteFor,
  foodById,
  foodIdForEmoji,
  foodIdForWord,
  foodsFor,
  initialFeedState,
  routeFeed,
  TREAT_NEED_FX,
  type FeedState,
} from '../src/shared/food.js';
import { pickLine, seedToLine, wordCount, type Line, type Slots } from '../src/shared/lines.js';
import { EXTRA_FOOD_LINES } from '../src/shared/species/extra-food-lines.js';
import { getSeedLines, getSpecies, SPECIES_IDS } from '../src/shared/species/index.js';
import { filterOutput } from '../src/shared/safety.js';
import { emojiAllowlist } from '../src/shared/emoji.js';
import { ANIMS, isTrigger, MOODS, TRIGGERS } from '../src/shared/behaviour/vocab.js';
import { TRIGGER_DESC } from '../src/shared/brain-prompt.js';
import { getTrick, TRICKS } from '../src/shared/tricks/index.js';
import { treat } from '../src/shared/tricks/treat.js';
import type { BallSpec, TrickContext } from '../src/shared/tricks/types.js';
import { describeIntent, parseIntent } from '../src/shared/intents.js';

const T0 = 1_700_000_000_000;
const MIN = 60_000;
/** species with a food list (others get the cookie only and are tested for graceful fallback) */
const FOOD_SPECIES = SPECIES_IDS.filter((id) => id in FOODS);

function feedTimes(species: string, foodId: string, times: number[], st: FeedState = initialFeedState()) {
  const outs = [];
  for (const at of times) {
    const r = routeFeed(st, species, foodId, at);
    st = r.state;
    outs.push(r.out);
  }
  return { st, outs };
}

describe('food data', () => {
  it('every species has a favourite, an ok, a cookie, and only the slime has no dislikes', () => {
    expect(FOOD_SPECIES).toEqual(expect.arrayContaining(['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime']));
    for (const id of FOOD_SPECIES) {
      const list = foodsFor(id);
      expect(list.some((f) => f.kind === 'fav'), `${id} fav`).toBe(true);
      expect(list.some((f) => f.kind === 'ok'), `${id} ok`).toBe(true);
      expect(list.some((f) => f.id === 'cookie'), `${id} cookie`).toBe(true);
      expect(new Set(list.map((f) => f.id)).size).toBe(list.length);
      if (id === 'slime') {
        expect(list.some((f) => f.kind === 'dislike')).toBe(false);
        for (const f of list) expect(f.tint, `${f.id} tint`).toMatch(/^#[0-9a-f]{6}$/i);
      } else expect(list.some((f) => f.kind === 'dislike'), `${id} dislike`).toBe(true);
      // every food emoji validates against the species allowlist so lines can use it (bunny / hamster keep their dislike glyphs out on purpose)
      const allow = emojiAllowlist(id).map((e) => e.replace(/️/g, ''));
      for (const f of list) if (!(['bunny', 'hamster'].includes(id) && ['🧅', '🍋', '🍪'].includes(f.emoji)) && !(id === 'guineapig' && f.emoji === '🧀') && !(id === 'kangaroo' && f.emoji === '🍞')) expect(allow, `${id} ${f.emoji}`).toContain(f.emoji.replace(/\uFE0F/g, ''));
    }
    expect(favouriteFor('cat').id).toBe('fish');
    expect(favouriteFor('dog').id).toBe('bone');
    expect(favouriteFor('dragon').id).toBe('gem');
    expect(favouriteFor('duck').id).toBe('bread');
    expect(favouriteFor('penguin').id).toBe('fish');
    expect(favouriteFor('frog').id).toBe('fly');
    expect(favouriteFor('slime').id).toBe('bubbletea');
    expect(FOODS.cat.find((f) => f.id === 'kibble')?.refuse).toBe('push');
    expect(FOODS.dog.find((f) => f.id === 'broccoli')?.refuse).toBe('bury');
    expect(FOODS.dragon.find((f) => f.id === 'chilli')?.after).toBe('firepuff');
  });

  it('maps words and emoji to food ids', () => {
    expect(foodIdForWord('fish')).toBe('fish');
    expect(foodIdForWord('Bubble Tea')).toBe('bubbletea');
    expect(foodIdForWord('biscuit')).toBe('cookie');
    expect(foodIdForWord('pizza')).toBeUndefined();
    expect(foodIdForEmoji('🍪')).toBe('cookie');
    expect(foodIdForEmoji('🌶')).toBe('chilli');
    expect(foodIdForEmoji('🚀')).toBeUndefined();
    expect(foodById('gem')?.emoji).toBe('💎');
  });
});

describe('routeFeed', () => {
  it('fav / ok / dislike outcomes per species', () => {
    const expectKind = (species: string, foodId: string, reaction: string, eatAnim: string, refuse?: string) => {
      const { out } = routeFeed(initialFeedState(), species, foodId, T0);
      expect(out.reaction, `${species}/${foodId}`).toBe(reaction);
      expect(out.eatAnim, `${species}/${foodId} anim`).toBe(eatAnim);
      expect(out.refuse, `${species}/${foodId} refuse`).toBe(refuse);
      expect(out.line.trigger).toBe(reaction);
      expect(out.hearts).toBe(reaction === 'treatFav');
      expect(isTrigger(out.line.trigger)).toBe(true);
    };
    expectKind('cat', 'fish', 'treatFav', 'chomp');
    expectKind('cat', 'milk', 'treatOk', 'chomp');
    expectKind('cat', 'kibble', 'treatDislike', 'refuse', 'push');
    expectKind('dog', 'bone', 'treatFav', 'chomp');
    expectKind('dog', 'carrot', 'treatOk', 'chomp');
    expectKind('dog', 'broccoli', 'treatDislike', 'refuse', 'bury');
    expectKind('dragon', 'gem', 'treatFav', 'chomp');
    expectKind('dragon', 'chilli', 'treatOk', 'chomp');
    expectKind('dragon', 'ice', 'treatDislike', 'refuse', undefined);
    expectKind('duck', 'bread', 'treatFav', 'chomp');
    expectKind('duck', 'blueberries', 'treatOk', 'chomp');
    expectKind('duck', 'lemon', 'treatDislike', 'refuse', undefined);
    expectKind('penguin', 'fish', 'treatFav', 'chomp');
    expectKind('penguin', 'shrimp', 'treatOk', 'chomp');
    expectKind('penguin', 'chilli', 'treatDislike', 'refuse', undefined);
    expectKind('frog', 'fly', 'treatFav', 'tongue');
    expectKind('frog', 'worm', 'treatOk', 'tongue');
    expectKind('frog', 'lemon', 'treatDislike', 'refuse', undefined);
    expectKind('slime', 'bubbletea', 'treatFav', 'absorb');
    expectKind('slime', 'cookie', 'treatOk', 'absorb');
    expectKind('bunny', 'carrot', 'treatFav', 'chomp');
    expectKind('bunny', 'lettuce', 'treatOk', 'chomp');
    expectKind('bunny', 'onion', 'treatDislike', 'refuse', 'push');
    expectKind('hamster', 'seed', 'treatFav', 'chomp');
    expectKind('hamster', 'broccoli', 'treatOk', 'chomp');
    expectKind('hamster', 'lemon', 'treatDislike', 'refuse', undefined);
    for (const id of FOOD_SPECIES) expectKind(id, 'cookie', 'treatOk', id === 'frog' ? 'tongue' : id === 'slime' ? 'absorb' : 'chomp');
  });

  it('a species without a food list still gets a cookie', () => {
    expect(foodsFor('unicorn').map((f) => f.id)).toEqual(['cookie']);
    expect(favouriteFor('unicorn').id).toBe('cookie');
    const { out } = routeFeed(initialFeedState(), 'unicorn', 'fish', T0);
    expect(out.food.id).toBe('cookie');
    expect(out.reaction).toBe('treatOk');
    expect(out.eatAnim).toBe('chomp');
  });

  it('dragon chilli is followed by a fire sneeze; the slime tints and absorbs anything', () => {
    expect(routeFeed(initialFeedState(), 'dragon', 'chilli', T0).out.after).toBe('firepuff');
    expect(routeFeed(initialFeedState(), 'dragon', 'gem', T0).out.after).toBeUndefined();
    const tea = routeFeed(initialFeedState(), 'slime', 'bubbletea', T0).out;
    expect(tea.tint).toBe('#d9a7ff');
    expect(tea.eatAnim).toBe('absorb');
    // a food from another species' list is still eaten (ok) and tinted
    const bone = routeFeed(initialFeedState(), 'slime', 'bone', T0).out;
    expect(bone.reaction).toBe('treatOk');
    expect(bone.eatAnim).toBe('absorb');
    expect(bone.tint).toMatch(/^#/);
    expect(bone.food.id).toBe('bone');
    // the broccoli the dog buries is just a snack to the slime
    expect(routeFeed(initialFeedState(), 'slime', 'broccoli', T0).out.reaction).toBe('treatOk');
  });

  it('an unknown food id falls back to the favourite', () => {
    const { out } = routeFeed(initialFeedState(), 'cat', 'pizza', T0);
    expect(out.food.id).toBe('fish');
    expect(out.reaction).toBe('treatFav');
  });

  it('need deltas: treats raise affection and lower tiredness, never a hunger need', () => {
    const fav = routeFeed(initialFeedState(), 'dog', 'bone', T0).out;
    expect(fav.needFx).toEqual(TREAT_NEED_FX);
    expect(fav.needFx.affection).toBeCloseTo(0.06);
    expect(fav.needFx.tiredness).toBeCloseTo(-0.03);
    expect(Object.keys(fav.needFx)).not.toContain('hunger');
    const ok = routeFeed(initialFeedState(), 'dog', 'carrot', T0).out;
    expect(ok.needFx).toEqual(TREAT_NEED_FX);
    const no = routeFeed(initialFeedState(), 'dog', 'broccoli', T0).out;
    expect(no.needFx).toEqual({});
  });

  it('the 4th treat within 30 min is a food coma: chomp, nap 60 s, decline for 10 min', () => {
    const { st, outs } = feedTimes('cat', 'fish', [T0, T0 + 5 * MIN, T0 + 10 * MIN, T0 + 20 * MIN]);
    expect(outs.slice(0, 3).map((o) => o.reaction)).toEqual(['treatFav', 'treatFav', 'treatFav']);
    const coma = outs[3];
    expect(coma.reaction).toBe('foodComa');
    expect(coma.eatAnim).toBe('chomp');
    expect(coma.hearts).toBe(false);
    expect(coma.declined).toBeUndefined();
    expect(coma.line).toEqual({ trigger: 'foodComa', level: 1 });
    expect(st.comaUntil).toBe(T0 + 20 * MIN + COMA_NAP_MS);
    expect(st.declineUntil).toBe(T0 + 20 * MIN + DECLINE_MS);
    expect(st.recentAt).toEqual([]);
  });

  it('mixed fav/ok treats count toward the coma; refused food does not', () => {
    const times = [T0, T0 + MIN, T0 + 2 * MIN];
    let st = initialFeedState();
    st = routeFeed(st, 'dog', 'bone', times[0]).state;
    st = routeFeed(st, 'dog', 'carrot', times[1]).state;
    st = routeFeed(st, 'dog', 'broccoli', times[1] + 10_000).state; // refused
    st = routeFeed(st, 'dog', 'cookie', times[2]).state;
    expect(st.recentAt).toHaveLength(3);
    const fourth = routeFeed(st, 'dog', 'broccoli', T0 + 3 * MIN);
    expect(fourth.out.reaction).toBe('treatDislike'); // refusing never triggers the coma
    const real = routeFeed(st, 'dog', 'bone', T0 + 3 * MIN);
    expect(real.out.reaction).toBe('foodComa');
  });

  it('no coma when the 4th treat comes 31 min after the first', () => {
    const { st, outs } = feedTimes('cat', 'fish', [T0, T0 + 5 * MIN, T0 + 10 * MIN, T0 + 31 * MIN]);
    expect(outs[3].reaction).toBe('treatFav');
    expect(st.comaUntil).toBe(0);
    expect(st.recentAt).toEqual([T0 + 5 * MIN, T0 + 10 * MIN, T0 + 31 * MIN]); // the first one aged out
    expect(COMA_WINDOW_MS).toBe(30 * MIN);
  });

  it('while declining (10 min) nothing is eaten and the line is the polite level-2 foodComa', () => {
    const { st } = feedTimes('cat', 'fish', [T0, T0 + MIN, T0 + 2 * MIN, T0 + 3 * MIN]);
    const during = routeFeed(st, 'cat', 'fish', T0 + 3 * MIN + 5 * MIN);
    expect(during.out.reaction).toBe('declined');
    expect(during.out.declined).toBe(true);
    expect(during.out.eatAnim).toBe('refuse');
    expect(during.out.hearts).toBe(false);
    expect(during.out.needFx).toEqual({});
    expect(during.out.line).toEqual({ trigger: 'foodComa', level: 2 });
    expect(during.state.recentAt).toEqual([]);
    // even a disliked food is just declined
    expect(routeFeed(st, 'cat', 'kibble', T0 + 3 * MIN + 9 * MIN).out.reaction).toBe('declined');
    // exactly at the boundary it eats again
    const after = routeFeed(st, 'cat', 'fish', T0 + 3 * MIN + DECLINE_MS);
    expect(after.out.reaction).toBe('treatFav');
    expect(after.state.recentAt).toEqual([T0 + 3 * MIN + DECLINE_MS]);
  });

  it('never mutates the input state', () => {
    const st = initialFeedState();
    const frozen = Object.freeze({ ...st, recentAt: Object.freeze([...st.recentAt]) as unknown as number[] });
    const r = routeFeed(frozen as FeedState, 'duck', 'bread', T0);
    expect(r.state.recentAt).toEqual([T0]);
    expect(frozen.recentAt).toEqual([]);
  });
});

describe('vocab and prompts', () => {
  it('adds the feeding triggers before fallback and the anims', () => {
    for (const t of ['treatFav', 'treatOk', 'treatDislike', 'foodComa'] as const) {
      expect(TRIGGERS).toContain(t);
      expect(TRIGGERS.indexOf(t)).toBeLessThan(TRIGGERS.indexOf('fallback'));
      expect(TRIGGER_DESC[t]).toMatch(/\w+/);
    }
    for (const a of ['chomp', 'coma', 'absorb', 'refusePush', 'bury']) expect(ANIMS).toContain(a);
  });
});

describe('pickLine level filter', () => {
  const SLOTS: Slots = { name: 'Mochi', tap_count: 1, time_of_day: 'morning' };
  const line = (id: string, over: Partial<Line>): Line => ({ id, trigger: 'tap', mood: 'calm', action: 'none', say: id, source: 'seed', usedCount: 0, lastUsedAt: 0, ...over });

  it('applies to any trigger that asks for a level, and bonk still works', () => {
    const pool = [
      line('c1', { trigger: 'foodComa', level: 1, mood: 'sleepy' }),
      line('c2', { trigger: 'foodComa', level: 2, mood: 'calm' }),
      line('t1', { trigger: 'treatFav', mood: 'happy' }),
      line('b2', { trigger: 'bonk', level: 2, mood: 'dramatic' }),
    ];
    const rng = mulberry32(3);
    expect(pickLine(pool, { trigger: 'foodComa', level: 1, bodyMood: 'sleepy', kidMode: true }, [], SLOTS, rng)!.id).toBe('c1');
    expect(pickLine(pool, { trigger: 'foodComa', level: 2, bodyMood: 'sleepy', kidMode: true }, [], SLOTS, rng)!.id).toBe('c2');
    expect(pickLine(pool, { trigger: 'foodComa', level: 3, bodyMood: 'sleepy', kidMode: true }, [], SLOTS, rng)).toBeNull();
    // no level → either coma line
    expect(['c1', 'c2']).toContain(pickLine(pool, { trigger: 'foodComa', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!.id);
    // an unlevelled trigger is unaffected when no level is asked
    expect(pickLine(pool, { trigger: 'treatFav', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!.id).toBe('t1');
    expect(pickLine(pool, { trigger: 'bonk', level: 2, bodyMood: 'ruffled', kidMode: true }, [], SLOTS, rng)!.id).toBe('b2');
    expect(pickLine(pool, { trigger: 'bonk', level: 1, bodyMood: 'ruffled', kidMode: true }, [], SLOTS, rng)).toBeNull();
  });

  it('the shipped pools serve coma (1) and polite-decline (2) lines for every species', () => {
    for (const id of FOOD_SPECIES) {
      const pool = getSeedLines(id).map(seedToLine);
      const coma = pickLine(pool, { trigger: 'foodComa', level: 1, bodyMood: 'sleepy', kidMode: true }, [], SLOTS, mulberry32(1));
      const full = pickLine(pool, { trigger: 'foodComa', level: 2, bodyMood: 'content', kidMode: true }, [], SLOTS, mulberry32(1));
      expect(coma?.level, id).toBe(1);
      expect(full?.level, id).toBe(2);
      for (const t of ['treatFav', 'treatOk', 'treatDislike'] as const) {
        expect(pickLine(pool, { trigger: t, bodyMood: 'playful', kidMode: true }, [], SLOTS, mulberry32(1)), `${id} ${t}`).not.toBeNull();
      }
    }
  });
});

describe('seed lines', () => {
  it('every species has 3+ lines per feeding trigger, kid-safe, ≤16 words, allowlisted emoji, valid vocab', () => {
    for (const id of FOOD_SPECIES) {
      const sp = getSpecies(id)!;
      const lines = EXTRA_FOOD_LINES[id];
      expect(lines, id).toBeDefined();
      const allow = emojiAllowlist(id);
      const min = ['bunny', 'hamster'].includes(id) ? 1 : 3; // bunny / hamster lines are fixed by their species doc
      const count = (tr: string, lv?: number) => lines.filter((l) => l.trigger === tr && (lv === undefined || l.level === lv)).length;
      expect(count('treatFav'), `${id} treatFav`).toBeGreaterThanOrEqual(min);
      expect(count('treatOk'), `${id} treatOk`).toBeGreaterThanOrEqual(min);
      expect(count('treatDislike'), `${id} treatDislike`).toBeGreaterThanOrEqual(min);
      expect(count('foodComa', 1), `${id} coma`).toBeGreaterThanOrEqual(min);
      expect(count('foodComa', 2), `${id} full`).toBeGreaterThanOrEqual(min);
      const ids = new Set<string>();
      for (const l of lines) {
        expect(ids.has(l.id), `dup ${l.id}`).toBe(false);
        ids.add(l.id);
        expect(TRIGGERS).toContain(l.trigger);
        expect(MOODS).toContain(l.mood);
        expect(sp.actions, `${l.id}.action ${l.action}`).toContain(l.action);
        expect(wordCount(l.say), `${l.id} words`).toBeLessThanOrEqual(16);
        if (l.trigger === 'foodComa') expect([1, 2]).toContain(l.level);
        else expect(l.level).toBeNull();
        for (const e of l.emoji) expect(allow, `${l.id} emoji ${e}`).toContain(e);
        const f = filterOutput(l.say, { kidMode: true, species: id });
        expect(f.ok, `${l.id}: ${f.reason}`).toBe(true);
        expect(f.text, `${l.id} changed by the filter`).toBe(l.say);
      }
      // merged into the shipped pool, with ids unique across generated + agent + food lines
      const shipped = getSeedLines(id);
      expect(new Set(shipped.map((l) => l.id)).size, `${id} unique ids`).toBe(shipped.length);
      for (const l of lines) expect(shipped.find((s) => s.id === l.id)).toBeDefined();
    }
  });
});

describe('treat trick', () => {
  function ctx(over: Partial<TrickContext> = {}) {
    const balls: { b: BallSpec; onLand: (x: number) => void }[] = [];
    const calls: string[] = [];
    const c: TrickContext = {
      pet: { x: 400, y: 600, width: 64, height: 64, cx: 432, cy: 632, feetY: 664, facing: 1 },
      view: { width: 1440, height: 900 },
      scale: 1,
      quips: [],
      rng: mulberry32(1),
      spawn: () => calls.push('spawn'),
      sticker: () => calls.push('sticker'),
      ball: (b, onLand) => balls.push({ b, onLand }),
      bubble: () => calls.push('bubble'),
      petTransform: () => calls.push('petTransform'),
      shake: () => calls.push('shake'),
      after: () => calls.push('after'),
      fetchTarget: (x) => calls.push(`fetchTarget:${x}`),
      species: 'cat',
      mouth: { x: 450, y: 630 },
      sound: (id) => calls.push(`sound:${id}`),
      bubbleWrap: () => calls.push('bubbleWrap'),
      disco: () => calls.push('disco'),
      runTrick: () => calls.push('runTrick'),
      ...over,
    };
    return { c, balls, calls };
  }

  it('is registered, hidden, fetch-motion, and never offered in menus', () => {
    expect(getTrick('treat')).toBe(treat);
    expect(treat.hidden).toBe(true);
    expect(treat.motion).toBe('fetch');
    expect(TRICKS.map((t) => t.id)).not.toContain('treat');
  });

  it('drops a treat puck with the food emoji from above and reports the landing as the fetch target', () => {
    const { c, balls, calls } = ctx({ food: { id: 'bone', emoji: '🦴' }, species: 'dog' });
    treat.run(c);
    expect(balls).toHaveLength(1);
    const b = balls[0].b;
    expect(b.kind).toBe('treat');
    expect(b.emoji).toBe('🦴');
    expect(b.floorY).toBe(664);
    expect(b.y).toBeLessThan(c.pet.cy); // from above
    expect(b.vx).toBe(0);
    expect(b.x).toBeGreaterThan(c.pet.cx); // ahead of a right-facing pet
    balls[0].onLand(512);
    expect(calls).toContain('fetchTarget:512');
  });

  it('drops at dropX when given (clamped to the view), else just ahead of the pet', () => {
    const { c, balls } = ctx({ food: { id: 'fish', emoji: '🐟' }, dropX: 900 });
    treat.run(c);
    expect(balls[0].b.x).toBe(900);
    const far = ctx({ food: { id: 'fish', emoji: '🐟' }, dropX: 5000 });
    treat.run(far.c);
    expect(far.balls[0].b.x).toBeLessThanOrEqual(1440);
    const left = ctx({ pet: { x: 400, y: 600, width: 64, height: 64, cx: 432, cy: 632, feetY: 664, facing: -1 } });
    treat.run(left.c);
    expect(left.balls[0].b.x).toBeLessThan(432);
  });

  it('defaults to the species favourite when no food is given', () => {
    const { c, balls } = ctx({ species: 'duck' });
    treat.run(c);
    expect(balls[0].b.emoji).toBe('🍞');
    const frog = ctx({ species: 'frog' });
    treat.run(frog.c);
    expect(frog.balls[0].b.emoji).toBe('🪰');
  });
});

describe('feed intent captions', () => {
  it('describeIntent names the food or says treat time', () => {
    expect(describeIntent({ kind: 'feed' })).toBe('Treat time!');
    expect(describeIntent({ kind: 'feed', food: 'fish' })).toBe('🐟 Fish!');
    expect(describeIntent({ kind: 'feed', food: 'nope' })).toBe('Treat time!');
    expect(describeIntent(parseIntent('give him a bone'))).toBe('🦴 Bone!');
  });
});
