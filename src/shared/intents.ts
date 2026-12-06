/**
 * Local, zero-latency intent parser for voice / typed commands.
 *
 * Pure and dependency-free so it compiles under both the node and web
 * tsconfigs. Anything we cannot confidently map to a command falls back to
 * `{ kind: 'chat' }` so the AI brain can handle it.
 */

import { allFoodEmoji, foodById, foodIdForEmoji, FOOD_WORDS } from './food.js';

export type TrickId =
  | 'dance'
  | 'backflip'
  | 'spin'
  | 'hearts'
  | 'confetti'
  | 'zoomies'
  | 'fireworks'
  | 'fetch'
  | 'wave'
  | 'breathe'
  | 'bubblewrap'
  | 'party'
  | 'sitPretty';

export type PetId = 'cat' | 'slime' | 'dog' | 'retriever' | 'doodle' | 'dragon' | 'duck' | 'penguin' | 'frog';

export type Intent =
  | { kind: 'trick'; id: string }
  | { kind: 'sit' }
  | { kind: 'sleep' }
  | { kind: 'wake' }
  | { kind: 'come' }
  | { kind: 'go'; dir: 'left' | 'right' }
  | { kind: 'switchPet'; pet: string }
  | { kind: 'mute' }
  | { kind: 'unmute' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'size'; delta: 1 | -1 }
  /** feed a treat; `food` is a food id from src/shared/food.ts, undefined = the species favourite */
  | { kind: 'feed'; food?: string }
  | { kind: 'chat'; text: string };

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/** Leading words/phrases that carry no meaning ("hey buddy, can you ..."). */
const LEADING_FILLERS = [
  'hey there',
  'hey',
  'hi there',
  'hi',
  'hello',
  'yo',
  'ok',
  'okay',
  'alright',
  'so',
  'now',
  'um',
  'uh',
  'please',
  'pls',
  'can you',
  'could you',
  'would you',
  'will you',
  'can u',
  'could u',
  'i want you to',
  'i need you to',
  'go ahead and',
  'go and',
  'just',
  'quickly',
  // pet-ish vocatives
  'buddy',
  'bud',
  'pal',
  'pet',
  'little one',
  'little guy',
  'lil guy',
  'friend',
  'perch',
  'kitty',
  'puppy',
  'boy',
  'girl',
];

/** Trailing fluff ("dance please", "sit now", "spin for me buddy"). */
const TRAILING_FILLERS = ['please', 'pls', 'now', 'for me', 'buddy', 'bud', 'pal', 'pet', 'little one', 'thanks', 'thank you', 'ok', 'okay'];

function stripEdges(words: string[], fillers: readonly string[], fromStart: boolean): string[] {
  let changed = true;
  while (changed && words.length > 0) {
    changed = false;
    for (const f of fillers) {
      const parts = f.split(' ');
      if (parts.length >= words.length) continue; // never strip everything
      const slice = fromStart ? words.slice(0, parts.length) : words.slice(words.length - parts.length);
      if (slice.join(' ') === f) {
        words = fromStart ? words.slice(parts.length) : words.slice(0, words.length - parts.length);
        changed = true;
        break;
      }
    }
  }
  return words;
}

/** lowercase, drop punctuation, collapse whitespace. Apostrophes are removed ("don't" → "dont"). */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripFillers(norm: string): string {
  let words = norm.split(' ').filter(Boolean);
  words = stripEdges(words, LEADING_FILLERS, true);
  words = stripEdges(words, TRAILING_FILLERS, false);
  return words.join(' ');
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

const PET_ALIASES: Record<string, PetId> = {
  cat: 'cat',
  kitty: 'cat',
  kitten: 'cat',
  kitteh: 'cat',
  slime: 'slime',
  blob: 'slime',
  dog: 'dog',
  doggy: 'dog',
  doggo: 'dog',
  puppy: 'dog',
  pup: 'dog',
  corgi: 'dog',
  retriever: 'retriever',
  labrador: 'retriever',
  lab: 'retriever',
  golden: 'retriever',
  doodle: 'doodle',
  cavoodle: 'doodle',
  labradoodle: 'doodle',
  groodle: 'doodle',
  poodle: 'doodle',
  dragon: 'dragon',
  duck: 'duck',
  ducky: 'duck',
  duckling: 'duck',
  penguin: 'penguin',
  frog: 'frog',
  froggy: 'frog',
  toad: 'frog',
};

const PET_WORDS = Object.keys(PET_ALIASES).join('|');

/** Food words, longest first so "bubble tea" wins over "tea"-like prefixes. */
const FOOD_WORD_LIST = Object.keys(FOOD_WORDS).sort((a, b) => b.length - a.length);
const FOOD = `(${FOOD_WORD_LIST.join('|')})`;
const FOOD_EMOJI = allFoodEmoji();
/** who gets fed: "him", "the cat", "my dog", "yourself" */
const WHOM = `(?:(?:him|her|them|it|you|yourself|(?:the |my |our )?(?:${PET_WORDS})) )?`;
const SOME = '(?:a |an |some |the |one |another |a little |a bit of |this |your )?';

// Optional article / adjective between verb and species: "a", "the", "a cute little".
const ART = '(?:(?:a|an|the|into a|into the|to a|to the|a cute|a little|a cute little|a big|a tiny) )?';

/** Full-phrase rules. Each regex is anchored to the whole (filler-stripped) phrase. */
type Rule = { re: RegExp; make: (m: RegExpMatchArray) => Intent };

const r = (src: string, make: (m: RegExpMatchArray) => Intent): Rule => ({ re: new RegExp(`^(?:${src})$`), make }); // eslint-disable-line

const trick = (id: TrickId) => (): Intent => ({ kind: 'trick', id });
const feed = (m: RegExpMatchArray): Intent => {
  const word = m.slice(1).find((g) => g !== undefined);
  const food = word ? FOOD_WORDS[word] : undefined;
  return food ? { kind: 'feed', food } : { kind: 'feed' };
};
const simple = (kind: 'sit' | 'sleep' | 'wake' | 'come' | 'mute' | 'unmute' | 'pause' | 'resume') => (): Intent => ({ kind });

const DO_A = '(?:do|give me|show me|perform|try|lets see|let me see|lets do|lets have) (?:a|the|your|some|me a|me your|another|one more|us a)? ?(?:little |quick |cute |big |nice |tiny |silly )?';
const PLAY = '(?:lets |wanna |want to |can we )?';

const RULES: Rule[] = [
  // ----- resume / wake first so they win over "come"/"sleep" look-alikes -----
  r('come back|come back out|resume|unpause|un pause|unhide|un hide|unfreeze|show yourself|show yourself again|carry on|continue|keep going|you can move(?: again| now)?|youre free|back to normal|stop hiding|stop pausing|im back|i am back|reappear', simple('resume')),
  r('wake|wake up|wakey|wakey wakey|get up|rise and shine|rise|stop sleeping|stop napping|no more sleeping|time to get up|up and at em|good morning|morning', simple('wake')),

  // ----- tricks -----
  r(`${DO_A}dance|dance|dance around|dance a little|dance a bit|dance with me|dancing|dance time|dance party|bust a move|boogie|boogie down|show me your moves|shake it|shake your booty|get down`, trick('dance')),
  r(`${DO_A}(?:back ?flip|flip|somersault)|back ?flip|flip|flip over|flip out|flippy|somersault|${DO_A}(?:back ?flip|flip) for me`, trick('backflip')),
  r(`${DO_A}(?:spin|twirl|pirouette|360)|spin|spin around|spin round|spin in a circle|spin in circles|spin for me|turn around|turn round|twirl|twirl around|pirouette|do a 360|spin spin spin`, trick('spin')),
  r(`hearts|heart|${DO_A}hearts?|love me|show (?:me )?(?:some |the )?love|give me (?:some |a )?(?:love|hearts?)|send (?:me )?(?:some )?hearts|make (?:some )?hearts|i love you|love you|show me hearts|hearts please|blow me a kiss|kiss|kisses|give me a kiss|hug|hug me|give me a hug`, trick('hearts')),
  r(`confetti|${DO_A}confetti|throw (?:some |the )?confetti|make it rain confetti|confetti time|celebrate|lets celebrate|celebrate with me|pop the confetti|throw a parade|congratulations|congrats|hooray|yay`, trick('confetti')),
  r(`zoomies|the zoomies|${DO_A}zoomies|get the zoomies|do zoomies|run around|run around like crazy|go crazy|go nuts|go wild|run wild|run run run|zoom|zoom zoom|zoom around|zoomie time|run|run around the screen|go bananas|sprint`, trick('zoomies')),
  r(`fireworks|firework|${DO_A}fireworks?|set off (?:some |the )?fireworks|launch (?:some |the )?fireworks|make fireworks|light (?:some |the |up the )?fireworks|fireworks time|fireworks show|${DO_A}fireworks? show|light it up|boom`, trick('fireworks')),
  r(`fetch|${PLAY}play fetch|go fetch|play ball|${PLAY}play catch|${PLAY}play with the ball|fetch the ball|get the ball|throw the ball|wanna play fetch|catch|ball|ball time|here comes the ball`, trick('fetch')),
  r(`sit pretty|${DO_A}pose|pose|pose for me|pose for (?:a|the) (?:photo|picture|pic|camera)|strike a pose|say cheese|smile for the camera|photo time|picture time|hold still for (?:a|the) (?:photo|picture|pic)`, trick('sitPretty')),
  r(`wave|wave at me|wave to me|wave hello|wave hi|wave goodbye|wave bye|give me a wave|${DO_A}wave|say (?:hi|hello|hey|hiya|goodbye|bye)(?: to me| back)?|greet me|say hi to me|high five|wave your (?:hand|paw)`, trick('wave')),
  r(`breathe|breathe with me|breath with me|lets breathe|lets breathe together|breathing|breathing exercise|${DO_A}breathing exercise|breathing time|help me breathe|help me (?:to )?(?:relax|calm down|chill|unwind|de stress|destress)|calm me down|calm down with me|i need to calm down|i need to relax|take a breath|take a deep breath|take a deep breath with me|deep breath|deep breaths|deep breathing|box breathing|meditate|meditate with me|lets meditate|relax with me|relaxation|im stressed|i feel anxious|im anxious|im panicking`, trick('breathe')),
  r(`bubble ?wrap|bubbles|pop (?:some |the |a few |me some )?bubbles|pop (?:some |the )?bubble ?wrap|bubble ?wrap time|give me (?:some )?bubble ?wrap|lets pop (?:some )?bubbles|i want (?:to pop )?(?:some )?bubbles|popping bubbles|bubble time|pop pop|pop some bubble wrap|pop bubbles with me`, trick('bubblewrap')),
  r(`party|party time|party mode|lets party|its party time|time to party|throw a party|start the party|start a party|party hard|party on|party party|turn up|lets get this party started|get this party started|celebrate party|rave|dance party time`, trick('party')),

  // ----- feeding (with a named food first, so the food id is captured) -----
  r(
    `(?:feed|give|offer|hand|toss|throw|bring|get|fetch) ${WHOM}${SOME}${FOOD}(?: please| now| to eat)?` +
      `|(?:heres?|here is|have|take|try|eat|enjoy|want|wanna|would you like|do you want|do you like|how about|fancy|time for|i (?:got|brought|made|found) you) ${SOME}${FOOD}(?: for you| time| treat| snack)?` +
      `|${SOME}${FOOD}(?: for you| time| treat| snack)?` +
      `|(?:treat|snack|feed|feeding) ${SOME}${FOOD}`,
    feed,
  ),
  r(
    `feed ${WHOM}(?:a |some |your )?(?:treat|snack|treats|snacks|food|dinner|lunch|breakfast)?|feeding time|feed time` +
      `|(?:give|offer|hand|toss|throw|bring|get) ${WHOM}${SOME}(?:treat|treats|snack|snacks|food|something to eat|nibble|nibbles)` +
      `|(?:a |some )?(?:treat|treats|snack|snacks|nibbles)(?: time| for you| please)?|treat time|snack time|snackies|snacc|snacks?` +
      `|(?:do you |you )?(?:want|wanna|like) ${SOME}(?:treat|snack|food|something to eat|some food|bite)(?: to eat)?|hungry|are you hungry|you hungry|are you peckish` +
      `|(?:time to |lets |let us )?eat|eat up|eat something|eat this|dinner|dinner time|dinnertime|lunch|lunch time|lunchtime|breakfast|breakfast time|supper|nom|nom nom|nom noms|yum time|munch|munchies`,
    feed,
  ),

  // ----- posture / movement -----
  r('sit|sit down|sit sit|have a seat|take a seat|sit still|sit there|sit here|sit for me|sit tight|park it|stay|stay there|stay put|stay here|sit and stay', simple('sit')),
  r('sleep|go to sleep|go sleep|sleep now|go to bed|time for bed|bedtime|bed time|take a nap|have a nap|nap|nap time|naptime|lie down|lay down|get some sleep|get some rest|rest|have a rest|take a rest|snooze|night night|nighty night|goodnight|good night|sweet dreams|zzz|sleepy time|its late go to sleep|time to sleep', simple('sleep')),
  r('come|come here|come over|come over here|come on over|come to me|come closer|come up here|come down here|come to the (?:cursor|mouse|pointer)|over here|get over here|get here|here|here boy|here girl|here kitty|here kitty kitty|cmere|c mere|follow me|follow the (?:cursor|mouse|pointer)|follow my (?:cursor|mouse|pointer)|go to the (?:cursor|mouse|pointer)|walk to me|walk over|walk over here|walk to the (?:cursor|mouse|pointer)|to me', simple('come')),
  r('(?:go|move|walk|run|head|scoot|shuffle|step|slide|hop|jump|scooch|shift|wander|look|turn|scurry|get)(?: a bit| a little| on| over| back| off| away)? ?(?:to |over to |towards |toward |onto )?(?:the |my )?(left|right)(?: side| a bit| a little| hand side| of the screen| of my screen)?|(?:to |on |over to )?(?:the |my )?(left|right)(?: side| a bit| a little| hand side)?|(left|right) side|(left|right) a (?:bit|little)', (m) => ({
    kind: 'go',
    dir: (m[1] ?? m[2] ?? m[3] ?? m[4]) as 'left' | 'right',
  })),

  // ----- pet switching -----
  r(
    `(?:switch|change|swap|turn|transform|morph|shift|shapeshift|shape shift)(?: the| your| my)?(?: pet| form| shape| character| skin| species| animal)?(?: over)? (?:to|into)(?: being)? ${ART}(${PET_WORDS})(?: mode| form| pet| please| now)?` +
      `|(?:be|become|turn into|transform into|morph into|change into|shift into|change to|switch to|swap to|turn to|go|try being|try) ${ART}(${PET_WORDS})(?: mode| form| pet| please| now| instead| for a while| for a bit)?` +
      `|(?:i want|id like|i would like|give me|show me|lets see|lets have|lets try|can i have|can i see|make it|set it to|set pet to|use|load|select|pick|choose|bring (?:out|back)|summon) ${ART}(${PET_WORDS})(?: mode| form| pet| please| now| instead)?` +
      `|(${PET_WORDS})(?: mode| form| time| please| now)?` +
      `|(?:change|switch|swap|set) (?:the |your |my )?pet(?: to| into)? ${ART}(${PET_WORDS})`,
    (m) => ({ kind: 'switchPet', pet: PET_ALIASES[(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]) as string] }),
  ),

  // ----- audio -----
  r('mute|mute yourself|mute it|mute the sound|be quiet|quiet|quiet down|quiet please|quiet mode|quiet time|shut up|shush|shh+|hush|hush now|silence|silent|silent mode|be silent|be quiet please|stop talking|no talking|no more talking|not now|zip it|pipe down|keep it down|turn (?:off|down) (?:the |your )?(?:sound|audio|voice|volume|noise)|turn (?:the |your )?(?:sound|audio|voice|volume) (?:off|down)|sound off|voice off|audio off|turn your voice off|no sound|no noise|i need silence|shut your (?:mouth|beak|trap)|enough|thats enough', simple('mute')),
  r('unmute|un mute|unmute yourself|you can talk|you can talk now|you can talk again|you may talk|you may speak|you can speak|you can speak now|you can speak again|talk again|speak again|speak up|talk to me again|turn (?:on|up) (?:the |your )?(?:sound|audio|voice|volume)|turn (?:the |your )?(?:sound|audio|voice|volume) (?:back )?(?:on|up)|turn your voice on|turn the sound back on|sound on|voice on|audio on|i want to hear you|let me hear you|make (?:some )?noise|make a sound|say something|talk|speak|you can make noise|give me a sound|sound back on', simple('unmute')),

  // ----- presence -----
  r('hide|hide yourself|go hide|hide away|hide for a bit|hide for now|pause|pause yourself|paused|freeze|hold still|stay still|stand still|stop moving|dont move|do not move|go away|go away for a bit|go away for now|go away please|disappear|vanish|poof|leave|leave me alone|leave me be|take a break|take five|take a breather|shoo|scram|get lost|beat it|buzz off|off you go|step out|out of the way|get out of the way|move out of the way|give me some space|give me a minute|give me a moment|give me a sec|back off|stop|halt|hold on|hold up|wait|wait there|wait a sec|one sec|not now go away|im busy|im working|i need to focus|let me work|let me focus|focus time|do not disturb|dont disturb me', simple('pause')),

  // ----- size -----
  r('bigger|big|get bigger|get big|be bigger|be big|go bigger|go big|grow|grow up|grow bigger|grow big|grow a bit|make yourself bigger|make yourself big|size up|scale up|embiggen|larger|get larger|be larger|huge|get huge|be huge|giant|be giant|go giant|zoom in|enlarge|enlarge yourself|super size|supersize|upsize|a bit bigger|a little bigger|increase size|increase your size|make it bigger|bigger please|more big', () => ({ kind: 'size', delta: 1 })),
  r('smaller|small|get smaller|get small|be smaller|be small|go smaller|go small|shrink|shrink down|shrink a bit|shrink yourself|make yourself smaller|make yourself small|size down|scale down|littler|little|get little|be little|tiny|get tiny|be tiny|go tiny|teeny|zoom out|reduce size|reduce your size|downsize|minimize|minimise|a bit smaller|a little smaller|decrease size|make it smaller|smaller please|less big|mini|go mini', () => ({ kind: 'size', delta: -1 })),
];

/**
 * Loose keyword fallback for very short utterances that didn't full-match
 * (e.g. "dance dance", "um spin please now"). Only used when the phrase is
 * short and contains no negation.
 */
const KEYWORDS: [RegExp, () => Intent][] = [
  [/\b(?:dance|dancing|boogie)\b/, trick('dance')],
  [/\b(?:back ?flip|flip|somersault)\b/, trick('backflip')],
  [/\b(?:spin|twirl|pirouette)\b/, trick('spin')],
  [/\bhearts?\b/, trick('hearts')],
  [/\bconfetti\b/, trick('confetti')],
  [/\bzoomies?\b/, trick('zoomies')],
  [/\bfireworks?\b/, trick('fireworks')],
  [/\bfetch\b/, trick('fetch')],
  [/\b(?:wave|say hi|say hello)\b/, trick('wave')],
  [/\b(?:breathe|breathing|breath|meditate|calm me)\b/, trick('breathe')],
  [/\bbubble ?wrap\b|\bbubbles\b/, trick('bubblewrap')],
  [/\bparty\b/, trick('party')],
  [/\b(?:feed|treat|treats|snack|snacks|snackies|hungry|nom)\b/, () => ({ kind: 'feed' })],
  [/\bsit\b/, simple('sit')],
  [/\b(?:sleep|nap|bedtime|snooze)\b/, simple('sleep')],
  [/\b(?:wake|get up)\b/, simple('wake')],
  // bare "over here" only as the whole message: "I'm over here" in chat must not move the pet across screens
  [/\b(?:come here|come over here|come to me)\b|^\s*over here\W*$/, simple('come')],
  [/\b(?:go|move|walk) (?:to the )?left\b/, () => ({ kind: 'go', dir: 'left' })],
  [/\b(?:go|move|walk) (?:to the )?right\b/, () => ({ kind: 'go', dir: 'right' })],
  [/\b(?:unmute)\b/, simple('unmute')],
  [/\b(?:mute|shut up|be quiet|hush|shh+)\b/, simple('mute')],
  [/\b(?:unpause|resume|come back)\b/, simple('resume')],
  [/\b(?:pause|hide|go away)\b/, simple('pause')],
  [/\b(?:bigger|grow|enlarge)\b/, () => ({ kind: 'size', delta: 1 })],
  [/\b(?:smaller|shrink)\b/, () => ({ kind: 'size', delta: -1 })],
];

const NEGATION = /^(?:dont|do not|never|no|not|quit|stop|please dont|please stop|no more|without|cant|cannot|wont|i dont want|i dont wanna|dont you)\b/;
const EMBEDDED_NEGATION = /\b(?:dont|do not|never|not|stop|quit)\b/;
/** Past-tense / narrative markers: "I danced all night", "you were spinning". */
const NARRATIVE = /\b(?:danced|flipped|spun|slept|napped|waved|fetched|partied|shrank|grew|yesterday|last night|all night|earlier|ago|i was|you were|we were|i have|ive|i had|i used to|remember when)\b/;

const MAX_COMMAND_WORDS = 8;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function parseIntent(text: string): Intent {
  const original = text.trim();
  const chat = (): Intent => ({ kind: 'chat', text: original });
  if (!original) return chat();

  // a food emoji anywhere ("🍪", "here 🐟", "want a 🦴?") is an offer, unless the sentence is narrative / negated
  const foodEmoji = FOOD_EMOJI.find((e) => original.includes(e.replace(/\uFE0F/g, '')) || original.includes(e));
  const emojiFood = foodEmoji ? foodIdForEmoji(foodEmoji) : undefined;

  const norm = normalise(original);
  if (!norm && emojiFood) return { kind: 'feed', food: emojiFood };
  if (!norm) return chat();
  const phrase = stripFillers(norm);
  if (!phrase && emojiFood) return { kind: 'feed', food: emojiFood };
  if (!phrase) return chat();
  const words = phrase.split(' ');

  // Narrative sentences are never commands.
  if (NARRATIVE.test(phrase)) return chat();

  // A short, un-negated phrase with a food emoji is an offer ("here 🐟", "want a 🦴?").
  if (emojiFood && words.length <= 5 && !NEGATION.test(phrase) && !EMBEDDED_NEGATION.test(phrase)) return { kind: 'feed', food: emojiFood };

  // Exact phrase table (handles "stop sleeping" → wake etc. before negation).
  for (const rule of RULES) {
    const m = phrase.match(rule.re);
    if (m) return rule.make(m);
  }

  // Negated or prohibitive requests go to the brain.
  if (NEGATION.test(phrase) || EMBEDDED_NEGATION.test(phrase)) return chat();

  // Long sentences without an exact imperative pattern are conversation.
  if (words.length > MAX_COMMAND_WORDS) return chat();

  // Short, un-negated, but didn't full-match: keyword fallback.
  if (words.length <= 5) {
    for (const [re, make] of KEYWORDS) {
      if (re.test(phrase)) return make();
    }
  }

  return chat();
}

const TRICK_CAPTIONS: Record<string, string> = {
  dance: 'Dance!',
  backflip: 'Backflip!',
  spin: 'Spin!',
  hearts: 'Hearts!',
  confetti: 'Confetti!',
  zoomies: 'Zoomies!',
  fireworks: 'Fireworks!',
  fetch: 'Fetch!',
  wave: 'Hi!',
  breathe: 'Breathe with me',
  bubblewrap: 'Bubble wrap!',
  party: 'Party time!',
  sitPretty: 'Say cheese!',
};

export function describeIntent(i: Intent): string {
  switch (i.kind) {
    case 'trick':
      return TRICK_CAPTIONS[i.id] ?? `${i.id.charAt(0).toUpperCase()}${i.id.slice(1)}!`;
    case 'sit':
      return 'Sitting';
    case 'sleep':
      return 'Zzz...';
    case 'wake':
      return 'Waking up';
    case 'come':
      return 'Coming!';
    case 'go':
      return i.dir === 'left' ? 'Going left' : 'Going right';
    case 'switchPet':
      return `Switching to ${i.pet}`;
    case 'mute':
      return 'Muted';
    case 'unmute':
      return 'Unmuted';
    case 'pause':
      return 'Hiding';
    case 'resume':
      return "I'm back";
    case 'size':
      return i.delta > 0 ? 'Bigger!' : 'Smaller!';
    case 'feed': {
      const f = i.food ? foodById(i.food) : undefined;
      if (!f) return 'Treat time!';
      return `${f.emoji} ${f.name.charAt(0).toUpperCase()}${f.name.slice(1)}!`;
    }
    case 'chat':
      return 'Thinking...';
  }
}
