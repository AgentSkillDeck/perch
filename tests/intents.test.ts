import { describe, expect, it } from 'vitest';
import { describeIntent, parseIntent, type Intent } from '../src/shared/intents.js';

const trick = (id: string): Intent => ({ kind: 'trick', id });

/** [utterance, expected intent] */
const CASES: [string, Intent][] = [
  // dance
  ['dance', trick('dance')],
  ['Dance for me!', trick('dance')],
  ['do a little dance', trick('dance')],
  ['hey buddy, can you dance?', trick('dance')],
  ['okay please dance now', trick('dance')],
  ['bust a move', trick('dance')],
  // backflip
  ['do a backflip', trick('backflip')],
  ['flip', trick('backflip')],
  ['back flip!', trick('backflip')],
  ['could you do a flip for me', trick('backflip')],
  // spin
  ['spin around', trick('spin')],
  ['turn around', trick('spin')],
  ['spin', trick('spin')],
  ['twirl', trick('spin')],
  ['do a spin', trick('spin')],
  // hearts
  ['hearts', trick('hearts')],
  ['love me', trick('hearts')],
  ['show me some love', trick('hearts')],
  ['give me hearts please', trick('hearts')],
  // confetti
  ['confetti', trick('confetti')],
  ['throw some confetti', trick('confetti')],
  ['celebrate!', trick('confetti')],
  // zoomies
  ['zoomies', trick('zoomies')],
  ['run around', trick('zoomies')],
  ['go crazy', trick('zoomies')],
  // fireworks
  ['fireworks', trick('fireworks')],
  ['set off some fireworks', trick('fireworks')],
  ['show me fireworks', trick('fireworks')],
  // fetch
  ['fetch', trick('fetch')],
  ['play fetch', trick('fetch')],
  ["let's play fetch", trick('fetch')],
  ['go fetch', trick('fetch')],
  // wave
  ['wave', trick('wave')],
  ['say hi', trick('wave')],
  ['wave at me', trick('wave')],
  ['say hello', trick('wave')],
  // breathe
  ['breathe with me', trick('breathe')],
  ['breathing exercise', trick('breathe')],
  ['help me breathe', trick('breathe')],
  ['calm me down', trick('breathe')],
  ['take a deep breath with me', trick('breathe')],
  // bubble wrap
  ['bubble wrap', trick('bubblewrap')],
  ['pop some bubbles', trick('bubblewrap')],
  ['bubblewrap', trick('bubblewrap')],
  // party
  ['party time', trick('party')],
  ['party', trick('party')],
  ["let's party", trick('party')],
  ["it's party time!", trick('party')],
  // feed (src/shared/food.ts): a food word or emoji resolves to a food id, otherwise the species favourite
  ['feed', { kind: 'feed' }],
  ['treat', { kind: 'feed' }],
  ['snack', { kind: 'feed' }],
  ['snack time', { kind: 'feed' }],
  ['feed the cat', { kind: 'feed' }],
  ['feed him', { kind: 'feed' }],
  ['are you hungry?', { kind: 'feed' }],
  ['give him a treat', { kind: 'feed' }],
  ['give him a fish', { kind: 'feed', food: 'fish' }],
  ['give her some bread', { kind: 'feed', food: 'bread' }],
  ["here's a cookie", { kind: 'feed', food: 'cookie' }],
  ['want a bone?', { kind: 'feed', food: 'bone' }],
  ['feed the dog a carrot', { kind: 'feed', food: 'carrot' }],
  ['hey buddy, want some broccoli?', { kind: 'feed', food: 'broccoli' }],
  ['toss him a shrimp please', { kind: 'feed', food: 'shrimp' }],
  ['have a gem', { kind: 'feed', food: 'gem' }],
  ['bubble tea', { kind: 'feed', food: 'bubbletea' }],
  ['🍪', { kind: 'feed', food: 'cookie' }],
  ['here 🐟', { kind: 'feed', food: 'fish' }],
  ['want a 🥕?', { kind: 'feed', food: 'carrot' }],
  // sit
  ['sit', { kind: 'sit' }],
  ['sit down', { kind: 'sit' }],
  ['please sit down', { kind: 'sit' }],
  ['have a seat', { kind: 'sit' }],
  // sleep
  ['go to sleep', { kind: 'sleep' }],
  ['take a nap', { kind: 'sleep' }],
  ['sleep', { kind: 'sleep' }],
  ['bedtime', { kind: 'sleep' }],
  ['good night', { kind: 'sleep' }],
  // wake
  ['wake up', { kind: 'wake' }],
  ['get up', { kind: 'wake' }],
  ['wake', { kind: 'wake' }],
  ['rise and shine', { kind: 'wake' }],
  ['stop sleeping', { kind: 'wake' }],
  // come
  ['come here', { kind: 'come' }],
  ['come to me', { kind: 'come' }],
  ['over here', { kind: 'come' }],
  ['hey, come here buddy', { kind: 'come' }],
  ['follow the cursor', { kind: 'come' }],
  // go
  ['go left', { kind: 'go', dir: 'left' }],
  ['move to the right', { kind: 'go', dir: 'right' }],
  ['walk right', { kind: 'go', dir: 'right' }],
  ['go to the left', { kind: 'go', dir: 'left' }],
  ['scoot over to the left a bit', { kind: 'go', dir: 'left' }],
  ['left', { kind: 'go', dir: 'left' }],
  // switchPet
  ['switch to the dragon', { kind: 'switchPet', pet: 'dragon' }],
  ['be a dog', { kind: 'switchPet', pet: 'dog' }],
  ['become a cat', { kind: 'switchPet', pet: 'cat' }],
  ['turn into a frog', { kind: 'switchPet', pet: 'frog' }],
  ['change pet to penguin', { kind: 'switchPet', pet: 'penguin' }],
  ['switch to duck', { kind: 'switchPet', pet: 'duck' }],
  ['be a slime', { kind: 'switchPet', pet: 'slime' }],
  ['can you be a kitty?', { kind: 'switchPet', pet: 'cat' }],
  ['turn into a puppy', { kind: 'switchPet', pet: 'dog' }],
  ['dragon mode', { kind: 'switchPet', pet: 'dragon' }],
  ['change the pet to a frog', { kind: 'switchPet', pet: 'frog' }],
  // mute / unmute
  ['be quiet', { kind: 'mute' }],
  ['shut up', { kind: 'mute' }],
  ['mute', { kind: 'mute' }],
  ['quiet', { kind: 'mute' }],
  ['shhh', { kind: 'mute' }],
  ['stop talking', { kind: 'mute' }],
  ['unmute', { kind: 'unmute' }],
  ['you can talk', { kind: 'unmute' }],
  ['you can talk now', { kind: 'unmute' }],
  ['turn the sound on', { kind: 'unmute' }],
  // pause / resume
  ['hide', { kind: 'pause' }],
  ['pause', { kind: 'pause' }],
  ['go away', { kind: 'pause' }],
  ['leave me alone', { kind: 'pause' }],
  ['come back', { kind: 'resume' }],
  ['resume', { kind: 'resume' }],
  ['unpause', { kind: 'resume' }],
  ['show yourself', { kind: 'resume' }],
  // size
  ['bigger', { kind: 'size', delta: 1 }],
  ['grow', { kind: 'size', delta: 1 }],
  ['get bigger', { kind: 'size', delta: 1 }],
  ['make yourself bigger', { kind: 'size', delta: 1 }],
  ['smaller', { kind: 'size', delta: -1 }],
  ['shrink', { kind: 'size', delta: -1 }],
  ['get a bit smaller', { kind: 'size', delta: -1 }],
  ['be tiny', { kind: 'size', delta: -1 }],
];

const CHAT_FALLBACKS: string[] = [
  "don't dance",
  'stop dancing',
  'no dancing',
  'I danced all night',
  'please do not spin',
  'never flip again',
  'what is the capital of France?',
  'I was thinking about taking a nap later this afternoon maybe',
  'tell me a joke about cats',
  'why do dogs like to fetch things so much anyway',
  'did you sleep well last night?',
  'I love fireworks on new years eve, they are so pretty',
  'how are you doing today',
  "don't feed him",
  'I had a cookie yesterday',
  'stop giving him treats',
  'why do cats like fish so much anyway',
  'no',
  '',
  '   ',
];

describe('parseIntent', () => {
  it('covers at least 60 phrasings', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(60);
  });

  for (const [text, expected] of CASES) {
    it(`"${text}" → ${JSON.stringify(expected)}`, () => {
      expect(parseIntent(text)).toEqual(expected);
    });
  }

  for (const text of CHAT_FALLBACKS) {
    it(`"${text}" falls back to chat`, () => {
      const intent = parseIntent(text);
      expect(intent.kind).toBe('chat');
      if (intent.kind === 'chat') expect(intent.text).toBe(text.trim());
    });
  }

  it('keeps the original casing/punctuation in chat text', () => {
    expect(parseIntent('  Tell me a story, please!  ')).toEqual({ kind: 'chat', text: 'Tell me a story, please!' });
  });

  it('strips fillers but keeps the command', () => {
    expect(parseIntent('Hey buddy, could you please do a backflip for me?')).toEqual(trick('backflip'));
    expect(parseIntent('ok pet, sit')).toEqual({ kind: 'sit' });
  });

  it('does not treat unknown species as a switch', () => {
    expect(parseIntent('be a unicorn').kind).toBe('chat');
  });

  it('is case and punctuation insensitive', () => {
    expect(parseIntent('SPIN!!!')).toEqual(trick('spin'));
    expect(parseIntent('Go... LEFT.')).toEqual({ kind: 'go', dir: 'left' });
  });
});

describe('describeIntent', () => {
  const tricks = ['dance', 'backflip', 'spin', 'hearts', 'confetti', 'zoomies', 'fireworks', 'fetch', 'wave', 'breathe', 'bubblewrap', 'party'];
  for (const id of tricks) {
    it(`describes trick ${id}`, () => {
      const s = describeIntent(trick(id));
      expect(typeof s).toBe('string');
      expect(s.length).toBeGreaterThan(0);
      expect(s.length).toBeLessThan(32);
    });
  }

  it('gives specific captions', () => {
    expect(describeIntent(trick('dance'))).toBe('Dance!');
    expect(describeIntent(trick('breathe'))).toBe('Breathe with me');
    expect(describeIntent({ kind: 'sit' })).toBe('Sitting');
    expect(describeIntent({ kind: 'sleep' })).toMatch(/zzz/i);
    expect(describeIntent({ kind: 'wake' })).toBe('Waking up');
    expect(describeIntent({ kind: 'come' })).toBe('Coming!');
    expect(describeIntent({ kind: 'go', dir: 'left' })).toBe('Going left');
    expect(describeIntent({ kind: 'go', dir: 'right' })).toBe('Going right');
    expect(describeIntent({ kind: 'switchPet', pet: 'dragon' })).toBe('Switching to dragon');
    expect(describeIntent({ kind: 'mute' })).toBe('Muted');
    expect(describeIntent({ kind: 'unmute' })).toBe('Unmuted');
    expect(describeIntent({ kind: 'pause' })).toBe('Hiding');
    expect(describeIntent({ kind: 'resume' })).toBe("I'm back");
    expect(describeIntent({ kind: 'size', delta: 1 })).toBe('Bigger!');
    expect(describeIntent({ kind: 'size', delta: -1 })).toBe('Smaller!');
    expect(describeIntent({ kind: 'chat', text: 'hi' })).toBe('Thinking...');
    expect(describeIntent({ kind: 'feed' })).toBe('Treat time!');
    expect(describeIntent({ kind: 'feed', food: 'bread' })).toBe('🍞 Bread!');
  });

  it('falls back to a capitalised id for unknown tricks', () => {
    expect(describeIntent(trick('moonwalk'))).toBe('Moonwalk!');
  });
});
