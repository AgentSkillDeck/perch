/**
 * Feeding and treats. Pure: no Electron, no DOM, no timers.
 *
 * Per-species food data plus the feed router. Treats are affection, never a
 * hunger need: a treat nudges affection up and tiredness down. The fourth
 * treat inside half an hour tips the pet into a food coma (a 60 s nap) and it
 * politely declines anything else for ten minutes.
 */
import type { Needs } from './behaviour/vocab.js';

export type FoodKind = 'fav' | 'ok' | 'dislike';
export type RefuseStyle = 'push' | 'bury' | 'none';
export type EatAnim = 'chomp' | 'tongue' | 'absorb' | 'refuse';

export interface FoodDef {
  id: string;
  name: string;
  emoji: string;
  kind: FoodKind;
  /** how a disliked food is turned down (default 'none': just an offended look) */
  refuse?: RefuseStyle;
  /** a reaction trick to run after eating (dragon + chilli → 'firepuff') */
  after?: string;
  /** slime: the body takes on this colour for a while */
  tint?: string;
  /** colour used for the treat puck / crumbs in the overlay */
  color?: string;
}

const COOKIE: FoodDef = { id: 'cookie', name: 'cookie', emoji: '🍪', kind: 'ok', color: '#c98a4b' };

/** The dog family's food: a bone is the favourite, a carrot will do, broccoli gets buried. */
const DOG_FOOD: FoodDef[] = [
  { id: 'bone', name: 'bone', emoji: '🦴', kind: 'fav', color: '#efe6d6' },
  { id: 'carrot', name: 'carrot', emoji: '🥕', kind: 'ok', color: '#f28c28' },
  { id: 'broccoli', name: 'broccoli', emoji: '🥦', kind: 'dislike', refuse: 'bury', color: '#5aa04a' },
  COOKIE,
];

export const FOODS: Record<string, FoodDef[]> = {
  cat: [
    { id: 'fish', name: 'fish', emoji: '🐟', kind: 'fav', color: '#7fb3d5' },
    { id: 'milk', name: 'milk', emoji: '🥛', kind: 'ok', color: '#f4f1ea' },
    { id: 'kibble', name: 'dog kibble', emoji: '🦴', kind: 'dislike', refuse: 'push', color: '#e8dcc8' },
    COOKIE,
  ],
  dog: DOG_FOOD,
  retriever: DOG_FOOD,
  doodle: DOG_FOOD,
  dragon: [
    { id: 'gem', name: 'gem', emoji: '💎', kind: 'fav', color: '#7fd4ff' },
    { id: 'chilli', name: 'chilli', emoji: '🌶️', kind: 'ok', after: 'firepuff', color: '#e03a2f' },
    { id: 'ice', name: 'ice', emoji: '🧊', kind: 'dislike', refuse: 'none', color: '#bfe9ff' },
    COOKIE,
  ],
  duck: [
    { id: 'bread', name: 'bread', emoji: '🍞', kind: 'fav', color: '#e2b26b' },
    { id: 'blueberries', name: 'blueberries', emoji: '🫐', kind: 'ok', color: '#5b6bd6' },
    { id: 'lemon', name: 'lemon', emoji: '🍋', kind: 'dislike', refuse: 'none', color: '#f5d33f' },
    COOKIE,
  ],
  penguin: [
    { id: 'fish', name: 'fish', emoji: '🐟', kind: 'fav', color: '#7fb3d5' },
    { id: 'shrimp', name: 'shrimp', emoji: '🦐', kind: 'ok', color: '#f28b82' },
    { id: 'chilli', name: 'chilli', emoji: '🌶️', kind: 'dislike', refuse: 'none', color: '#e03a2f' },
    COOKIE,
  ],
  frog: [
    { id: 'fly', name: 'fly', emoji: '🪰', kind: 'fav', color: '#555a66' },
    { id: 'worm', name: 'worm', emoji: '🐛', kind: 'ok', color: '#c48bd1' },
    { id: 'lemon', name: 'lemon', emoji: '🍋', kind: 'dislike', refuse: 'none', color: '#f5d33f' },
    COOKIE,
  ],
  bunny: [
    { id: 'carrot', name: 'carrot', emoji: '🥕', kind: 'fav', color: '#f28c28' },
    { id: 'lettuce', name: 'lettuce', emoji: '🥬', kind: 'ok', color: '#8fd36b' },
    { id: 'onion', name: 'onion', emoji: '🧅', kind: 'dislike', refuse: 'push', color: '#d9b48f' },
    COOKIE,
  ],
  hamster: [
    { id: 'seed', name: 'sunflower seed', emoji: '🌻', kind: 'fav', color: '#e8c04a' },
    { id: 'broccoli', name: 'broccoli', emoji: '🥦', kind: 'ok', color: '#5aa04a' },
    { id: 'lemon', name: 'lemon', emoji: '🍋', kind: 'dislike', refuse: 'none', color: '#f5d33f' },
    COOKIE,
  ],
  // guinea pigs: three favourites (bell pepper first: favouriteFor takes the first), cheese refused (plant eaters, no dairy)
  guineapig: [
    { id: 'bellpepper', name: 'bell pepper', emoji: '🫑', kind: 'fav', color: '#e8443a' },
    { id: 'cucumber', name: 'cucumber', emoji: '🥒', kind: 'fav', color: '#6fbf4a' },
    { id: 'lettuce', name: 'lettuce', emoji: '🥬', kind: 'fav', color: '#8fd36b' },
    { id: 'cheese', name: 'cheese', emoji: '🧀', kind: 'dislike', refuse: 'push', color: '#f4c84a' },
    COOKIE,
  ],
  // kangaroo: sweet potato is the wildlife-park treat; bread is refused (bad for kangaroos' teeth and jaws)
  kangaroo: [
    { id: 'sweetpotato', name: 'sweet potato', emoji: '🍠', kind: 'fav', color: '#c8643b' },
    { id: 'carrot', name: 'carrot', emoji: '🥕', kind: 'ok', color: '#f28c28' },
    { id: 'bread', name: 'bread', emoji: '🍞', kind: 'dislike', refuse: 'push', color: '#e2b26b' },
    COOKIE,
  ],
  // lyrebird: earthworms are its everyday food (it rakes the leaf litter for them); a sour lemon is refused
  lyrebird: [
    { id: 'worm', name: 'worm', emoji: '🪱', kind: 'fav', color: '#c97b7b' },
    { id: 'beetle', name: 'beetle', emoji: '🪲', kind: 'ok', color: '#3f4a3a' },
    { id: 'lemon', name: 'lemon', emoji: '🍋', kind: 'dislike', refuse: 'push', color: '#f5d33f' },
    COOKIE,
  ],
  // cockatoo: seeds and nuts held in the left foot; avocado is poisonous to parrots, so it is refused (a food glyph only)
  cockatoo: [
    { id: 'sunflower', name: 'sunflower seeds', emoji: '🌻', kind: 'fav', color: '#e8b93a' },
    { id: 'nut', name: 'nut', emoji: '🥜', kind: 'ok', color: '#b98552' },
    { id: 'avocado', name: 'avocado', emoji: '🥑', kind: 'dislike', refuse: 'push', color: '#7fa34a' },
    COOKIE,
  ],
  slime: [
    { id: 'bubbletea', name: 'bubble tea', emoji: '🫧', kind: 'fav', tint: '#d9a7ff', color: '#d9a7ff' },
    { id: 'blueberries', name: 'blueberries', emoji: '🫐', kind: 'ok', tint: '#6f7fe6', color: '#5b6bd6' },
    { id: 'chilli', name: 'chilli', emoji: '🌶️', kind: 'ok', tint: '#ff6a5c', color: '#e03a2f' },
    { id: 'lemon', name: 'lemon', emoji: '🍋', kind: 'ok', tint: '#ffe66b', color: '#f5d33f' },
    { ...COOKIE, tint: '#d9a66b' },
  ],
};

/** Colour a slime turns when it absorbs a food that is not on its own list. */
const SLIME_DEFAULT_TINT = '#b7f0d8';

export function foodsFor(species: string): FoodDef[] {
  return FOODS[species] ?? [COOKIE];
}

export function favouriteFor(species: string): FoodDef {
  const list = foodsFor(species);
  return list.find((f) => f.kind === 'fav') ?? list[0];
}

/** The food with this id for the species, or undefined. */
export function foodFor(species: string, foodId: string): FoodDef | undefined {
  return foodsFor(species).find((f) => f.id === foodId);
}

/** First food with this id across every species (for captions and the slime, who eats anything). */
export function foodById(foodId: string): FoodDef | undefined {
  for (const list of Object.values(FOODS)) {
    const f = list.find((x) => x.id === foodId);
    if (f) return f;
  }
  return undefined;
}

/** Spoken/typed words that name a food → food id. Lower-case, apostrophes and punctuation removed. */
export const FOOD_WORDS: Record<string, string> = {
  fish: 'fish',
  fishy: 'fish',
  fishie: 'fish',
  tuna: 'fish',
  salmon: 'fish',
  sardine: 'fish',
  milk: 'milk',
  cream: 'milk',
  kibble: 'kibble',
  'dog kibble': 'kibble',
  'dog food': 'kibble',
  bone: 'bone',
  bones: 'bone',
  carrot: 'carrot',
  carrots: 'carrot',
  broccoli: 'broccoli',
  brocoli: 'broccoli',
  gem: 'gem',
  gems: 'gem',
  jewel: 'gem',
  diamond: 'gem',
  chilli: 'chilli',
  chili: 'chilli',
  chillies: 'chilli',
  pepper: 'chilli',
  ice: 'ice',
  'ice cube': 'ice',
  bread: 'bread',
  toast: 'bread',
  crumbs: 'bread',
  blueberries: 'blueberries',
  blueberry: 'blueberries',
  berries: 'blueberries',
  lemon: 'lemon',
  lemons: 'lemon',
  shrimp: 'shrimp',
  shrimps: 'shrimp',
  prawn: 'shrimp',
  prawns: 'shrimp',
  fly: 'fly',
  flies: 'fly',
  worm: 'worm',
  worms: 'worm',
  lettuce: 'lettuce',
  greens: 'lettuce',
  'bell pepper': 'bellpepper',
  'bell peppers': 'bellpepper',
  'sweet pepper': 'bellpepper',
  'sweet peppers': 'bellpepper',
  capsicum: 'bellpepper',
  capsicums: 'bellpepper',
  cucumber: 'cucumber',
  cucumbers: 'cucumber',
  cuke: 'cucumber',
  'sweet potato': 'sweetpotato',
  'sweet potatoes': 'sweetpotato',
  kumara: 'sweetpotato',
  yam: 'sweetpotato',
  cheese: 'cheese',
  cheddar: 'cheese',
  onion: 'onion',
  onions: 'onion',
  seed: 'seed',
  seeds: 'seed',
  'sunflower seed': 'seed',
  'sunflower seeds': 'seed',
  'bubble tea': 'bubbletea',
  boba: 'bubbletea',
  cookie: 'cookie',
  cookies: 'cookie',
  biscuit: 'cookie',
  biscuits: 'cookie',
};

/** Food emoji → food id (first species that lists it). */
export function foodIdForEmoji(emoji: string): string | undefined {
  const norm = emoji.replace(/️/g, '');
  for (const list of Object.values(FOODS)) {
    const f = list.find((x) => x.emoji.replace(/️/g, '') === norm);
    if (f) return f.id;
  }
  return undefined;
}

export function foodIdForWord(word: string): string | undefined {
  return FOOD_WORDS[word.trim().toLowerCase()];
}

/** Every food emoji across species, de-duplicated (for text scanning). */
export function allFoodEmoji(): string[] {
  const out: string[] = [];
  for (const list of Object.values(FOODS)) for (const f of list) if (!out.includes(f.emoji)) out.push(f.emoji);
  return out;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export interface FeedState {
  /** ms timestamps of treats actually eaten, newest last; older than the coma window are dropped */
  recentAt: number[];
  /** while now < comaUntil the pet is napping off its treats */
  comaUntil: number;
  /** while now < declineUntil every offer is politely declined */
  declineUntil: number;
}

export type FeedReaction = 'treatFav' | 'treatOk' | 'treatDislike' | 'foodComa' | 'declined';

export interface FeedOutcome {
  reaction: FeedReaction;
  eatAnim: EatAnim;
  /** how a refused food is turned down (push / bury); undefined = just an offended look */
  refuse?: 'push' | 'bury';
  hearts: boolean;
  needFx: Partial<Needs>;
  /** a reaction trick to run after eating (dragon chilli → 'firepuff') */
  after?: string;
  /** slime: body tint hex */
  tint?: string;
  /** line to say: foodComa level 1 = coma lines, level 2 = polite declines */
  line: { trigger: 'treatFav' | 'treatOk' | 'treatDislike' | 'foodComa'; level?: number };
  /** true when nothing was eaten because the pet is still full */
  declined?: boolean;
  /** the food that was offered (resolved; unknown ids fall back to the favourite) */
  food: FoodDef;
}

export const TREAT_NEED_FX: Partial<Needs> = { affection: 0.06, tiredness: -0.03 };
export const COMA_NEED_FX: Partial<Needs> = { affection: 0.06, tiredness: 0.2 };
/** treats inside this window count toward a coma */
export const COMA_WINDOW_MS = 30 * 60_000;
/** the n-th treat inside the window causes the coma */
export const COMA_TREATS = 4;
export const COMA_NAP_MS = 60_000;
export const DECLINE_MS = 10 * 60_000;

export function initialFeedState(): FeedState {
  return { recentAt: [], comaUntil: 0, declineUntil: 0 };
}

function eatAnimFor(species: string): Exclude<EatAnim, 'refuse'> {
  if (species === 'frog') return 'tongue';
  if (species === 'slime') return 'absorb';
  return 'chomp';
}

/** Resolve what this species makes of the offered food id. */
function resolveFood(species: string, foodId: string): FoodDef {
  const own = foodFor(species, foodId);
  if (own) return own;
  if (species === 'slime') {
    // absorbs anything: a food from another species' list is fine, tinted generically
    const other = foodById(foodId);
    if (other) return { ...other, kind: 'ok', refuse: undefined, after: undefined, tint: other.tint ?? SLIME_DEFAULT_TINT };
  }
  return favouriteFor(species);
}

/**
 * Route a feed. Never mutates `st`; returns the next state and the outcome.
 * Order: still declining → 'declined'; disliked → refused (does not count as eaten);
 * eaten → 4th within 30 min is a 'foodComa', otherwise treatFav / treatOk.
 */
export function routeFeed(st: FeedState, species: string, foodId: string, now: number): { state: FeedState; out: FeedOutcome } {
  const food = resolveFood(species, foodId);
  const recent = st.recentAt.filter((t) => now - t < COMA_WINDOW_MS && t <= now);

  if (st.declineUntil > now) {
    return {
      state: { ...st, recentAt: recent },
      out: {
        reaction: 'declined',
        eatAnim: 'refuse',
        hearts: false,
        needFx: {},
        line: { trigger: 'foodComa', level: 2 },
        declined: true,
        food,
      },
    };
  }

  if (food.kind === 'dislike') {
    const refuse = food.refuse && food.refuse !== 'none' ? food.refuse : undefined;
    return {
      state: { ...st, recentAt: recent },
      out: { reaction: 'treatDislike', eatAnim: 'refuse', refuse, hearts: false, needFx: {}, line: { trigger: 'treatDislike' }, food },
    };
  }

  const eaten = [...recent, now];
  if (eaten.length >= COMA_TREATS) {
    return {
      state: { recentAt: [], comaUntil: now + COMA_NAP_MS, declineUntil: now + DECLINE_MS },
      out: {
        reaction: 'foodComa',
        eatAnim: 'chomp',
        hearts: false,
        needFx: { ...COMA_NEED_FX },
        tint: food.tint,
        line: { trigger: 'foodComa', level: 1 },
        food,
      },
    };
  }

  const fav = food.kind === 'fav';
  const out: FeedOutcome = {
    reaction: fav ? 'treatFav' : 'treatOk',
    eatAnim: eatAnimFor(species),
    hearts: fav,
    needFx: { ...TREAT_NEED_FX },
    line: { trigger: fav ? 'treatFav' : 'treatOk' },
    food,
  };
  if (food.after) out.after = food.after;
  if (food.tint) out.tint = food.tint;
  return { state: { ...st, recentAt: eaten }, out };
}
