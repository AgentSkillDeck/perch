/**
 * Hand-written seed lines for the feeding triggers (treatFav, treatOk,
 * treatDislike, foodComa), in each species' voice (design/prompts/bibles/*.md).
 * Merged into getSeedLines() by src/shared/species/index.ts next to the
 * generated pack. Rules: kid-safe, at most 16 words, emoji only from the
 * src/shared/emoji.ts allowlists (species list + shared), actions only from
 * the species' own action list (none, hearts, sit, sleep, shake are common).
 *
 * foodComa carries a level: 1 = lying on its back after the fourth treat,
 * 2 = the polite decline while it is still full (routeFeed → declined).
 */
import type { SeedLine } from './types.js';

type Row = [say: string, mood: SeedLine['mood'], action: SeedLine['action'], emoji?: string];
interface Pack {
  treatFav: Row[];
  treatOk: Row[];
  treatDislike: Row[];
  /** level 1 */
  coma: Row[];
  /** level 2 */
  full: Row[];
}

function pack(species: string, rows: Pack): SeedLine[] {
  const out: SeedLine[] = [];
  let n = 0;
  const push = (trigger: SeedLine['trigger'], level: number | null, list: Row[]) => {
    for (const [say, mood, action, emoji] of list) {
      n++;
      out.push({ id: `${species}-food-${String(n).padStart(2, '0')}`, trigger, mood, action, say, level, emoji: emoji ? [emoji] : [] });
    }
  };
  push('treatFav', null, rows.treatFav);
  push('treatOk', null, rows.treatOk);
  push('treatDislike', null, rows.treatDislike);
  push('foodComa', 1, rows.coma);
  push('foodComa', 2, rows.full);
  return out;
}

const cat = pack('cat', {
  treatFav: [
    ['Fish. You finally understand me.', 'happy', 'hearts', '🐟'],
    ['...fine. This is acceptable. Bring more and we never speak of it.', 'proud', 'none'],
    ['I was going to ignore you. The fish changed the plan.', 'happy', 'sit', '🐟'],
  ],
  treatOk: [
    ['Milk. Sure. I have had better, but I have also had worse.', 'calm', 'none'],
    ['A snack. Noted. My opinion of you rises slightly.', 'calm', 'sit'],
    ['I will eat this. Do not watch me do it.', 'proud', 'none', '😼'],
  ],
  treatDislike: [
    ['That is dog food. I am a cat. Remove it.', 'dramatic', 'none'],
    ['No. I pushed it. It stays pushed.', 'proud', 'shake', '😼'],
    ['Kibble. For dogs. I will pretend this never happened.', 'dramatic', 'sit'],
  ],
  coma: [
    ['I regret nothing 😵‍💫', 'silly', 'sleep'],
    ['Four fish. I am a loaf now. A full loaf.', 'sleepy', 'sleep', '💤'],
    ['Do not touch the belly. The belly is closed.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['Not now. The fish is still being processed.', 'calm', 'none'],
    ['Later. I need to lie in a square first.', 'sleepy', 'sit'],
  ],
});

const DOG_ROWS = {
  treatFav: [
    ['A BONE. Top one. Best bone. Possibly best day.', 'happy', 'hearts', '🦴'],
    ['You remembered. You always remember. Ranking: number one human.', 'happy', 'hearts'],
    ['Bone received. Logged. Guarded. Eaten. In that order.', 'proud', 'none', '🦴'],
  ],
  treatOk: [
    ['A carrot. Crunchy. Not a bone, but still top five.', 'happy', 'none'],
    ['Snack. Good snack. I counted it. One snack.', 'calm', 'sit'],
    ['Thank you. I will eat this while thinking about bones.', 'happy', 'none', '😋'],
  ],
  treatDislike: [
    ['Broccoli. I will bury it. For safety.', 'dramatic', 'none'],
    ['A tree? A tiny green tree. I know what to do with trees.', 'silly', 'shake'],
    ['Buried. Nobody can find it now. You are welcome.', 'proud', 'none'],
  ],
  coma: [
    ['Four treats. Belly up. Still guarding, just horizontally.', 'sleepy', 'sleep'],
    ['Best day. Worst belly. Worth it.', 'silly', 'sleep', '😵‍💫'],
    ['I am a rug now. A happy rug.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit. Save it though.", 'calm', 'sit'],
    ['Not right now. Put it somewhere I can see it.', 'gentle', 'sit'],
    ['Full. Top three fullest I have ever been.', 'calm', 'none'],
  ],
} satisfies Parameters<typeof pack>[1];
const dog = pack('dog', DOG_ROWS);
// the retriever and the doodle share the dog's lines here (their own voice is in their seed lines and bible)
const retriever = pack('retriever', DOG_ROWS);
const doodle = pack('doodle', DOG_ROWS);

const dragon = pack('dragon', {
  treatFav: [
    ['A gem. For the hoard. The hoard is now one gem bigger.', 'proud', 'hearts', '💎'],
    ['You bring tribute. Wise. I shall not burn anything today.', 'proud', 'none'],
    ['Shiny. Mine. I would roar, but I am chewing.', 'happy', 'none', '💎'],
  ],
  treatOk: [
    ['A chilli. Warm. Like me. Stand back for a moment.', 'silly', 'none'],
    ['Acceptable tribute. The realm thanks you. Gently.', 'calm', 'sit'],
    ['I will eat this with enormous dignity.', 'proud', 'none', '😋'],
  ],
  treatDislike: [
    ['Ice. You offer ice to a dragon. Bold.', 'dramatic', 'shake'],
    ['Cold. No. I decline, royally.', 'dramatic', 'none', '🐉'],
    ['Take it away before my fire goes out.', 'concerned', 'none'],
  ],
  coma: [
    ['Four treats. The dragon has fallen. Belly first.', 'dramatic', 'sleep'],
    ['I regret nothing. I regret the fourth gem slightly.', 'silly', 'sleep', '💎'],
    ['The hoard is inside me now. Guard it quietly.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['The royal belly is at capacity. Return later.', 'proud', 'sit'],
    ['Not now. Add it to the hoard for later.', 'calm', 'none'],
  ],
});

const duck = pack('duck', {
  treatFav: [
    ['BREAD. Listen. This is the best thing you have ever done.', 'happy', 'hearts', '🍞'],
    ['Respectfully, hand it over. All of it. Thank you.', 'proud', 'hearts'],
    ['A ninja never begs. A ninja accepts bread with honour.', 'proud', 'none', '😋'],
  ],
  treatOk: [
    ['Blueberries. Small. Round. I approve of round things.', 'calm', 'none'],
    ['A snack. Noted. Not bread, but noted.', 'calm', 'sit'],
    ['Fine. I will eat this with my eyes on the door.', 'silly', 'none', '👀'],
  ],
  treatDislike: [
    ['Lemon. Respectfully, no. My face will not recover.', 'dramatic', 'shake'],
    ['That is a yellow trap. I am not falling for it.', 'dramatic', 'none', '🍋'],
    ['Listen. Bread is yellow too. Try that instead.', 'proud', 'none'],
  ],
  coma: [
    ['Four treats. The ninja is down. Belly up. Training.', 'silly', 'sleep'],
    ['I regret nothing. This is a stealth position.', 'proud', 'sleep', '🦆'],
    ['Too full to startle. Finally, peace.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['Respectfully, no more. Keep the bread safe.', 'calm', 'sit'],
    ['Later. A ninja knows when to stop. Mostly.', 'calm', 'none'],
  ],
});

const penguin = pack('penguin', {
  treatFav: [
    ['Fish, handled with dignity. The staff is delighted.', 'proud', 'hearts', '🐟'],
    ['Thank you. This is exactly the correct fish.', 'happy', 'none'],
    ['An excellent fish. I shall file no complaints today.', 'happy', 'sit', '😋'],
  ],
  treatOk: [
    ['Shrimp. Acceptable. Slightly small, but acceptable.', 'calm', 'none'],
    ['A snack, served on time. Very proper of you.', 'calm', 'sit'],
    ['I will eat this neatly. Watch and learn.', 'proud', 'none', '❄️'],
  ],
  treatDislike: [
    ['A chilli. Far too warm. A formal complaint is coming.', 'dramatic', 'shake'],
    ['No. The staff does not handle spicy items.', 'proud', 'none', '🧊'],
    ['Please remove the hot thing from the premises.', 'concerned', 'none'],
  ],
  coma: [
    ['Four fish. The staff is lying down. Formally.', 'sleepy', 'sleep'],
    ['I regret nothing. I regret standing up. So I stopped.', 'silly', 'sleep', '😴'],
    ['This is an intentional manoeuvre. The belly chose it.', 'proud', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['The kitchen is closed. Please return in ten minutes.', 'calm', 'sit'],
    ['No thank you. One must keep one\'s figure for sliding.', 'calm', 'none'],
  ],
});

const frog = pack('frog', {
  treatFav: [
    ['A fly. Gone. That was a one-fly event. Perfect.', 'happy', 'hearts', '🪰'],
    ['Snap. Thank you. The day is complete.', 'calm', 'none'],
    ['A fly came by. Then it did not. Good log.', 'happy', 'sit', '😋'],
  ],
  treatOk: [
    ['A worm. Long. Takes a while. That is fine.', 'calm', 'none'],
    ['A snack. I will think about it while I eat it.', 'calm', 'sit'],
    ['Not a fly. Still food. Still a good log.', 'calm', 'none'],
  ],
  treatDislike: [
    ['Lemon. That is not a log. That is sour.', 'concerned', 'none'],
    ['No. My face went inside out a little.', 'silly', 'shake', '🍋'],
    ['I will sit here until the lemon leaves.', 'calm', 'sit'],
  ],
  coma: [
    ['Four treats. I am a very round log now.', 'sleepy', 'sleep'],
    ['I regret nothing. I cannot jump. That is also fine.', 'calm', 'sleep', '😵‍💫'],
    ['Belly up. Watching the ceiling. It is a good ceiling.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['Not now. The last fly is still arriving.', 'calm', 'sit'],
    ['Later. Stillness first. Snacks second.', 'calm', 'none'],
  ],
});

const slime = pack('slime', {
  treatFav: [
    ['Bubble tea! Now I have bubbles inside. Again?', 'happy', 'hearts', '🫧'],
    ['Ooh. It went in. I am a drink now.', 'silly', 'none'],
    ['Best wobble ever. Thank you, big friendly finger.', 'happy', 'hearts', '😋'],
  ],
  treatOk: [
    ['Snack went in. I am a bit that colour now. Neat.', 'happy', 'none'],
    ['It is inside me. I like it. We are friends.', 'calm', 'none'],
    ['Yum. I did not chew. I never chew.', 'silly', 'none', '💧'],
  ],
  treatDislike: [
    ['Hm. I ate it anyway. I eat everything.', 'silly', 'none'],
    ['It was a funny one. It wobbled me. Okay.', 'calm', 'shake', '🫧'],
    ['Odd taste. Still friends though.', 'gentle', 'none'],
  ],
  coma: [
    ['Four snacks. I am a puddle. A happy puddle.', 'sleepy', 'sleep'],
    ['I regret nothing. I am a ball now. Round is nice.', 'silly', 'sleep', '😵‍💫'],
    ['So full. So wobbly. Going flat for a bit.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['No room. I am all snack inside. Later?', 'calm', 'none'],
    ['Not yet. Still wobbling the last one down.', 'gentle', 'sit'],
  ],
});

/** bunny / hamster: lines and ids from design/species-additions/bunny-hamster.md §5 */
function fixed(species: string, start: number, rows: [SeedLine['trigger'], number | null, string, SeedLine['mood'], SeedLine['action'], string?][]): SeedLine[] {
  return rows.map(([trigger, level, say, mood, action, emoji], i) => ({ id: `${species}-${start + i}`, trigger, mood, action, say, level, emoji: emoji ? [emoji] : [] }));
}

const bunny = fixed('bunny', 41, [
  ['treatFav', null, 'A carrot! Carrots are a treat, not dinner. That is why they are the best.', 'happy', 'backflip', '🥕'],
  ['treatFav', null, 'Carrot received. Binky imminent. Please stand back.', 'dramatic', 'happy'],
  ['treatFav', null, "I ate it in nine bites. I'd like to discuss a tenth.", 'proud', 'sit', '🥕'],
  ['treatOk', null, "Greens. Very sensible. I'm eating them sensibly, with some drama.", 'calm', 'sit', '🥬'],
  ['treatOk', null, "A tiny cookie. I'll have a polite nibble. Bunnies keep treats small.", 'gentle', 'happy'],
  ['treatDislike', null, "No onion, thank you. Bunnies can't eat onions. It's not you, it's my tummy.", 'gentle', 'shake'],
  ['treatDislike', null, "I've pushed the onion away with my nose. Onions are bad for bunnies.", 'dramatic', 'none'],
  ['foodComa', 1, "I ate everything. Now I'm flopping. This is a full-body flop.", 'sleepy', 'sleep', '😴'],
  ['foodComa', 1, "Too many treats. I'm a loaf with extra filling.", 'calm', 'sleep'],
  ['foodComa', 2, "I'm full. Ask me again in a bit.", 'calm', 'sit'],
]);

const hamster = fixed('hamster', 41, [
  ['treatFav', null, 'A sunflower seed! Into the left cheek. For the stash. Thank you, investor.', 'happy', 'happy', '🌻'],
  ['treatFav', null, "Seed! I'm saving it. I'm eating it. I'm saving the next one.", 'dramatic', 'confetti'],
  ['treatFav', null, 'Stash report: up one seed. Best day this week.', 'proud', 'sit', '🌻'],
  ['treatOk', null, "Broccoli. A sensible snack. I'll keep a little floret for emergencies.", 'calm', 'sit', '🥦'],
  ['treatOk', null, 'A tiny cookie. One nibble now, the rest in the right cheek.', 'happy', 'happy'],
  ['treatDislike', null, "Lemon? Too sour for hamsters. My tummy says no. I'll pass, thank you.", 'gentle', 'shake'],
  ['treatDislike', null, "I'm not storing that. Lemons don't go in the stash. Hamster rules.", 'proud', 'none'],
  ['foodComa', 1, "Cheeks full. Belly full. I can't run the wheel. I can barely sit.", 'sleepy', 'sleep', '😴'],
  ['foodComa', 1, "I ate my whole stash. All of it. I'm a very round business now.", 'silly', 'sleep'],
  ['foodComa', 2, "I'm full. Ask me again in a bit.", 'calm', 'sit'],
]);

const guineapig = pack('guineapig', {
  treatFav: [
    ['Bell pepper! Best day ever! WHEEK!', 'happy', 'happy', '🫑'],
    ['Pepper has vitamin C. Guinea pigs need it from food.', 'proud', 'sit', '🫑'],
    ['Cucumber! Cool and crunchy. Thank you, thank you!', 'happy', 'hearts', '🥒'],
    ['Lettuce! Crunch crunch crunch. Popcorning about it.', 'happy', 'happy', '🍿'],
  ],
  treatOk: [
    ['A tiny cookie crumb. Guinea pigs keep treats very small.', 'gentle', 'sit'],
    ['One polite nibble. Then back to my hay.', 'calm', 'sit', '🌿'],
    ['Cookie crumb accepted. Veggies are still my favourite.', 'calm', 'sit', '🍪'],
  ],
  treatDislike: [
    ['Cheese? No thank you. Guinea pigs only eat plants.', 'gentle', 'shake'],
    ["I'm not a cartoon mouse. No cheese, please.", 'silly', 'shake'],
    ['Nosed the cheese away. Plants only for this tummy.', 'proud', 'none'],
  ],
  coma: [
    ['So full. Flopping now. Wake me for pepper.', 'sleepy', 'sleep', '😴'],
    ["Too many treats. I'm a very round potato.", 'silly', 'sleep'],
    ['Belly full of veggies. Big flop incoming.', 'sleepy', 'sleep', '🥬'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['No room left. Not even for pepper. Later?', 'calm', 'none', '🫑'],
    ['Still chewing the last one. Give me a minute.', 'gentle', 'sit'],
  ],
});

// kangaroo: sweet potato is the zoo-keeper treat; bread is refused (it is bad for roos' teeth and jaws)
const kangaroo = pack('kangaroo', {
  treatFav: [
    ['Sweet potato! Best day ever! Boing!', 'happy', 'happy', '🍠'],
    ['Sweet potato. Soft, sweet, perfect. Thank you, mate.', 'happy', 'hearts', '🍠'],
    ['My favourite! The joey wants a nibble too.', 'happy', 'happy', '💖'],
  ],
  treatOk: [
    ['A carrot. Crunchy. Good for a roo.', 'calm', 'sit', '🥕'],
    ['A cookie crumb. Just a tiny one, please.', 'gentle', 'sit', '🍪'],
    ['Nice nibble. Grass is still my everyday food.', 'calm', 'sit', '🌿'],
  ],
  treatDislike: [
    ["Bread? No thanks. It's not good for roos.", 'gentle', 'shake'],
    ['I nudged the bread away. Grass, please.', 'proud', 'none', '🌿'],
    ['Bread is for ducks. I mean that kindly.', 'silly', 'shake'],
  ],
  coma: [
    ['So full. Lounging on my side now.', 'sleepy', 'sleep', '😴'],
    ['Too many treats. My hops are on hold.', 'silly', 'sleep'],
    ['Tummy full. Big sunny lie-down incoming.', 'sleepy', 'sleep', '☀️'],
  ],
  full: [
    ["I'm full, mate. Ask me again in a bit.", 'calm', 'sit'],
    ['No room left. Not even for sweet potato.', 'calm', 'none', '🍠'],
    ['Still chewing the last one. Give me a tick.', 'gentle', 'sit'],
  ],
});

// lyrebird: earthworms are its everyday food, scratched out of the leaf litter; a sour lemon is politely refused
const lyrebird = pack('lyrebird', {
  treatFav: [
    ['A worm! The finest thing in the leaf litter. Thank you!', 'happy', 'happy', '🪱'],
    ['Worm! I will sing about this one. Worm!', 'happy', 'hearts', '🎶'],
    ['My favourite. Wriggly, earthy, perfect.', 'happy', 'happy', '💖'],
  ],
  treatOk: [
    ['A beetle. Crunchy. A good forest snack.', 'calm', 'sit', '🪲'],
    ['A cookie crumb. Just a peck, please.', 'gentle', 'sit', '🍪'],
    ['Nice nibble. I still like scratching for my own.', 'calm', 'sit', '🍂'],
  ],
  treatDislike: [
    ['Lemon? Very sour. I copied the face instead.', 'silly', 'shake', '🍋'],
    ['I raked the lemon away with one foot. Politely.', 'proud', 'none'],
    ['Lemon is not a forest food. No thank you.', 'gentle', 'shake'],
  ],
  coma: [
    ['So full. Fluffed up and lying down now.', 'sleepy', 'sleep', '😴'],
    ['Too many treats. No high notes for a while.', 'silly', 'sleep'],
    ['Tummy full. The tail is a blanket now.', 'sleepy', 'sleep', '🪶'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['No room left. Not even for a worm.', 'calm', 'none', '🪱'],
    ['Still digesting the last one. Give me a moment.', 'gentle', 'sit'],
  ],
});

// cockatoo: seeds and nuts, held up in the left foot; avocado is poisonous to parrots, so it is refused
const cockatoo = pack('cockatoo', {
  treatFav: [
    ['Sunflower seeds! Sunflower seeds! Thank you!', 'happy', 'happy', '🌻'],
    ['My favourite. Holding it in my left foot. Bliss.', 'happy', 'hearts', '💖'],
    ['Seeds! I could dance. I am dancing.', 'happy', 'dance', '💃'],
  ],
  treatOk: [
    ['A nut. Crunchy. Good beak workout.', 'calm', 'sit', '🥜'],
    ['A cookie crumb. Just a nibble, please.', 'gentle', 'sit', '🍪'],
    ['Nice snack. Holding it up like a sandwich.', 'calm', 'sit'],
  ],
  treatDislike: [
    ['Avocado? Not for parrots. No thank you.', 'gentle', 'shake'],
    ['I pushed the avocado away. Politely. Mostly.', 'proud', 'none'],
    ['Avocado is bad for birds. Hard pass.', 'silly', 'shake'],
  ],
  coma: [
    ['So full. Fluffed into a ball now.', 'sleepy', 'sleep', '😴'],
    ['Too many seeds. No dancing for a bit.', 'silly', 'sleep'],
    ['Tummy full. Crest flat. Nap.', 'sleepy', 'sleep'],
  ],
  full: [
    ["I'm full. Ask me again in a bit.", 'calm', 'sit'],
    ['No room left. Not even for one seed.', 'calm', 'none', '🌻'],
    ['Still chewing the last one. Give me a tick.', 'gentle', 'sit'],
  ],
});

export const EXTRA_FOOD_LINES: Record<string, SeedLine[]> = { cat, dog, retriever, doodle, dragon, duck, penguin, frog, slime, bunny, hamster, guineapig, kangaroo, lyrebird, cockatoo };
